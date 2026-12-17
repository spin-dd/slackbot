// 本物の Slack の口（C2 slackbot start・#36）: Web API（chat.postMessage・chat.getPermalink・conversations.history・auth.test）と Socket Mode の接続。
// HTTP は check.ts の HttpClient の口、WebSocket は WebSocketFactory の口で受ける——テストは偽物を渡し、本物は real.ts の createRealHttp と
// ここの createRealWebSocket が作る（SLACKBOT_NO_REAL=1 のときは作ると投げる）。
// トークンと Socket Mode の URL（接続の鍵を含む）は、ログにも例外の文にも出さない（原則 P-1）。
import { channel as diagnosticsChannel } from "node:diagnostics_channel";
import { isBlank, mentionsBot, slackTsMicros, type AcceptSettings, type MentionEvent, type Logger } from "./accept.js";
import type { HttpClient, HttpResponse } from "./check.js";
import { SlackApiError, type Clock, type SlackClient, type SlackMessage } from "./deps.js";
import { NO_REAL_ENV, RealDepsForbiddenError } from "./real.js";

const API = "https://slack.com/api/";

/** トークンを Slack が拒んだときの error の名前（設定の誤り。つながらないのではない）。 */
export const SLACK_TOKEN_REJECTED: ReadonlySet<string> = new Set([
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "not_allowed_token_type",
]);

/** 応えが届かなかった（通信の失敗・時間切れ・5xx・読めない応え）。誤りの文にトークンを含めない。 */
export class SlackUnreachableError extends Error {
  constructor(why: string) {
    super(`Slack に届かなかった（${why}）`);
    this.name = "SlackUnreachableError";
  }
}

/** Web API を 1 回呼び、ok の応えの中身を返す。ok:false は SlackApiError、429 は SlackApiError("ratelimited", 429)、届かなければ SlackUnreachableError。 */
async function call(http: HttpClient, token: string, method: string, body: Record<string, string>, json: boolean): Promise<Record<string, unknown>> {
  let res: HttpResponse;
  try {
    res = await http.request({
      method: "POST",
      url: `${API}${method}`,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": json ? "application/json; charset=utf-8" : "application/x-www-form-urlencoded",
      },
      body: json ? JSON.stringify(body) : new URLSearchParams(body).toString(),
    });
  } catch {
    // 通信の誤りの文は出さない——ヘッダに置けない文字を含むトークンでは、文にトークンの値が入る（原則 P-1）。
    throw new SlackUnreachableError("通信に失敗した");
  }
  if (res.status === 429) throw new SlackApiError("ratelimited", 429);
  if (res.status >= 500) throw new SlackUnreachableError(`HTTP ${res.status}`);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    throw new SlackUnreachableError(`応えが読めなかった（HTTP ${res.status}）`);
  }
  if (data.ok !== true) throw new SlackApiError(typeof data.error === "string" ? data.error : "unknown", res.status);
  return data;
}

export interface SlackWebClient extends SlackClient {
  /** auth.test: bot 自身のメンバー ID。 */
  authTest(): Promise<{ userId: string }>;
}

/** bot のトークンで Web API を呼ぶ Slack の口。 */
export function createSlackWebClient(http: HttpClient, botToken: string): SlackWebClient {
  return {
    async postMessage(message: SlackMessage) {
      const body: Record<string, string> = { channel: message.channel };
      if (message.threadTs !== undefined) body.thread_ts = message.threadTs;
      // markdown_text は text・blocks と一緒に使えない（F3 の入出力・Q-S-048）。
      if (message.format === "markdown") body.markdown_text = message.text;
      else body.text = message.text;
      const data = await call(http, botToken, "chat.postMessage", body, true);
      return { ts: typeof data.ts === "string" ? data.ts : "" };
    },
    async permalink(channel, ts) {
      const data = await call(http, botToken, "chat.getPermalink", { channel, message_ts: ts }, false);
      if (typeof data.permalink !== "string") throw new SlackUnreachableError("permalink が無い応え");
      return data.permalink;
    },
    async readMessage(channel, ts) {
      // スレッドの親投稿 1 件を読む: latest と oldest を同じ時刻にし、inclusive でその発言だけを取る。
      const data = await call(http, botToken, "conversations.history", { channel, latest: ts, oldest: ts, inclusive: "true", limit: "1" }, false);
      const messages = Array.isArray(data.messages) ? (data.messages as unknown[]) : [];
      const found = messages.find((m): m is Record<string, unknown> => typeof m === "object" && m !== null && (m as Record<string, unknown>).ts === ts);
      if (found === undefined) throw new SlackUnreachableError("その時刻の発言が無い応え");
      return { text: typeof found.text === "string" ? found.text : "" };
    },
    async authTest() {
      const data = await call(http, botToken, "auth.test", {}, false);
      if (typeof data.user_id !== "string") throw new SlackUnreachableError("user_id が無い応え");
      return { userId: data.user_id };
    },
  };
}

// ---- Socket Mode ----

/** WebSocket の 1 本の接続に届くもの。 */
export interface SocketHandlers {
  message(text: string): void;
  /** 閉じた（誤りで閉じたときも、これを 1 回呼ぶ）。 */
  close(): void;
  /** Slack から ping のフレームが届いた（生きているかの見張りに使う。届いたと分からない口では呼ばない）。 */
  ping?(): void;
}

export interface SocketConnection {
  send(text: string): void;
  close(): void;
}

/** WebSocket を開く口。開けなければ投げるか、close を呼ぶ。 */
export type WebSocketFactory = (url: string, handlers: SocketHandlers) => SocketConnection;

/**
 * 組み込みの WebSocket（undici）に届いた ping のフレームを、診断のチャンネル undici:websocket:ping で受ける。返した関数で受けるのをやめる。
 * 知らせに websocket が入っていれば（新しい undici）その接続のものだけを渡し、入っていなければ（Node.js 22 の undici）どの接続のものも渡す
 * ——bot がつなぐ接続は同時に 1 本で、つなぎ直すときは古い接続を閉じてから開く。
 */
export function watchPings(websocket: unknown, onPing: () => void): () => void {
  const ch = diagnosticsChannel("undici:websocket:ping");
  const handler = (message: unknown) => {
    if (typeof message === "object" && message !== null && "websocket" in message && (message as { websocket: unknown }).websocket !== websocket) return;
    onPing();
  };
  ch.subscribe(handler);
  return () => {
    ch.unsubscribe(handler);
  };
}

/** Node.js 22 の組み込みの WebSocket で開く本物の口。 */
export function createRealWebSocket(env: Readonly<Record<string, string | undefined>> = process.env): WebSocketFactory {
  if (env[NO_REAL_ENV] === "1") throw new RealDepsForbiddenError("WebSocket の口");
  return (url, handlers) => {
    const ws = new WebSocket(url);
    let closed = false;
    const stopPings = watchPings(ws, () => {
      if (!closed) handlers.ping?.();
    });
    const onClose = () => {
      stopPings();
      if (closed) return;
      closed = true;
      handlers.close();
    };
    ws.addEventListener("message", (event: MessageEvent) => {
      if (typeof event.data === "string") handlers.message(event.data);
    });
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onClose);
    return {
      send: (text) => ws.send(text),
      close: () => {
        closed = true;
        stopPings();
        try {
          ws.close();
        } catch {
          // 既に閉じている
        }
      },
    };
  };
}

/** hello を待つ上限（ミリ秒）。内部の値。 */
export const HELLO_WAIT_MS = 30_000;
/** つなぎ直しの最初の待ち・待ちの上限（ミリ秒。1 秒から倍にして 30 秒まで）。内部の値。 */
export const RECONNECT_FIRST_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

/**
 * 生きているかの見張りの間隔（ミリ秒）。つながった後に Slack から ping が 1 度でも届いた接続は、この間に ping も知らせも届かなければ、
 * 半開きの接続として閉じてつなぎ直す（#80・CR2-6）。Slack の Node.js SDK（@slack/socket-mode）の serverPingTimeout の既定と同じ 30 秒。内部の値。
 */
export const PING_WAIT_MS = 30_000;

export type ConnectOutcome = "つながった" | "拒まれた" | "つながらない";

export interface SocketModeDeps {
  http: HttpClient;
  webSocket: WebSocketFactory;
  clock: Clock;
  logger: Logger;
}

/** Socket Mode の envelope から app_mention を取り出す。app_mention でなければ undefined。 */
export function mentionFromEnvelope(envelope: Record<string, unknown>): MentionEvent | undefined {
  const payload = envelope.payload as Record<string, unknown> | undefined;
  const event = payload?.event as Record<string, unknown> | undefined;
  if (event === undefined || event === null || event.type !== "app_mention") return undefined;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return { channel: str(event.channel), user: str(event.user), text: str(event.text), ts: str(event.ts) ?? "", threadTs: str(event.thread_ts) };
}

export interface ThreadReplyEvent extends MentionEvent {
  channel: string;
  user: string;
  text: string;
  threadTs: string;
}

export interface ThreadReplySubscription {
  settings: AcceptSettings;
  onReply(event: ThreadReplyEvent): void;
}

function threadReplyFromEnvelope(envelope: Record<string, unknown>, settings: AcceptSettings): ThreadReplyEvent | undefined {
  const payload = envelope.payload as Record<string, unknown> | undefined;
  const event = payload?.event as Record<string, unknown> | undefined;
  if (event?.type !== "message" || (event.channel_type !== "group" && event.channel_type !== "channel")) return undefined;
  if (event.subtype !== undefined || event.bot_id !== undefined || event.app_id !== undefined || event.hidden === true) return undefined;

  const { channel, user, text, ts, thread_ts: threadTs } = event;
  if (typeof channel !== "string" || typeof user !== "string" || typeof text !== "string" || isBlank(text)) return undefined;
  if (typeof ts !== "string" || typeof threadTs !== "string") return undefined;
  const postedAt = slackTsMicros(ts);
  const parentAt = slackTsMicros(threadTs);
  if (postedAt === undefined || parentAt === undefined || parentAt >= postedAt) return undefined;

  const bot = settings.botUserId.toLowerCase();
  const author = user.toLowerCase();
  const channelId = channel.toLowerCase();
  if (author === bot || mentionsBot(text, settings.botUserId)) return undefined;
  if (!settings.allowedUsers.some((allowed) => allowed.toLowerCase() === author)) return undefined;
  if (!settings.channels.some((registered) => registered.mode === "local" && registered.id.toLowerCase() === channelId)) return undefined;
  return { channel, user, text, ts, threadTs };
}

/**
 * Socket Mode の接続。apps.connections.open（アプリのトークン）で URL を取り、WebSocket を開き、hello でつながったとする。
 * events_api は envelope_id を送り返して受け取りを知らせ、app_mention なら onMention に渡す。
 * disconnect・閉じた・誤りのときは、待ち（1 秒から倍にして 30 秒まで）を置いてつなぎ直す。close を呼ぶまで続ける。
 */
export class SocketMode {
  private current: SocketConnection | undefined;
  private closed = false;
  private reconnecting = false;
  /** つなぎ直している間に、つなぎ直した接続がまた切れた。 */
  private lostAgain = false;
  private generation = 0;

  constructor(
    private readonly deps: SocketModeDeps,
    private readonly appToken: string,
    private readonly onMention: (event: MentionEvent) => void,
    private readonly threadReplies?: ThreadReplySubscription,
  ) {}

  private log(line: string): void {
    this.deps.logger.log(`Slack: ${line}`);
  }

  /** 最初の接続。つながらなければ（拒まれた・つながらない）つなぎ直さない。 */
  connect(): Promise<ConnectOutcome> {
    return this.open();
  }

  /** 閉じる（つなぎ直さない）。 */
  close(): void {
    this.closed = true;
    this.generation += 1;
    const c = this.current;
    this.current = undefined;
    c?.close();
  }

  private async open(): Promise<ConnectOutcome> {
    let url: string;
    try {
      const data = await call(this.deps.http, this.appToken, "apps.connections.open", {}, false);
      if (typeof data.url !== "string") throw new SlackUnreachableError("url が無い応え");
      url = data.url;
    } catch (error) {
      if (error instanceof SlackApiError && SLACK_TOKEN_REJECTED.has(error.error)) {
        this.log(`アプリのトークンを Slack が受け付けない（${error.error}）`);
        return "拒まれた";
      }
      this.log(`接続の URL を取れない（${error instanceof Error ? error.message : String(error)}）`);
      return "つながらない";
    }
    if (this.closed) return "つながらない";
    const generation = ++this.generation;
    let settle!: (outcome: ConnectOutcome) => void;
    const hello = new Promise<ConnectOutcome>((resolve) => (settle = resolve));
    let greeted = false;
    let connection: SocketConnection | undefined;
    const lost = (why: string) => {
      if (generation !== this.generation || this.closed) return;
      this.generation += 1; // この接続の後の知らせは見ない
      const c = this.current;
      this.current = undefined;
      c?.close();
      if (!greeted) {
        settle("つながらない");
        return;
      }
      this.log(`接続が切れた（${why}）。つなぎ直す`);
      void this.reconnect();
    };
    /** 前の見張りの後に、ping か知らせが届いた。 */
    let heard = false;
    /** ping が 1 度でも届いた（届いたと分かる口でだけ見張る——分からない口で見張ると、生きている接続を切り続ける）。 */
    let pinged = false;
    try {
      connection = this.deps.webSocket(url, {
        message: (text) => {
          if (generation !== this.generation) return;
          heard = true;
          this.receive(text, (t) => connection?.send(t), () => {
            greeted = true;
            settle("つながった");
          }, lost);
        },
        close: () => lost("閉じた"),
        ping: () => {
          if (generation !== this.generation) return;
          heard = true;
          pinged = true;
        },
      });
    } catch (error) {
      this.log(`WebSocket を開けない（${error instanceof Error ? error.name : "誤り"}）`);
      return "つながらない";
    }
    if (generation === this.generation) this.current = connection;
    const outcome = await Promise.race([hello, this.deps.clock.sleep(HELLO_WAIT_MS).then(() => "時間切れ" as const)]);
    if (outcome === "時間切れ") {
      if (generation === this.generation) {
        this.generation += 1;
        this.current = undefined;
        connection?.close();
      }
      this.log("hello が届かない");
      return "つながらない";
    }
    if (outcome === "つながった") {
      this.log("つながった");
      void this.watchAlive(generation, () => {
        const ok = heard || !pinged;
        heard = false;
        return ok;
      }, lost);
    }
    return outcome;
  }

  /** 生きているかの見張り: 間隔ごとに alive を訊き、偽なら接続を切ってつなぎ直す。接続が替わる・閉じると終わる。 */
  private async watchAlive(generation: number, alive: () => boolean, lost: (why: string) => void): Promise<void> {
    while (generation === this.generation && !this.closed) {
      await this.deps.clock.sleep(PING_WAIT_MS);
      if (generation !== this.generation || this.closed) return;
      if (!alive()) {
        lost(`${PING_WAIT_MS / 1000} 秒のあいだ ping も知らせも届かない`);
        return;
      }
    }
  }

  private receive(text: string, send: (text: string) => void, onHello: () => void, lost: (why: string) => void): void {
    let envelope: Record<string, unknown>;
    try {
      envelope = JSON.parse(text) as Record<string, unknown>;
    } catch {
      this.log("読めない知らせを受けた（無視する）");
      return;
    }
    if (envelope.type === "hello") {
      onHello();
      return;
    }
    if (envelope.type === "disconnect") {
      lost(`disconnect: ${typeof envelope.reason === "string" ? envelope.reason : "理由なし"}`);
      return;
    }
    if (typeof envelope.envelope_id === "string") {
      // 受け取りを知らせる（Slack は知らせが無いと送り直す）。
      try {
        send(JSON.stringify({ envelope_id: envelope.envelope_id }));
      } catch {
        this.log("受け取りを知らせられなかった");
      }
    }
    if (envelope.type !== "events_api") return;
    const mention = mentionFromEnvelope(envelope);
    if (mention !== undefined) {
      this.onMention(mention);
    } else if (this.threadReplies !== undefined) {
      const reply = threadReplyFromEnvelope(envelope, this.threadReplies.settings);
      if (reply !== undefined) this.threadReplies.onReply(reply);
    }
  }

  /** つなぎ直す。待ちは 1 秒から倍にして 30 秒まで。close されたら止める。 */
  private async reconnect(): Promise<void> {
    if (this.reconnecting) {
      this.lostAgain = true;
      return;
    }
    this.reconnecting = true;
    this.lostAgain = false;
    try {
      let wait = RECONNECT_FIRST_MS;
      while (!this.closed) {
        await this.deps.clock.sleep(wait);
        if (this.closed) return;
        if ((await this.open()) === "つながった") return;
        wait = Math.min(wait * 2, RECONNECT_MAX_MS);
        this.log(`つなぎ直せない。${wait / 1000} 秒後にもう一度試す`);
      }
    } finally {
      this.reconnecting = false;
      if (this.lostAgain && !this.closed) void this.reconnect();
    }
  }
}

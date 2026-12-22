// 本物の Slack の口（C2 slackbot start・#36）: Web API（chat.postMessage・chat.getPermalink・conversations.history・auth.test）と Socket Mode の接続。
// HTTP は check.ts の HttpClient の口、WebSocket は WebSocketFactory の口で受ける——テストは偽物を渡し、本物は real.ts の createRealHttp と
// ここの createRealWebSocket が作る（SLACKBOT_NO_REAL=1 のときは作ると投げる）。
// トークンと Socket Mode の URL（接続の鍵を含む）は、ログにも例外の文にも出さない（原則 P-1）。
import { channel as diagnosticsChannel } from "node:diagnostics_channel";
import { SlackApiError } from "./deps.js";
import { NO_REAL_ENV, RealDepsForbiddenError } from "./real.js";
const API = "https://slack.com/api/";
/** トークンを Slack が拒んだときの error の名前（設定の誤り。つながらないのではない）。 */
export const SLACK_TOKEN_REJECTED = new Set([
    "invalid_auth",
    "not_authed",
    "token_revoked",
    "token_expired",
    "account_inactive",
    "not_allowed_token_type",
]);
/** 応えが届かなかった（通信の失敗・時間切れ・5xx・読めない応え）。誤りの文にトークンを含めない。 */
export class SlackUnreachableError extends Error {
    constructor(why) {
        super(`Slack に届かなかった（${why}）`);
        this.name = "SlackUnreachableError";
    }
}
/** Web API を 1 回呼び、ok の応えの中身を返す。ok:false は SlackApiError、429 は SlackApiError("ratelimited", 429)、届かなければ SlackUnreachableError。 */
async function call(http, token, method, body, json) {
    let res;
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
    }
    catch {
        // 通信の誤りの文は出さない——ヘッダに置けない文字を含むトークンでは、文にトークンの値が入る（原則 P-1）。
        throw new SlackUnreachableError("通信に失敗した");
    }
    if (res.status === 429)
        throw new SlackApiError("ratelimited", 429);
    if (res.status >= 500)
        throw new SlackUnreachableError(`HTTP ${res.status}`);
    let data;
    try {
        data = JSON.parse(res.body);
    }
    catch {
        throw new SlackUnreachableError(`応えが読めなかった（HTTP ${res.status}）`);
    }
    if (data.ok !== true)
        throw new SlackApiError(typeof data.error === "string" ? data.error : "unknown", res.status);
    return data;
}
/** bot のトークンで Web API を呼ぶ Slack の口。 */
export function createSlackWebClient(http, botToken) {
    return {
        async postMessage(message) {
            const body = { channel: message.channel };
            if (message.threadTs !== undefined)
                body.thread_ts = message.threadTs;
            // markdown_text は text・blocks と一緒に使えない（F3 の入出力・Q-S-048）。
            if (message.format === "markdown")
                body.markdown_text = message.text;
            else
                body.text = message.text;
            const data = await call(http, botToken, "chat.postMessage", body, true);
            return { ts: typeof data.ts === "string" ? data.ts : "" };
        },
        async permalink(channel, ts) {
            const data = await call(http, botToken, "chat.getPermalink", { channel, message_ts: ts }, false);
            if (typeof data.permalink !== "string")
                throw new SlackUnreachableError("permalink が無い応え");
            return data.permalink;
        },
        async readMessage(channel, ts) {
            // スレッドの親投稿 1 件を読む: latest と oldest を同じ時刻にし、inclusive でその発言だけを取る。
            const data = await call(http, botToken, "conversations.history", { channel, latest: ts, oldest: ts, inclusive: "true", limit: "1" }, false);
            const messages = Array.isArray(data.messages) ? data.messages : [];
            const found = messages.find((m) => typeof m === "object" && m !== null && m.ts === ts);
            if (found === undefined)
                throw new SlackUnreachableError("その時刻の発言が無い応え");
            return { text: typeof found.text === "string" ? found.text : "" };
        },
        async authTest() {
            const data = await call(http, botToken, "auth.test", {}, false);
            if (typeof data.user_id !== "string")
                throw new SlackUnreachableError("user_id が無い応え");
            return { userId: data.user_id };
        },
    };
}
/**
 * 組み込みの WebSocket（undici）に届いた ping のフレームを、診断のチャンネル undici:websocket:ping で受ける。返した関数で受けるのをやめる。
 * 知らせに websocket が入っていれば（新しい undici）その接続のものだけを渡し、入っていなければ（Node.js 22 の undici）どの接続のものも渡す
 * ——bot がつなぐ接続は同時に 1 本で、つなぎ直すときは古い接続を閉じてから開く。
 */
export function watchPings(websocket, onPing) {
    const ch = diagnosticsChannel("undici:websocket:ping");
    const handler = (message) => {
        if (typeof message === "object" && message !== null && "websocket" in message && message.websocket !== websocket)
            return;
        onPing();
    };
    ch.subscribe(handler);
    return () => {
        ch.unsubscribe(handler);
    };
}
/** Node.js 22 の組み込みの WebSocket で開く本物の口。 */
export function createRealWebSocket(env = process.env) {
    if (env[NO_REAL_ENV] === "1")
        throw new RealDepsForbiddenError("WebSocket の口");
    return (url, handlers) => {
        const ws = new WebSocket(url);
        let closed = false;
        const stopPings = watchPings(ws, () => {
            if (!closed)
                handlers.ping?.();
        });
        const onClose = () => {
            stopPings();
            if (closed)
                return;
            closed = true;
            handlers.close();
        };
        ws.addEventListener("message", (event) => {
            if (typeof event.data === "string")
                handlers.message(event.data);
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
                }
                catch {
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
/** Socket Mode の envelope から app_mention を取り出す。app_mention でなければ undefined。 */
export function mentionFromEnvelope(envelope) {
    const payload = envelope.payload;
    const event = payload?.event;
    if (event === undefined || event === null || event.type !== "app_mention")
        return undefined;
    const str = (v) => (typeof v === "string" ? v : undefined);
    return { channel: str(event.channel), user: str(event.user), text: str(event.text), ts: str(event.ts) ?? "", threadTs: str(event.thread_ts) };
}
/**
 * Socket Mode の envelope から発言の知らせ（message.channels・message.groups）を写す（F8・Issue #225）。message でなければ undefined。
 * 振り分け（スレッドの中か・許可リストか・種類）は受付（src/accept.ts）が決める。ここは形を写すだけ。
 */
export function messageFromEnvelope(envelope) {
    const payload = envelope.payload;
    const event = payload?.event;
    if (event === undefined || event === null || event.type !== "message")
        return undefined;
    if (event.channel_type !== "channel" && event.channel_type !== "group")
        return undefined;
    const str = (v) => (typeof v === "string" ? v : undefined);
    return {
        channel: str(event.channel),
        user: str(event.user),
        text: str(event.text),
        ts: str(event.ts) ?? "",
        threadTs: str(event.thread_ts),
        via: "message",
        subtype: str(event.subtype),
    };
}
/**
 * Socket Mode の接続。apps.connections.open（アプリのトークン）で URL を取り、WebSocket を開き、hello でつながったとする。
 * events_api は envelope_id を送り返して受け取りを知らせ、app_mention と発言の知らせ（公開・非公開のチャンネル）なら onMention に渡す。
 * disconnect・閉じた・誤りのときは、待ち（1 秒から倍にして 30 秒まで）を置いてつなぎ直す。close を呼ぶまで続ける。
 */
export class SocketMode {
    deps;
    appToken;
    onMention;
    current;
    closed = false;
    reconnecting = false;
    /** つなぎ直している間に、つなぎ直した接続がまた切れた。 */
    lostAgain = false;
    generation = 0;
    constructor(deps, appToken, onMention) {
        this.deps = deps;
        this.appToken = appToken;
        this.onMention = onMention;
    }
    log(line) {
        this.deps.logger.log(`Slack: ${line}`);
    }
    /** 最初の接続。つながらなければ（拒まれた・つながらない）つなぎ直さない。 */
    connect() {
        return this.open();
    }
    /** 閉じる（つなぎ直さない）。 */
    close() {
        this.closed = true;
        this.generation += 1;
        const c = this.current;
        this.current = undefined;
        c?.close();
    }
    async open() {
        let url;
        try {
            const data = await call(this.deps.http, this.appToken, "apps.connections.open", {}, false);
            if (typeof data.url !== "string")
                throw new SlackUnreachableError("url が無い応え");
            url = data.url;
        }
        catch (error) {
            if (error instanceof SlackApiError && SLACK_TOKEN_REJECTED.has(error.error)) {
                this.log(`アプリのトークンを Slack が受け付けない（${error.error}）`);
                return "拒まれた";
            }
            this.log(`接続の URL を取れない（${error instanceof Error ? error.message : String(error)}）`);
            return "つながらない";
        }
        if (this.closed)
            return "つながらない";
        const generation = ++this.generation;
        let settle;
        const hello = new Promise((resolve) => (settle = resolve));
        let greeted = false;
        let connection;
        const lost = (why) => {
            if (generation !== this.generation || this.closed)
                return;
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
                    if (generation !== this.generation)
                        return;
                    heard = true;
                    this.receive(text, (t) => connection?.send(t), () => {
                        greeted = true;
                        settle("つながった");
                    }, lost);
                },
                close: () => lost("閉じた"),
                ping: () => {
                    if (generation !== this.generation)
                        return;
                    heard = true;
                    pinged = true;
                },
            });
        }
        catch (error) {
            this.log(`WebSocket を開けない（${error instanceof Error ? error.name : "誤り"}）`);
            return "つながらない";
        }
        if (generation === this.generation)
            this.current = connection;
        const outcome = await Promise.race([hello, this.deps.clock.sleep(HELLO_WAIT_MS).then(() => "時間切れ")]);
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
    async watchAlive(generation, alive, lost) {
        while (generation === this.generation && !this.closed) {
            await this.deps.clock.sleep(PING_WAIT_MS);
            if (generation !== this.generation || this.closed)
                return;
            if (!alive()) {
                lost(`${PING_WAIT_MS / 1000} 秒のあいだ ping も知らせも届かない`);
                return;
            }
        }
    }
    receive(text, send, onHello, lost) {
        let envelope;
        try {
            envelope = JSON.parse(text);
        }
        catch {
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
            }
            catch {
                this.log("受け取りを知らせられなかった");
            }
        }
        if (envelope.type !== "events_api")
            return;
        const event = mentionFromEnvelope(envelope) ?? messageFromEnvelope(envelope);
        if (event !== undefined)
            this.onMention(event);
    }
    /** つなぎ直す。待ちは 1 秒から倍にして 30 秒まで。close されたら止める。 */
    async reconnect() {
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
                if (this.closed)
                    return;
                if ((await this.open()) === "つながった")
                    return;
                wait = Math.min(wait * 2, RECONNECT_MAX_MS);
                this.log(`つなぎ直せない。${wait / 1000} 秒後にもう一度試す`);
            }
        }
        finally {
            this.reconnecting = false;
            if (this.lostAgain && !this.closed)
                void this.reconnect();
        }
    }
}

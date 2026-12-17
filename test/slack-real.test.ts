// 本物の Slack の口（src/slack-real.ts）を、偽の HTTP・WebSocket で確かめる。本物の Slack には繋がない。
// 形は Slack の資料（chat.postMessage・Socket Mode の hello・events_api・disconnect）に当てたもの（本物での見え方は未証明。計画の「未証明」）。
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcceptSettings, MentionEvent } from "../src/accept.js";
import type { HttpClient, HttpRequest, HttpResponse } from "../src/check.js";
import { SlackApiError, isSlackRefusal } from "../src/deps.js";
import { channel } from "node:diagnostics_channel";
import {
  HELLO_WAIT_MS,
  PING_WAIT_MS,
  SocketMode,
  createRealWebSocket,
  createSlackWebClient,
  watchPings,
  type SocketConnection,
  type SocketHandlers,
  type ThreadReplyEvent,
} from "../src/slack-real.js";
import { ManualClock, settle } from "./limit-fakes.js";

const TOKEN = "xoxb-slack-real-secret";
const APP = "xapp-slack-real-secret";

class FakeHttp implements HttpClient {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.respond(req);
  }
}

const json = (body: unknown, status = 200): HttpResponse => ({ status, body: JSON.stringify(body) });

test("chat.postMessage: format が markdown なら markdown_text だけを渡し、無ければ text を渡す（JSON・bot のトークン）", async () => {
  const http = new FakeHttp(() => json({ ok: true, ts: "1.2" }));
  const slack = createSlackWebClient(http, TOKEN);
  assert.deepEqual(await slack.postMessage({ channel: "C1", threadTs: "9.9", text: "**要約**", format: "markdown" }), { ts: "1.2" });
  await slack.postMessage({ channel: "C1", text: "課題 #1 を作りました" });
  assert.equal(http.calls[0]!.url, "https://slack.com/api/chat.postMessage");
  assert.equal(http.calls[0]!.headers.Authorization, `Bearer ${TOKEN}`);
  assert.match(http.calls[0]!.headers["Content-Type"] ?? "", /^application\/json/);
  assert.deepEqual(JSON.parse(http.calls[0]!.body!), { channel: "C1", thread_ts: "9.9", markdown_text: "**要約**" });
  assert.deepEqual(JSON.parse(http.calls[1]!.body!), { channel: "C1", text: "課題 #1 を作りました" });
});

test("chat.postMessage: ok:false は SlackApiError（断った）、429 は混雑、届かなければふつうの例外で、どの文にもトークンが出ない", async () => {
  const refuse = createSlackWebClient(new FakeHttp(() => json({ ok: false, error: "invalid_arguments" })), TOKEN);
  const e1 = await refuse.postMessage({ channel: "C1", text: "x" }).catch((e: unknown) => e);
  assert.ok(e1 instanceof SlackApiError && e1.error === "invalid_arguments" && e1.status === 200);
  assert.equal(isSlackRefusal(e1), true);

  const busy = createSlackWebClient(new FakeHttp(() => ({ status: 429, body: "" })), TOKEN);
  const e2 = await busy.postMessage({ channel: "C1", text: "x" }).catch((e: unknown) => e);
  assert.ok(e2 instanceof SlackApiError && e2.error === "ratelimited" && e2.status === 429);
  assert.equal(isSlackRefusal(e2), false);

  // 本物の fetch はヘッダに置けないトークンで、値を含む文を投げる
  const down = createSlackWebClient(
    new FakeHttp((req) => {
      throw new TypeError(`Headers.append: "${req.headers.Authorization}" is an invalid header value.`);
    }),
    TOKEN,
  );
  const e3 = await down.postMessage({ channel: "C1", text: "x" }).catch((e: unknown) => e);
  assert.ok(e3 instanceof Error && !(e3 instanceof SlackApiError));
  assert.equal(isSlackRefusal(e3), false);
  assert.ok(!e3.message.includes(TOKEN), e3.message);
});

test("F8-15: conversations.history: スレッドの親投稿 1 件をその時刻で読み、その時刻の発言が無ければ投げる（F8）", async () => {
  const http = new FakeHttp(() => json({ ok: true, messages: [{ ts: "1.000100", text: "<https://github.com/o/b/issues/5>" }] }));
  const slack = createSlackWebClient(http, TOKEN);
  assert.deepEqual(await slack.readMessage("C1", "1.000100"), { text: "<https://github.com/o/b/issues/5>" });
  assert.ok(http.calls[0]!.url.endsWith("conversations.history"));
  assert.deepEqual(
    new URLSearchParams(http.calls[0]!.body),
    new URLSearchParams({ channel: "C1", latest: "1.000100", oldest: "1.000100", inclusive: "true", limit: "1" }),
  );
  const none = createSlackWebClient(new FakeHttp(() => json({ ok: true, messages: [] })), TOKEN);
  await assert.rejects(none.readMessage("C1", "1.000100"));
  const denied = createSlackWebClient(new FakeHttp(() => json({ ok: false, error: "missing_scope" })), TOKEN);
  await assert.rejects(denied.readMessage("C1", "1.000100"), SlackApiError);
});

test("chat.getPermalink と auth.test: 発言へのリンクと bot のメンバー ID を返す", async () => {
  const http = new FakeHttp((req) =>
    req.url.endsWith("chat.getPermalink") ? json({ ok: true, permalink: "https://x.slack.com/archives/C1/p1" }) : json({ ok: true, user_id: "UBOT", user: "bot" }),
  );
  const slack = createSlackWebClient(http, TOKEN);
  assert.equal(await slack.permalink("C1", "1.000100"), "https://x.slack.com/archives/C1/p1");
  assert.deepEqual(new URLSearchParams(http.calls[0]!.body), new URLSearchParams({ channel: "C1", message_ts: "1.000100" }));
  assert.deepEqual(await slack.authTest(), { userId: "UBOT" });
});

// ---- Socket Mode ----

class FakeSockets {
  readonly opened: { url: string; handlers: SocketHandlers; sent: string[]; closed: boolean }[] = [];
  hello = true;
  factory = (url: string, handlers: SocketHandlers): SocketConnection => {
    const s = { url, handlers, sent: [] as string[], closed: false };
    this.opened.push(s);
    if (this.hello) queueMicrotask(() => handlers.message(JSON.stringify({ type: "hello" })));
    return {
      send: (text) => s.sent.push(text),
      close: () => {
        s.closed = true;
      },
    };
  };
  last() {
    return this.opened.at(-1)!;
  }
}

function socketMode(opts: { appReply?: (n: number) => HttpResponse; replySettings?: AcceptSettings } = {}) {
  let n = 0;
  const http = new FakeHttp(() => {
    n += 1;
    return opts.appReply?.(n) ?? json({ ok: true, url: `wss://example/link?ticket=secret-${n}` });
  });
  const sockets = new FakeSockets();
  const clock = new ManualClock(new Date("2026-01-01T00:00:00Z"));
  const logs: string[] = [];
  const mentions: MentionEvent[] = [];
  const replies: ThreadReplyEvent[] = [];
  const mode = new SocketMode(
    { http, webSocket: sockets.factory, clock, logger: { log: (l) => logs.push(l) } },
    APP,
    (e) => mentions.push(e),
    opts.replySettings && { settings: opts.replySettings, onReply: (e) => replies.push(e) },
  );
  return { http, sockets, clock, logs, mentions, replies, mode };
}

test("Socket Mode: アプリのトークンで apps.connections.open を呼び、hello でつながる。events_api は受け取りを知らせ、app_mention を渡す", async () => {
  const s = socketMode();
  assert.equal(await s.mode.connect(), "つながった");
  assert.equal(s.http.calls[0]!.url, "https://slack.com/api/apps.connections.open");
  assert.equal(s.http.calls[0]!.headers.Authorization, `Bearer ${APP}`);
  assert.equal(s.sockets.last().url, "wss://example/link?ticket=secret-1");
  s.sockets.last().handlers.message(
    JSON.stringify({
      type: "events_api",
      envelope_id: "e1",
      payload: { event: { type: "app_mention", channel: "C1", user: "U1", text: "<@UBOT> hi", ts: "1.000100", thread_ts: "1.000000" } },
    }),
  );
  s.sockets.last().handlers.message(JSON.stringify({ type: "events_api", envelope_id: "e2", payload: { event: { type: "message", channel: "C1" } } }));
  assert.deepEqual(s.sockets.last().sent, [JSON.stringify({ envelope_id: "e1" }), JSON.stringify({ envelope_id: "e2" })]);
  assert.deepEqual(s.mentions, [{ channel: "C1", user: "U1", text: "<@UBOT> hi", ts: "1.000100", threadTs: "1.000000" }]);
  assert.ok(!s.logs.join("\n").includes("ticket") && !s.logs.join("\n").includes(APP), s.logs.join("\n"));
  s.mode.close();
});

const replySettings: AcceptSettings = {
  botUserId: "UBOT",
  allowedUsers: ["u-owner", "UBOT"],
  channels: [
    { id: "g-private", mode: "local", repo: "example/private", workdir: "/private-project" },
    { id: "C-PUBLIC", mode: "local", repo: "example/public", workdir: "/public-project" },
    { id: "C-CLOUD", mode: "cloud", repo: "example/cloud", workdir: "/cloud-project" },
  ],
};
const privateReply = {
  type: "message",
  channel_type: "group",
  channel: "G-PRIVATE",
  user: "U-OWNER",
  text: "この条件を計画に追加して",
  ts: "1797485000.000001",
  thread_ts: "1797484999.000000",
};

function deliverEvent(sockets: FakeSockets, envelopeId: string, event: object): void {
  sockets.last().handlers.message(JSON.stringify({ type: "events_api", envelope_id: envelopeId, payload: { event } }));
}

test("F9-1: 登録済みの公開・非公開の local チャンネルで本人の通常返信を受信する", async () => {
  const s = socketMode({ replySettings });
  assert.equal(await s.mode.connect(), "つながった");
  deliverEvent(s.sockets, "private", privateReply);
  deliverEvent(s.sockets, "public", { ...privateReply, channel: "C-PUBLIC", channel_type: "channel" });
  const reply = { channel: "G-PRIVATE", user: "U-OWNER", text: privateReply.text, ts: privateReply.ts, threadTs: privateReply.thread_ts };
  assert.deepEqual(s.replies, [reply, { ...reply, channel: "C-PUBLIC" }]);
  assert.deepEqual(s.mentions, []);
  assert.deepEqual(s.sockets.last().sent.map((text) => JSON.parse(text)), [{ envelope_id: "private" }, { envelope_id: "public" }]);
  s.mode.close();
});

test("F9-2: 指示の対象外のメッセージも ACK し、通常返信としては受け付けない", async () => {
  const s = socketMode({ replySettings });
  assert.equal(await s.mode.connect(), "つながった");
  const ignored = {
    topLevel: { thread_ts: undefined },
    parent: { thread_ts: privateReply.ts },
    invalidTimestamp: { thread_ts: "bad-timestamp" },
    unlistedMember: { user: "U-OTHER" },
    cloudChannel: { channel: "C-CLOUD", channel_type: "channel" },
    unregisteredChannel: { channel: "G-OTHER" },
    directMessage: { channel_type: "im" },
    botWithUser: { bot_id: "B-OTHER" },
    botSelf: { user: "UBOT" },
    changed: { subtype: "message_changed" },
    deleted: { subtype: "message_deleted" },
    broadcast: { subtype: "thread_broadcast" },
    missingText: { text: undefined },
  };
  for (const [id, change] of Object.entries(ignored)) deliverEvent(s.sockets, id, { ...privateReply, ...change });
  assert.deepEqual(s.replies, []);
  assert.deepEqual(s.mentions, []);
  assert.deepEqual(s.sockets.last().sent.map((text) => JSON.parse(text)), Object.keys(ignored).map((id) => ({ envelope_id: id })));
  s.mode.close();
});

test("F9-3: 同じメンション付き返信の message と app_mention は app_mention の経路だけで処理する", async () => {
  const s = socketMode({ replySettings });
  assert.equal(await s.mode.connect(), "つながった");
  const text = "<@UBOT> この計画で進めて";
  const message = { ...privateReply, text };
  deliverEvent(s.sockets, "message", message);
  deliverEvent(s.sockets, "mention", { ...message, type: "app_mention" });
  assert.deepEqual(s.replies, []);
  assert.deepEqual(s.mentions, [{ channel: message.channel, user: message.user, text, ts: message.ts, threadTs: message.thread_ts }]);
  s.mode.close();
});

test("Socket Mode: disconnect・切れたときはつなぎ直す。待ちは 1 秒から倍にして 30 秒まで、つながったら 1 秒に戻る", async () => {
  const s = socketMode({ appReply: (n) => (n >= 2 && n <= 8 ? { status: 503, body: "" } : json({ ok: true, url: `wss://example/${n}` })) });
  assert.equal(await s.mode.connect(), "つながった");
  s.sockets.last().handlers.message(JSON.stringify({ type: "disconnect", reason: "refresh_requested" }));
  assert.equal(s.sockets.opened[0]!.closed, true, "古い接続を閉じる");
  // 1・2・4・8・16・30・30 秒の待ちで 7 回失敗し、8 回目（apps.connections.open の 9 回目）でつながる
  const waits = [1, 2, 4, 8, 16, 30, 30, 30];
  let opens = 1;
  for (const w of waits) {
    await s.clock.advance(w * 1000 - 1);
    assert.equal(s.http.calls.length, opens, `${w} 秒の待ちの前は呼ばない`);
    await s.clock.advance(1);
    opens += 1;
    assert.equal(s.http.calls.length, opens, `${w} 秒待って呼ぶ`);
  }
  await settle();
  assert.equal(s.sockets.opened.length, 2, "つなぎ直した");
  // つながった後に切れたら、また 1 秒から
  s.sockets.last().handlers.close();
  await s.clock.advance(999);
  assert.equal(s.http.calls.length, opens);
  await s.clock.advance(1);
  assert.equal(s.http.calls.length, opens + 1);
  s.mode.close();
  await s.clock.advance(60_000);
  assert.equal(s.http.calls.length, opens + 1, "閉じた後はつなぎ直さない");
});

test("Socket Mode: 最初の接続で hello が来なければつながらない（つなぎ直さない）。アプリのトークンを拒まれたら拒まれた", async () => {
  const s = socketMode();
  s.sockets.hello = false;
  const connecting = s.mode.connect();
  await s.clock.advance(HELLO_WAIT_MS);
  assert.equal(await connecting, "つながらない");
  assert.equal(s.sockets.last().closed, true);
  await s.clock.advance(60_000);
  assert.equal(s.http.calls.length, 1);

  const r = socketMode({ appReply: () => json({ ok: false, error: "invalid_auth" }) });
  assert.equal(await r.mode.connect(), "拒まれた");
  assert.equal(r.sockets.opened.length, 0);
});

/** Slack から ping のフレームが届いたことを、接続の口に知らせる（届いたと分かる口だけが呼ぶ）。 */
const ping = (handlers: SocketHandlers) => (handlers as { ping?: () => void }).ping?.();

test("Socket Mode: ping が届いていた接続に 30 秒の間 ping も知らせも届かなければ（半開きの接続）、閉じてつなぎ直す（CR2-6）", async () => {
  const s = socketMode();
  assert.equal(await s.mode.connect(), "つながった");
  const first = s.sockets.last();
  // ping が 10 秒ごとに届くあいだは、つなぎ直さない。
  for (let i = 0; i < 9; i += 1) {
    ping(first.handlers);
    await s.clock.advance(10_000);
  }
  assert.equal(s.http.calls.length, 1, "ping が届くあいだはつなぎ直さない");
  assert.equal(first.closed, false);
  // ping が止まった（回線が半開きになった）。
  await s.clock.advance(2 * PING_WAIT_MS);
  assert.equal(first.closed, true, "半開きの接続を閉じる");
  await s.clock.advance(1_000);
  assert.equal(s.http.calls.length, 2, "つなぎ直す");
  assert.equal(s.sockets.opened.length, 2);
  assert.match(s.logs.join("\n"), /ping も知らせも届かない/);
  s.mode.close();
});

test("Socket Mode: ping が届いたと分からない口（ping を 1 度も知らせない）では、知らせが無くてもつなぎ直さない", async () => {
  const s = socketMode();
  assert.equal(await s.mode.connect(), "つながった");
  await s.clock.advance(10 * PING_WAIT_MS);
  assert.equal(s.http.calls.length, 1);
  assert.equal(s.sockets.last().closed, false);
  // 知らせだけが届く接続も、ping が 1 度届いた後なら、知らせが届くあいだは生きているとする。
  ping(s.sockets.last().handlers);
  for (let i = 0; i < 6; i += 1) {
    s.sockets.last().handlers.message(JSON.stringify({ type: "events_api", envelope_id: `e${i}`, payload: { event: { type: "message" } } }));
    await s.clock.advance(PING_WAIT_MS / 2);
  }
  assert.equal(s.http.calls.length, 1);
  s.mode.close();
  await s.clock.advance(10 * PING_WAIT_MS);
  assert.equal(s.http.calls.length, 1, "閉じた後は見張らない");
});

test("本物の WebSocket の口の ping の受け方: undici:websocket:ping の知らせのうち、その接続のもの（websocket の無い知らせも）を渡し、やめた後は渡さない", () => {
  const mine = {};
  let n = 0;
  const stop = watchPings(mine, () => (n += 1));
  const ch = channel("undici:websocket:ping");
  ch.publish({ payload: Buffer.from("a"), websocket: mine });
  ch.publish({ payload: Buffer.from("b"), websocket: {} });
  ch.publish({ payload: Buffer.from("c") }); // Node.js 22 の undici は websocket を入れない
  assert.equal(n, 2);
  stop();
  ch.publish({ payload: Buffer.from("d"), websocket: mine });
  assert.equal(n, 2);
});

test("本物の WebSocket の口は、SLACKBOT_NO_REAL=1 のとき作ると投げる", () => {
  assert.throws(() => createRealWebSocket({ SLACKBOT_NO_REAL: "1" }), /SLACKBOT_NO_REAL=1/);
});

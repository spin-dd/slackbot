import assert from "node:assert/strict";
import { test } from "node:test";
import { createGitHubApi, createSlackApi, GITHUB_API_VERSION, USER_AGENT } from "../../worker/src/deps.js";
import {
  NO_REAL_ENV,
  RealWorkerDepsForbiddenError,
  createRealClock,
  createRealHttpSend,
  createRealWorkerDeps,
} from "../../worker/src/real.js";
import { createFakeSend, createFakeWorkerDeps, FakeStateStorage, scheduledTick } from "./fakes.js";

const SECRETS = {
  SLACK_BOT_TOKEN: "xoxb-test",
  SLACK_SIGNING_SECRET: "signing-test",
  GITHUB_TOKEN: "github_pat_test",
  GITHUB_WEBHOOK_SECRET: "webhook-test",
};

test("受付: npm test は受付の本物の口を作らせない（SLACKBOT_NO_REAL=1 で走る）", () => {
  assert.equal(process.env[NO_REAL_ENV], "1");
  assert.throws(() => createRealWorkerDeps({ env: SECRETS, storage: new FakeStateStorage() }), RealWorkerDepsForbiddenError);
});

test("受付: 本物の口は、どれも SLACKBOT_NO_REAL=1 のとき作ると投げる", () => {
  const guard = { [NO_REAL_ENV]: "1" };
  assert.throws(() => createRealWorkerDeps({ env: SECRETS, storage: new FakeStateStorage() }, guard), RealWorkerDepsForbiddenError);
  assert.throws(() => createRealClock(guard), RealWorkerDepsForbiddenError);
  assert.throws(() => createRealHttpSend(guard), RealWorkerDepsForbiddenError);
});

test("受付: 陽性対照——SLACKBOT_NO_REAL が無ければ本物の口を作れる（作るだけで何も送らない）", () => {
  const storage = new FakeStateStorage();
  const deps = createRealWorkerDeps({ env: SECRETS, storage }, {});
  assert.equal(typeof deps.slack.call, "function");
  assert.equal(typeof deps.github.request, "function");
  assert.equal(typeof deps.verifySlack.verify, "function");
  assert.equal(typeof deps.verifyGitHub.verify, "function");
  assert.equal(deps.storage, storage, "Durable Object の ctx.storage をそのまま使う");
  assert.ok(deps.clock.now() instanceof Date);
});

test("受付: 本物の時計の sleep は待ってから返し、取り消されたらすぐ返す", async () => {
  const clock = createRealClock({});
  const t0 = performance.now();
  await clock.sleep(20);
  assert.ok(performance.now() - t0 >= 15, "待つ");
  const stop = new AbortController();
  const t1 = performance.now();
  const waiting = clock.sleep(60_000, stop.signal);
  stop.abort();
  await waiting;
  assert.ok(performance.now() - t1 < 5_000, "取り消したら待たない");
  const aborted = new AbortController();
  aborted.abort();
  await clock.sleep(60_000, aborted.signal);
});

test("受付: 本物の口は秘密が欠けていると作らず、欠けた名前を知らせる", () => {
  assert.throws(
    () => createRealWorkerDeps({ env: { ...SECRETS, GITHUB_TOKEN: "" }, storage: new FakeStateStorage() }, {}),
    /GITHUB_TOKEN/,
  );
});

test("受付: Slack の Web API は送信の口の上で、ボットのトークンを付けて JSON で送る", async () => {
  const send = createFakeSend(() => Response.json({ ok: true, ts: "1.2" }));
  const slack = createSlackApi(send, "xoxb-1");
  const result = await slack.call("chat.postMessage", { channel: "C1", text: "受け付けた", thread_ts: "1.1" });
  assert.deepEqual(result, { status: 200, body: { ok: true, ts: "1.2" } });
  assert.equal(send.sent.length, 1);
  const req = send.sent[0]!;
  assert.equal(req.method, "POST");
  assert.equal(req.url, "https://slack.com/api/chat.postMessage");
  assert.equal(req.headers.get("authorization"), "Bearer xoxb-1");
  assert.match(req.headers.get("content-type") ?? "", /^application\/json/);
  assert.deepEqual(await req.json(), { channel: "C1", text: "受け付けた", thread_ts: "1.1" });
});

test("受付: Slack が ok: false を返しても投げずに返す（扱いは機能のコードが決める）", async () => {
  const slack = createSlackApi(createFakeSend(() => Response.json({ ok: false, error: "channel_not_found" })), "xoxb-1");
  assert.deepEqual(await slack.call("chat.postMessage", {}), { status: 200, body: { ok: false, error: "channel_not_found" } });
});

test("受付: Slack の応答が JSON でなければ投げる", async () => {
  const slack = createSlackApi(createFakeSend(() => new Response("<html>", { status: 502 })), "xoxb-1");
  await assert.rejects(slack.call("chat.postMessage", {}), /JSON でない（502）/);
});

test("受付: Slack のメソッドの名前が正しくなければ、トークンを送らずに投げる", async () => {
  const send = createFakeSend();
  const slack = createSlackApi(send, "xoxb-1");
  for (const method of ["", "chat", "../evil", "chat.postMessage?x=1", "https://evil.example/x"]) {
    await assert.rejects(slack.call(method, {}), /メソッドの名前/);
  }
  assert.equal(send.sent.length, 0);
});

test("受付: GitHub の REST は送信の口の上で、トークン・版・User-Agent を付けて送る", async () => {
  const send = createFakeSend(() => Response.json({ number: 7 }, { status: 201 }));
  const github = createGitHubApi(send, "github_pat_1");
  const result = await github.request("POST", "/repos/o/r/issues", { title: "t", body: "b" });
  assert.deepEqual(result, { status: 201, body: { number: 7 } });
  const req = send.sent[0]!;
  assert.equal(req.method, "POST");
  assert.equal(req.url, "https://api.github.com/repos/o/r/issues");
  assert.equal(req.headers.get("authorization"), "Bearer github_pat_1");
  assert.equal(req.headers.get("accept"), "application/vnd.github+json");
  assert.equal(req.headers.get("x-github-api-version"), GITHUB_API_VERSION);
  assert.equal(req.headers.get("user-agent"), USER_AGENT);
  assert.deepEqual(await req.json(), { title: "t", body: "b" });
});

test("受付: GitHub の REST は本文の無い要求に本文を付けず、空の応答は null、JSON でない応答は文字列で返す", async () => {
  const empty = createFakeSend(() => new Response(null, { status: 204 }));
  assert.deepEqual(await createGitHubApi(empty, "t").request("DELETE", "/repos/o/r/issues/comments/1"), { status: 204, body: null });
  assert.equal(empty.sent[0]!.body, null);
  assert.equal(empty.sent[0]!.headers.get("content-type"), null);
  const text = createFakeSend(() => new Response("Bad gateway", { status: 502 }));
  assert.deepEqual(await createGitHubApi(text, "t").request("GET", "/repos/o/r"), { status: 502, body: "Bad gateway" });
});

test("受付: GitHub の API のパスが / で始まらない・// で始まるなら、トークンを送らずに投げる", async () => {
  const send = createFakeSend();
  const github = createGitHubApi(send, "github_pat_1");
  for (const path of ["repos/o/r", "//evil.example/x", "https://evil.example/x", ""]) {
    await assert.rejects(github.request("GET", path), /パスが正しくない/);
  }
  assert.equal(send.sent.length, 0);
});

test("受付: 偽の口——時計は実時間を使わずに進み、Cron Triggers の偽の知らせは時計の時刻を持つ", () => {
  const deps = createFakeWorkerDeps(new Date("2026-01-01T00:00:00Z"));
  deps.clock.advance(10 * 60_000);
  assert.equal(deps.clock.now().toISOString(), "2026-01-01T00:10:00.000Z");
  assert.deepEqual(scheduledTick(deps.clock), { scheduledTime: Date.parse("2026-01-01T00:10:00Z"), cron: "*/10 * * * *" });
});

test("受付: 偽の口——Durable Objects の保存は書いた直後に読め、値を複製で持ち、list は鍵の順に前置きで絞る", async () => {
  const storage = new FakeStateStorage();
  const value = { state: "受け付けた", n: 1 };
  await storage.put("req:2", value);
  value.state = "変えた";
  assert.deepEqual(await storage.get("req:2"), { state: "受け付けた", n: 1 }, "保存した後に元の値を変えても、保存した値は変わらない");
  const read = await storage.get<{ state: string }>("req:2");
  read!.state = "読んだ後に変えた";
  assert.deepEqual(await storage.get("req:2"), { state: "受け付けた", n: 1 }, "読んだ値を変えても、保存した値は変わらない");
  await storage.put("req:1", { state: "作業中" });
  await storage.put("thread:1", "req:1");
  assert.deepEqual([...(await storage.list({ prefix: "req:" })).keys()], ["req:1", "req:2"]);
  assert.deepEqual([...(await storage.list()).keys()], ["req:1", "req:2", "thread:1"]);
  assert.equal(await storage.delete("req:1"), true);
  assert.equal(await storage.delete("req:1"), false);
  assert.equal(await storage.get("req:1"), undefined);
});

test("受付: 偽の口——Slack・GitHub・署名の確かめは呼ばれたものを残し、応答と判定を差し替えられる", async () => {
  const deps = createFakeWorkerDeps();
  deps.slack.respond = () => ({ status: 200, body: { ok: false, error: "ratelimited" } });
  assert.deepEqual(await deps.slack.call("chat.postMessage", { channel: "C1" }), { status: 200, body: { ok: false, error: "ratelimited" } });
  assert.deepEqual(deps.slack.calls, [{ method: "chat.postMessage", args: { channel: "C1" } }]);
  deps.github.respond = () => ({ status: 201, body: { number: 3 } });
  assert.deepEqual(await deps.github.request("POST", "/repos/o/r/issues", { title: "t" }), { status: 201, body: { number: 3 } });
  assert.deepEqual(deps.github.calls, [{ method: "POST", path: "/repos/o/r/issues", body: { title: "t" } }]);
  deps.verifySlack.accept = false;
  assert.equal(await deps.verifySlack.verify({ timestamp: "1", signature: "v0=00", body: "x" }), false);
  assert.equal(await deps.verifyGitHub.verify({ signature: null, body: "x" }), true);
  assert.equal(deps.verifyGitHub.seen.length, 1);
});

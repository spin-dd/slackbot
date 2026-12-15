// 受付の入口（worker/src/index.ts）: Worker は外のリクエストを /event に置き換えて Durable Object に渡し、見回りは /patrol で呼ぶ。
import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { dispatch, EVENT_URL, PATROL_URL, RECEPTION_NAME, type DurableObjectNamespaceLike, type WorkerEnv } from "../../worker/src/index.js";
import { CHANNEL, comments, mentionPayload, posts, requestRecord, setup, slackRequest } from "./g1-helpers.js";

function fakeNamespace(): DurableObjectNamespaceLike & { got: Request[]; names: string[] } {
  const got: Request[] = [];
  const names: string[] = [];
  return {
    got,
    names,
    idFromName(name) {
      names.push(name);
      return name;
    },
    get() {
      return { fetch: async (r: Request) => (got.push(r), new Response(null, { status: 200 })) };
    },
  };
}

test("受付の入口: Worker の fetch は、どのパスに届いても /event に置き換えて、名前 slackbot の Durable Object に本文と見出しごと渡す", async () => {
  const ns = fakeNamespace();
  const env: WorkerEnv = { RECEPTION: ns };
  await worker.fetch(new Request("https://x.workers.dev/patrol", { method: "POST", headers: { "X-Slack-Signature": "v0=1" }, body: "abc" }), env);
  assert.equal(ns.got[0]!.url, EVENT_URL);
  assert.equal(ns.got[0]!.headers.get("X-Slack-Signature"), "v0=1");
  assert.equal(await ns.got[0]!.text(), "abc");
  assert.deepEqual(ns.names, [RECEPTION_NAME]);
});

test("受付の入口: scheduled は /patrol で見回りを呼ぶ", async () => {
  const ns = fakeNamespace();
  const waits: Promise<unknown>[] = [];
  worker.scheduled({ scheduledTime: 5, cron: "*/5 * * * *" }, { RECEPTION: ns }, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(ns.got[0]!.url, PATROL_URL);
  assert.deepEqual(JSON.parse(await ns.got[0]!.text()), { scheduledTime: 5, cron: "*/5 * * * *" });
});

test("受付の入口: Durable Object の振り分けは /event で受付、応答の後の処理を waitUntil に渡し、/patrol で見回り、ほかは 404", async () => {
  const s = setup();
  const waits: Promise<unknown>[] = [];
  const res = await dispatch(await slackRequest(mentionPayload()), s.receptionist, (p) => waits.push(p));
  assert.equal(res.status, 200);
  assert.equal(waits.length, 1);
  await Promise.all(waits);
  assert.equal(comments(s).length, 1);
  assert.equal(posts(s)[0]!["channel"], CHANNEL);
  const patrol = await dispatch(new Request(PATROL_URL, { method: "POST", body: JSON.stringify({ scheduledTime: 0, cron: "x" }) }), s.receptionist, () => undefined);
  assert.equal(patrol.status, 200);
  assert.equal((await requestRecord(s)).state, "作業中");
  const other = await dispatch(new Request("https://reception.internal/other"), s.receptionist, () => undefined);
  assert.equal(other.status, 404);
});

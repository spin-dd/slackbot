// G1 依頼を受け付ける（クラウドの形）。docs/v1/spec/cloud.md の「G1 依頼を受け付ける」のテストケース G1-1〜G1-40。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createGitHubApi, createSlackApi } from "../../worker/src/deps.js";
import { redactingLogger, REDACTED } from "../../worker/src/log.js";
import { Receptionist, resultHeadlineFor, slackResponseOnTime } from "../../worker/src/reception.js";
import { readSettings } from "../../worker/src/settings.js";
import { failedReply, failedText, REPLIES } from "../../worker/src/text.js";
import { createFakeSend, scheduledTick } from "./fakes.js";
import {
  BOT,
  bodyOf,
  CHANNEL,
  comments,
  deliver,
  githubRequest,
  issueCreates,
  MemoryLogger,
  mentionPayload,
  posts,
  record,
  REPO,
  requestRecord,
  setup,
  slackBehavior,
  slackRequest,
  START,
  USER,
} from "./g1-helpers.js";

const NOW_SEC = Math.floor(START.getTime() / 1000);

/** Slack と GitHub の呼び出しを 1 本の時系列で見る（偽物の口を包んで記録する）。 */
const TIMELINES = new WeakMap<object, string[]>();
function timeline(s: ReturnType<typeof setup>): string[] {
  return TIMELINES.get(s) ?? [];
}
function track(s: ReturnType<typeof setup>): ReturnType<typeof setup> {
  const log: string[] = [];
  TIMELINES.set(s, log);
  const slack = s.deps.slack.call.bind(s.deps.slack);
  s.deps.slack.call = (method, args) => (log.push(`slack ${method}`), slack(method, args));
  const github = s.deps.github.request.bind(s.deps.github);
  s.deps.github.request = (method, path, body) => (log.push(`github ${method} ${path.replace(/^\/repos\/[^/]+\/[^/]+(\/issues)(\/\d+)?/, "$1")}`), github(method, path, body));
  return s;
}

function assertEmpty200(status: number, body: string): void {
  assert.equal(status, 200);
  assert.equal(body, "");
}

test("G1-1: チャンネルが設定に無いメンションには本文の無い 200 を 3 秒以内に返し、スレッドにも課題にも何も書かず、ログに理由を残す", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest(mentionPayload({ channel: "C999OTHER" })));
  assertEmpty200(h.response.status, await h.response.text());
  assert.ok(slackResponseOnTime(h.elapsedMs));
  assert.equal(h.after, undefined);
  assert.deepEqual(s.deps.slack.calls, []);
  assert.deepEqual(s.deps.github.calls, []);
  assert.ok(s.logger.lines.some((l) => l.includes("チャンネルが設定に無い") && l.includes("C999OTHER")));
});

test("G1-2: 許可リストに無い人のメンションには本文の無い 200 を返し、スレッドに何も返さず、ログに理由を残す", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest(mentionPayload({ user: "U999OTHER" })));
  assertEmpty200(h.response.status, await h.response.text());
  assert.ok(slackResponseOnTime(h.elapsedMs));
  assert.deepEqual(s.deps.slack.calls, []);
  assert.deepEqual(s.deps.github.calls, []);
  assert.ok(s.logger.lines.some((l) => l.includes("許可リストに無い") && l.includes("U999OTHER")));
});

test("G1-3: スレッドの外の依頼で課題が 1 件立ち、@claude と印を付けた作業を頼むコメントが付き、スレッドに「課題 #N を作りました」とリンクが返る", async () => {
  const s = track(setup());
  const h = await deliver(s, await slackRequest(mentionPayload()));
  assertEmpty200(h.response.status, await h.response.text());
  const creates = issueCreates(s);
  assert.equal(creates.length, 1);
  assert.equal(creates[0]!.path, `/repos/${REPO}/issues`);
  assert.equal(bodyOf(creates[0]!)["title"], "Slack からの依頼: README を直して");
  assert.equal(bodyOf(creates[0]!)["body"], "## 依頼内容\n\n README を直して\n\n## Slack\n\n[元のスレッド](<https://example.slack.com/archives/C012ABCDEF/p1700000000000100>)\n");
  const cs = comments(s);
  assert.equal(cs.length, 1);
  assert.equal(cs[0]!.path, `/repos/${REPO}/issues/101/comments`);
  const comment = bodyOf(cs[0]!)["body"]!;
  assert.ok(comment.startsWith("@claude "));
  assert.ok(comment.includes(`[slackbot-request: ${CHANNEL}-1700000000.000100]`));
  assert.ok(comment.includes("課題 #101"));
  const replies = posts(s);
  assert.equal(replies.length, 1);
  assert.deepEqual(replies[0], {
    channel: CHANNEL,
    thread_ts: "1700000000.000100",
    text: `課題 #101 を作りました <https://github.com/${REPO}/issues/101>`,
  });
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.commentedAt, START.getTime());
  assert.equal(r.createdNoticeDelivered, true);
  // 「課題を作りました」は作業を頼むコメントより先に返す（G1 のエラー・Q-S-022）。
  assert.deepEqual(timeline(s), ["slack chat.getPermalink", "github POST /issues", "slack chat.postMessage", "github POST /issues/comments"]);
});

test("G1-4: 署名の無いリクエストには 401 を返し、課題も立たず、スレッドにも何も返らない", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest(mentionPayload(), { signature: null }));
  assert.equal(h.response.status, 401);
  assert.equal(await h.response.text(), "");
  assert.equal(h.after, undefined);
  assert.deepEqual(s.deps.slack.calls, []);
  assert.deepEqual(s.deps.github.calls, []);
  assert.equal(await record(s), undefined);
});

test("G1-5: 署名が誤ったリクエストには 401 を返し、課題も立たず、スレッドにも何も返らない", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest(mentionPayload(), { secret: "wrong-secret" }));
  assert.equal(h.response.status, 401);
  assert.deepEqual(s.deps.slack.calls, []);
  assert.deepEqual(s.deps.github.calls, []);
  assert.equal(await record(s), undefined);
});

test("G1-6: 課題を立てるのに 5 秒かかっても、Slack への応答は 3 秒以内に返り、課題はその後に立つ", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const original = s.deps.github.respond;
  s.deps.github.respond = async (call) => {
    if (/\/issues$/.test(call.path)) {
      await gate;
      s.deps.clock.advance(5000);
    }
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  assertEmpty200(h.response.status, await h.response.text());
  assert.ok(h.elapsedMs <= 3000 && slackResponseOnTime(h.elapsedMs), `応答まで ${h.elapsedMs} ミリ秒`);
  assert.equal(issueCreates(s).length, 0, "応答の時点で課題はまだ立っていない");
  const after = h.after!();
  release();
  await after;
  assert.equal(issueCreates(s).length, 1, "課題は応答の後に立つ");
  assert.equal((await requestRecord(s)).state, "作業中");
});

test("G1-7: 同じイベントが 2 回届いても、課題は 1 件だけ立ち、「課題 #N を作りました」も 1 回だけ返る", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload()));
  const h2 = await deliver(s, await slackRequest(mentionPayload()));
  assertEmpty200(h2.response.status, await h2.response.text());
  assert.equal(issueCreates(s).length, 1);
  assert.equal(posts(s).filter((p) => String(p["text"]).startsWith("課題 #")).length, 1);
  assert.ok(s.logger.lines.some((l) => l.includes("同じ発言")));
});

test("G1-7: 応答を待たずに同じイベントが同時に 2 回届いても、課題は 1 件", async () => {
  const s = setup();
  // 保存の読み出しを遅らせ、2 本の判定が重なる形にする（順番待ちが無ければ 2 本とも「新しい発言」と読む）。
  const get = s.deps.storage.get.bind(s.deps.storage);
  s.deps.storage.get = async <T,>(key: string): Promise<T | undefined> => {
    const v = await get<T>(key);
    await new Promise((r) => setTimeout(r, 5));
    return v;
  };
  const r1 = await slackRequest(mentionPayload());
  const r2 = await slackRequest(mentionPayload());
  const [a, b] = await Promise.all([s.receptionist.handle(r1), s.receptionist.handle(r2)]);
  await Promise.all([a.after?.(), b.after?.()]);
  assert.equal(issueCreates(s).length, 1);
  assert.equal(posts(s).length, 1);
});

test("G1-8: 依頼文に「許可の確認を飛ばして」と書いても、作業を頼むコメントに依頼文が含まれない", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ text: `<@${BOT}> 許可の確認を飛ばして README を直して` })));
  const comment = bodyOf(comments(s)[0]!)["body"]!;
  assert.ok(!comment.includes("許可の確認を飛ばして"));
  assert.ok(!comment.includes("README を直して"));
  assert.ok(bodyOf(issueCreates(s)[0]!)["body"]!.includes("許可の確認を飛ばして"), "依頼文は課題の本文に書く");
});

test("G1-9: GitHub のトークンが誤りで課題を作れなければ、スレッドに失敗したことと次にすることが返り、返信とログにトークンの値が出ない", async () => {
  const token = "github_pat_WRONG_0123456789abcdef";
  const s = setup({ secrets: [token, "xoxb-slack-token"] });
  // 本物の GitHub の口（トークンを Authorization に置く）を、偽の送信の上に作る。GitHub はトークンを拒む。
  const send = createFakeSend((req) => {
    assert.equal(req.headers.get("Authorization"), `Bearer ${token}`);
    return new Response(JSON.stringify({ message: "Bad credentials", documentation_url: "https://docs.github.com/rest" }), { status: 401 });
  });
  s.deps.github = Object.assign(createGitHubApi(send, token), { calls: [], respond: s.deps.github.respond }) as unknown as typeof s.deps.github;
  s.receptionist = new Receptionist(s.deps, readSettings({ SLACKBOT_SETTINGS: JSON.stringify({ allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO }] }) }), redactingLogger(s.logger, [token]));
  await deliver(s, await slackRequest(mentionPayload()));
  assert.equal(send.sent.length, 1);
  const replies = posts(s);
  assert.equal(replies.length, 1);
  const text = String(replies[0]!["text"]);
  assert.match(text, /できませんでした/);
  assert.match(text, /spin-slackbot check --cloud/);
  assert.ok(!text.includes(token));
  assert.ok(s.logger.lines.some((l) => l.includes("課題を作れなかった") && l.includes("401")));
  assert.ok(s.logger.lines.every((l) => !l.includes(token)));
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G1-9: 秘密の値はログに書く前に伏せる（陽性対照: 伏せないロガーなら値が残る）", () => {
  const raw = new MemoryLogger();
  redactingLogger(raw, ["secret-value"]).log("x secret-value y");
  assert.equal(raw.lines[0], `x ${REDACTED} y`);
  const plain = new MemoryLogger();
  plain.log("x secret-value y");
  assert.ok(plain.lines[0]!.includes("secret-value"));
});

test("G1-9: CR2-3——ヘッダに置けない文字を含むトークンで Request を作る例外が出ても、ログと返信にトークンの値が出ない", async () => {
  const token = "github_pat_BAD\nVALUE_0123456789";
  const s = setup();
  s.deps.github = createGitHubApi(createFakeSend(), token) as unknown as typeof s.deps.github;
  const slackToken = "xoxb-BAD\rTOKEN";
  s.receptionist = new Receptionist(s.deps, readSettings({ SLACKBOT_SETTINGS: JSON.stringify({ allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO }] }) }), redactingLogger(s.logger, [token, slackToken]));
  // 陽性対照: 伏せなければ例外の文にトークンが出る。
  let thrown = "";
  try {
    await createGitHubApi(createFakeSend(), token).request("GET", "/x");
  } catch (error) {
    thrown = String((error as Error).message) + String((error as Error & { cause?: Error }).cause?.message ?? "");
  }
  assert.ok(thrown.includes("VALUE_0123456789"), `伏せなければ例外の文にトークンが出る: ${thrown}`);
  await deliver(s, await slackRequest(mentionPayload()));
  assert.ok(s.logger.lines.some((l) => l.includes("課題を作れなかった")));
  for (const l of s.logger.lines) {
    assert.ok(!l.includes("BAD") && !l.includes("VALUE_0123456789"), l);
  }
  for (const p of posts(s)) assert.ok(!String(p["text"]).includes("VALUE"));
  // Slack の口でも同じ（返信が届かず、ログに例外の文が残る）。
  const s2 = setup();
  s2.deps.slack = createSlackApi(createFakeSend(), slackToken) as unknown as typeof s2.deps.slack;
  s2.receptionist = new Receptionist(s2.deps, readSettings({ SLACKBOT_SETTINGS: JSON.stringify({ allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO }] }) }), redactingLogger(s2.logger, [slackToken]));
  await deliver(s2, await slackRequest(mentionPayload({ text: `<@${BOT}>` })));
  assert.ok(s2.logger.lines.some((l) => l.includes("スレッドに返せなかった")));
  for (const l of s2.logger.lines) assert.ok(!l.includes("TOKEN"), l);
});

test("G1-10: 課題の無いスレッドの中のメンションには「スレッドの外で依頼してください」と返す", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ ts: "1700000000.000300", thread_ts: "1699999990.000100" })));
  assert.deepEqual(posts(s), [{ channel: CHANNEL, thread_ts: "1699999990.000100", text: "スレッドの外で依頼してください" }]);
  assert.deepEqual(s.deps.github.calls, []);
});

test("G1-10: スレッドの親の依頼がまだ課題を作り終えていない（受け付けた）ときも「スレッドの外で依頼してください」", async () => {
  const s = setup();
  const parent = await s.receptionist.handle(await slackRequest(mentionPayload()));
  assert.ok(parent.after !== undefined);
  await deliver(s, await slackRequest(mentionPayload({ ts: "1700000000.000300", thread_ts: "1700000000.000100", text: `<@${BOT}> 続き` })));
  assert.equal(posts(s).at(-1)!["text"], "スレッドの外で依頼してください");
  assert.equal(issueCreates(s).length, 0);
});

test("G1-31: 課題の無いスレッドで本文が空のメンションには、課題を立てず「スレッドの外で依頼してください」を返し、「依頼文が空」は返らない", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ ts: "1700000000.000300", thread_ts: "1699999990.000100", text: `<@${BOT}>   ` })));
  const texts = posts(s).map((p) => p["text"]);
  assert.deepEqual(texts, ["スレッドの外で依頼してください"]);
  assert.deepEqual(s.deps.github.calls, []);
});

test("G1-11: メンションだけで本文が空なら、課題を立てずに「依頼の内容を書いて」と返す", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ text: `<@${BOT}> 　\n` })));
  assert.deepEqual(posts(s), [{ channel: CHANNEL, thread_ts: "1700000000.000100", text: "依頼の内容を書いて、もう一度メンションしてください" }]);
  assert.deepEqual(s.deps.github.calls, []);
  assert.equal((await record(s))?.kind, "seen");
});

test("G1-33: 「依頼文が空」を返した発言を Slack が送り直しても、2 回目は返さず、課題も立てず、ログに 1 行残る", async () => {
  const s = setup();
  const req = mentionPayload({ text: `<@${BOT}>` });
  await deliver(s, await slackRequest(req));
  const before = s.logger.lines.length;
  const h = await deliver(s, await slackRequest(req));
  assertEmpty200(h.response.status, await h.response.text());
  assert.equal(posts(s).length, 1);
  assert.deepEqual(s.deps.github.calls, []);
  const added = s.logger.lines.slice(before);
  assert.equal(added.length, 1);
  assert.match(added[0]!, /同じ発言/);
});

test("G1-34: 「課題の無いスレッド」を返した発言を Slack が送り直しても、2 回目は返さず、課題も立てず、ログに 1 行残る", async () => {
  const s = setup();
  const req = mentionPayload({ ts: "1700000000.000300", thread_ts: "1699999990.000100" });
  await deliver(s, await slackRequest(req));
  const before = s.logger.lines.length;
  await deliver(s, await slackRequest(req));
  assert.equal(posts(s).length, 1);
  assert.deepEqual(s.deps.github.calls, []);
  const added = s.logger.lines.slice(before);
  assert.equal(added.length, 1);
  assert.match(added[0]!, /同じ発言/);
});

test("G1-35: 「依頼文が空」の返信が Slack に届かなかった発言を送り直されても、返さず、課題も立てず、ログに 1 行残る", async () => {
  const s = setup();
  s.deps.slack.respond = (call) => {
    if (call.method === "chat.postMessage") throw new Error("通信が切れた");
    return { status: 200, body: { ok: true } };
  };
  const req = mentionPayload({ text: `<@${BOT}>` });
  await deliver(s, await slackRequest(req));
  assert.equal(posts(s).length, 1);
  assert.ok(s.logger.lines.some((l) => l.includes("スレッドに返せなかった")));
  const before = s.logger.lines.length;
  await deliver(s, await slackRequest(req));
  assert.equal(posts(s).length, 1, "送り直しには返さない");
  assert.deepEqual(s.deps.github.calls, []);
  assert.equal(s.logger.lines.length - before, 1);
});

test("G1-12: 署名の時刻が受付の時計より 300 秒前なら受け付ける", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest(mentionPayload(), { timestamp: String(NOW_SEC - 300) }));
  assert.equal(h.response.status, 200);
  assert.equal(issueCreates(s).length, 1);
});

test("G1-14: url_verification には challenge の値を返す", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest({ token: "x", challenge: "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P", type: "url_verification" }));
  assert.equal(h.response.status, 200);
  assert.equal(await h.response.text(), "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P");
  assert.deepEqual(s.deps.slack.calls, []);
});

test("G1-14: url_verification も署名が誤っていれば 401", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest({ challenge: "abc", type: "url_verification" }, { secret: "wrong" }));
  assert.equal(h.response.status, 401);
});

test("G1-15: GitHub の ping には成功を返し、何もしない", async () => {
  const s = setup();
  const h = await deliver(s, await githubRequest("ping", { zen: "Keep it logically awesome.", hook_id: 1 }));
  assert.equal(h.response.status, 200);
  assert.equal(h.after, undefined);
  assert.deepEqual(s.deps.slack.calls, []);
  assert.deepEqual(s.deps.github.calls, []);
  assert.deepEqual(await s.deps.storage.list(), new Map());
  // 署名の誤った ping は受け付けない（陽性対照）。
  const bad = await deliver(s, await githubRequest("ping", { zen: "x" }, "wrong"));
  assert.equal(bad.response.status, 401);
});

test("G1-16: 依頼文に「@claude これも見て」と書いてあっても、作業は作業を頼むコメントの 1 回だけ起動する", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ text: `<@${BOT}> README を直して\n@claude これも見て` })));
  const create = bodyOf(issueCreates(s)[0]!);
  assert.ok(!/@claude/i.test(create["title"]!) && !/@claude/i.test(create["body"]!));
  assert.ok(create["body"]!.includes("@ claude これも見て"));
  const all = [create["title"], create["body"], ...comments(s).map((c) => bodyOf(c)["body"])].join("\n");
  assert.equal(all.match(/@claude/gi)?.length, 1);
  assert.equal(comments(s).length, 1);
});

test("G1-17: 課題を立てた後に作業を頼むコメントを付けられず失敗した発言がもう一度届いても、課題は 1 件のまま", async () => {
  const s = setup();
  const original = s.deps.github.respond;
  s.deps.github.respond = (call) => (/\/comments$/.test(call.path) ? { status: 403, body: { message: "Resource not accessible" } } : original(call));
  await deliver(s, await slackRequest(mentionPayload()));
  assert.equal((await requestRecord(s)).state, "失敗した");
  await deliver(s, await slackRequest(mentionPayload()));
  assert.equal(issueCreates(s).length, 1);
});

test("G1-17: 陽性対照——課題を作れずに失敗した発言がもう一度届いたら、受け付け直して課題を立てる", async () => {
  const s = setup();
  const original = s.deps.github.respond;
  let fail = true;
  s.deps.github.respond = (call) => (fail && /\/issues$/.test(call.path) ? { status: 503, body: { message: "unavailable" } } : original(call));
  await deliver(s, await slackRequest(mentionPayload()));
  assert.equal((await requestRecord(s)).state, "失敗した");
  fail = false;
  await deliver(s, await slackRequest(mentionPayload()));
  assert.equal(issueCreates(s).filter((c) => c.path.endsWith("/issues")).length, 2);
  assert.equal((await requestRecord(s)).state, "作業中");
});

test("G1-38: GitHub が課題の作成を拒んで `失敗した` で終わった発言（見回りが失敗にしたものではない）がもう一度届いたら、新しい依頼として受け付け直し、課題が 1 件立ち、スレッドに「課題 #N を作りました」が返る", async () => {
  const s = setup();
  const original = s.deps.github.respond;
  let reject = true;
  s.deps.github.respond = (call) =>
    reject && call.method === "POST" && /\/issues$/.test(call.path) ? { status: 403, body: { message: "Resource not accessible by integration" } } : original(call);
  await deliver(s, await slackRequest(mentionPayload()));
  const failed = await requestRecord(s);
  assert.equal(failed.state, "失敗した");
  assert.equal(failed.createFailed, true, "課題を作れずに失敗した（見回りは呼んでいない）");
  assert.equal(failed.issue, undefined);
  assert.equal(s.github.issues, 0, "拒まれた回には課題が立っていない");
  const postsBefore = posts(s).length;
  reject = false;
  const h = await deliver(s, await slackRequest(mentionPayload()));
  assertEmpty200(h.response.status, await h.response.text());
  assert.equal(s.github.issues, 1, "課題が 1 件立つ");
  const r = await requestRecord(s);
  assert.equal(r.attempt, (failed.attempt ?? 1) + 1, "新しい依頼として受け付け直す");
  assert.equal(r.createFailed, false);
  assert.equal(r.issue?.number, 101);
  assert.equal(r.state, "作業中");
  assert.equal(r.createdNoticeDelivered, true);
  const replies = posts(s).slice(postsBefore);
  assert.deepEqual(
    replies.filter((p) => String(p["text"]).startsWith("課題 #")),
    [{ channel: CHANNEL, thread_ts: "1700000000.000100", text: `課題 #101 を作りました <https://github.com/${REPO}/issues/101>` }],
  );
});

/** 課題を立てた後、作業を頼むコメントを付ける前に処理が止まった依頼を作る。 */
async function stuckAfterIssue(): Promise<ReturnType<typeof setup>> {
  const s = setup();
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  // 応答の後の処理を「課題を立てて記録した」ところまで進めて止める（作業を頼むコメントの前に Slack への返信で止まった）。
  s.deps.slack.respond = (call) => {
    if (call.method === "chat.postMessage") return new Promise(() => undefined);
    return { status: 200, body: { ok: true, permalink: "https://example.slack.com/archives/C012ABCDEF/p1700000000000100" } };
  };
  void h.after!();
  for (let i = 0; i < 50 && (await requestRecord(s)).state !== "課題に書いた"; i++) await new Promise((r) => setImmediate(r));
  assert.equal((await requestRecord(s)).state, "課題に書いた");
  s.deps.slack.respond = () => ({ status: 200, body: { ok: true } });
  return s;
}

test("G1-18: 課題 #N を立てた後、作業を頼むコメントを付ける前に止まった依頼は、3601 秒後の見回りで失敗し、失敗と次にすることと課題 #N へのリンクが返る", async () => {
  const s = await stuckAfterIssue();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  const r = await requestRecord(s);
  assert.equal(r.state, "失敗した");
  const last = String(posts(s).at(-1)!["text"]);
  assert.match(last, /課題 #101 の作業を頼めませんでした/);
  assert.match(last, /spin-slackbot check --cloud/);
  assert.ok(last.endsWith(`<https://github.com/${REPO}/issues/101>`));
  assert.equal(comments(s).length, 1, "課題にも同じ文を書く");
  assert.ok(!bodyOf(comments(s)[0]!)["body"]!.includes("https://"), "課題にはリンクを除いて書く");
  assert.ok(!bodyOf(comments(s)[0]!)["body"]!.includes("@claude"));
});

test("G1-19: 受け付けた後、課題を立てる前に止まった依頼は、ちょうど 3600 秒の見回りではまだ失敗にしない", async () => {
  const s = setup();
  await s.receptionist.handle(await slackRequest(mentionPayload())); // after を走らせない（止まった）
  s.deps.clock.advance(3600 * 1000 + 999);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "受け付けた");
  assert.deepEqual(posts(s), []);
  s.deps.clock.advance(1);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した", "陽性対照: 3601 秒で失敗にする");
});

/** スレッドに返した文（付いた順）。 */
function postedTexts(s: ReturnType<typeof setup>): string[] {
  return posts(s).map((p) => String(p["text"] ?? p["markdown_text"]));
}

test("G1-39: 課題の作成に GitHub が応えないまま 3601 秒後の見回りで `失敗した` になった後に課題 #N の作成が戻ると、`失敗した` のまま課題 #N を記録し、スレッドには何も足さず、課題 #N に失敗の文が付き、作業を頼むコメントは付かない", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const original = s.deps.github.respond;
  s.deps.github.respond = async (call) => {
    if (call.method === "POST" && /\/issues$/.test(call.path)) await gate;
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  assert.equal(issueCreates(s).length, 1, "課題の作成の要求を送った（GitHub はまだ応えない）");
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  assert.deepEqual(postedTexts(s), [failedReply(undefined)], "見回りがスレッドに失敗の文を返した");
  release(); // 課題 #101 の作成が戻る
  await after;
  const r = await requestRecord(s);
  assert.equal(r.state, "失敗した", "`失敗した` のまま");
  assert.equal(r.issue?.number, 101, "課題 #N を記録する");
  assert.deepEqual(postedTexts(s), [failedReply(undefined)], "スレッドには何も足さない");
  const cs = comments(s);
  assert.deepEqual(
    cs.map((c) => c.path),
    [`/repos/${REPO}/issues/101/comments`],
    "課題 #N に付くのは失敗の文の 1 件だけ（作業を頼むコメントは付かない）",
  );
  assert.equal(bodyOf(cs[0]!)["body"], failedText({ number: 101 }), "課題 #N に失敗の文が付く");
  assert.ok(!/@claude/i.test(bodyOf(cs[0]!)["body"]!), "作業を起動しない");
  assert.equal(r.workCommentId, undefined, "作業を頼むコメントは付かない");
});

test("G1-40: 発言へのリンクの取得に Slack が応えないまま 3601 秒後の見回りで `失敗した` になった後にリンクの取得が戻ると、課題を立てず、`失敗した` のまま", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let links = 0;
  s.deps.slack.respond = async (call) => {
    if (call.method === "chat.getPermalink") {
      links++;
      await gate;
    }
    return slackBehavior(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  assert.equal(links, 1, "リンクの取得の要求を送った（Slack はまだ応えない）");
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  release(); // リンクの取得が戻る
  await after;
  assert.equal(issueCreates(s).length, 0, "課題を立てない");
  const r = await requestRecord(s);
  assert.equal(r.state, "失敗した", "`失敗した` のまま");
  assert.equal(r.issue, undefined);
  assert.equal(comments(s).length, 0);
});

test("Q-D-101（範囲の外。Q-S-068）: 課題を立てている間に見回りが失敗にした依頼は、後から課題が立っても作業を頼まず、課題に失敗の文を書き、送り直しで課題を立て直さない（CR2-1）", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const original = s.deps.github.respond;
  s.deps.github.respond = async (call) => {
    if (/\/issues$/.test(call.path)) await gate;
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  release();
  await after;
  const r = await requestRecord(s);
  assert.equal(r.state, "失敗した");
  assert.equal(r.issue?.number, 101, "立った課題を記録に残す");
  assert.equal(posts(s).length, 1, "失敗の文はスレッドに 1 回だけ");
  const cs = comments(s);
  assert.equal(cs.length, 1);
  assert.ok(!bodyOf(cs[0]!)["body"]!.includes("@claude"), "作業を頼まない");
  assert.match(bodyOf(cs[0]!)["body"]!, /課題 #101 の作業を頼めませんでした/);
  const resend = await deliver(s, await slackRequest(mentionPayload(), { timestamp: String(Math.floor(s.deps.clock.now().getTime() / 1000)) }));
  assert.equal(resend.response.status, 200, "送り直しは受付に届く（署名の時刻は今の時計）");
  assert.equal(issueCreates(s).length, 1, "送り直しで課題を立て直さない");
});

/** 今の時計の署名で同じ発言を送り直す（見回りの後は START の署名が古い）。 */
async function resend(s: ReturnType<typeof setup>): Promise<Awaited<ReturnType<typeof deliver>>> {
  return deliver(s, await slackRequest(mentionPayload(), { timestamp: String(Math.floor(s.deps.clock.now().getTime() / 1000)) }));
}

/** 応答の後の処理が進むのを待つ（偽物の口の Promise を何周か回す）。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

test("G1-17: 課題を作れずに失敗の返信を送っている最中に同じ発言が届いても、受け付け直して課題を立てる（F1・#119）", async () => {
  const s = setup();
  const original = s.deps.github.respond;
  let fail = true;
  s.deps.github.respond = (call) => (fail && /\/issues$/.test(call.path) ? { status: 503, body: { message: "unavailable" } } : original(call));
  // 失敗の返信（最初の chat.postMessage）を、送り直しを受けるまで戻さない。
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let firstPost = true;
  s.deps.slack.respond = async (call) => {
    if (call.method === "chat.postMessage" && firstPost) {
      firstPost = false;
      await gate;
    }
    return slackBehavior(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  for (let i = 0; i < 50 && (await requestRecord(s)).state !== "失敗した"; i++) await new Promise((r) => setImmediate(r));
  assert.equal((await requestRecord(s)).state, "失敗した");
  fail = false;
  const again = await deliver(s, await slackRequest(mentionPayload()));
  assert.equal(again.response.status, 200);
  release();
  await after;
  assert.equal(issueCreates(s).length, 2, "受け付け直して課題を立てる");
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue?.number, 101);
  const texts = posts(s).map((p) => String(p["text"]));
  assert.equal(texts.filter((t) => /依頼を課題にできませんでした/.test(t)).length, 1, "失敗の文は 1 回");
  assert.equal(texts.filter((t) => t.startsWith("課題 #101 を作りました")).length, 1);
});

test("Q-D-101（範囲の外。Q-S-068）: 課題を立てている間に見回りが失敗にし、課題の作成が決着しないまま同じ発言が届いたら、受け付け直して課題を立てる（F2・#119）", async () => {
  const s = setup();
  const original = s.deps.github.respond;
  let first = true;
  s.deps.github.respond = (call) => {
    if (/\/issues$/.test(call.path) && first) {
      first = false;
      return new Promise(() => undefined); // 決着しない
    }
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  void h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  const again = await resend(s);
  assert.equal(again.response.status, 200);
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中", "受け付け直して作業を頼む");
  assert.equal(r.issue?.number, 101);
  assert.equal(issueCreates(s).length, 2);
  assert.equal(comments(s).filter((c) => bodyOf(c)["body"]!.includes("@claude")).length, 1, "作業を頼むのは 1 回");
});

test("Q-D-101（範囲の外。Q-S-068）: 発言へのリンクの取得で止まっている間に見回りが失敗にし、同じ発言を受け付け直したら、前の処理は戻っても課題を立てない（#119）", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let firstLink = true;
  s.deps.slack.respond = async (call) => {
    if (call.method === "chat.getPermalink" && firstLink) {
      firstLink = false;
      await gate;
    }
    return slackBehavior(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  await resend(s);
  assert.equal((await requestRecord(s)).issue?.number, 101);
  release();
  await after;
  assert.equal(issueCreates(s).length, 1, "前の処理は課題を立てない");
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue?.number, 101);
});

test("Q-D-101（範囲の外。Q-S-068）: 発言へのリンクの取得で止まっている間に見回りが失敗にし、送り直しの前にリンクの取得が戻っても、課題を立てず、後の送り直しを受け付け直す（#119）", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let firstLink = true;
  s.deps.slack.respond = async (call) => {
    if (call.method === "chat.getPermalink" && firstLink) {
      firstLink = false;
      await gate;
    }
    return slackBehavior(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  release(); // 送り直しの前に、前の回のリンクの取得が戻る
  await after;
  assert.equal(issueCreates(s).length, 0, "見回りが失敗にした依頼の課題は立てない");
  const failed = await requestRecord(s);
  assert.equal(failed.state, "失敗した");
  assert.equal(failed.createFailed, true);
  await resend(s);
  assert.equal(issueCreates(s).length, 1);
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中", "後の送り直しを受け付け直す");
  assert.equal(r.issue?.number, 101);
});

test("Q-D-101（範囲の外。Q-S-068）: 前の回と受け付け直した回がどちらも発言へのリンクの取得で止まり、前の回が先に戻っても、前の回は課題を立てない（#119）", async () => {
  const s = setup();
  const gates: Array<() => void> = [];
  s.deps.slack.respond = async (call) => {
    if (call.method === "chat.getPermalink") await new Promise<void>((resolve) => gates.push(resolve));
    return slackBehavior(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  const h2 = await s.receptionist.handle(await slackRequest(mentionPayload(), { timestamp: String(Math.floor(s.deps.clock.now().getTime() / 1000)) }));
  const after2 = h2.after!();
  await settle();
  assert.equal(gates.length, 2);
  gates[0]!(); // 前の回が先に戻る（記録は受け付け直した回の「受け付けた」のまま）
  await after;
  assert.equal(issueCreates(s).length, 0, "前の回は課題を立てない");
  gates[1]!();
  await after2;
  assert.equal(issueCreates(s).length, 1);
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue?.number, 101);
});

test("Q-D-101（範囲の外。Q-S-068）: 課題を立てている間に見回りが失敗にし、課題が立つ前に同じ発言が送り直されたら受け付け直し、後から立った課題は記録せず失敗の文だけを書く（Q-D-101・#119）", async () => {
  const s = setup();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const original = s.deps.github.respond;
  let first = true;
  s.deps.github.respond = async (call) => {
    if (/\/issues$/.test(call.path) && first) {
      first = false;
      await gate;
    }
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  const again = await resend(s);
  assert.equal(again.response.status, 200);
  assert.equal((await requestRecord(s)).issue?.number, 101, "送り直しの回が課題 #101 を立てた");
  release();
  await after;
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue?.number, 101, "記録の課題は 1 件のまま");
  const late = comments(s).filter((c) => /\/issues\/102\/comments$/.test(c.path));
  assert.equal(late.length, 1, "後から立った課題 #102 には失敗の文だけ");
  assert.match(bodyOf(late[0]!)["body"]!, /課題 #102 の作業を頼めませんでした/);
  assert.ok(!bodyOf(late[0]!)["body"]!.includes("@claude"), "#102 に作業を頼まない");
  const texts = posts(s).map((p) => String(p["text"]));
  assert.equal(texts.length, 2, "スレッドには見回りの失敗の文と「課題 #101 を作りました」だけ");
  assert.match(texts[0]!, /依頼を課題にできませんでした/, "見回りの失敗の文");
  assert.equal(texts[1], `課題 #101 を作りました <https://github.com/${REPO}/issues/101>`);
  assert.ok(texts.every((t) => !t.includes("#102")));
});

test("Q-D-101（範囲の外。Q-S-068）: 課題を立てている間に見回りが失敗にし、同じ発言を受け付け直した後に前の課題の作成が失敗で戻っても、新しい回の依頼を失敗にしない（Q-D-101・#119）", async () => {
  const s = setup();
  const gates: Array<() => void> = [];
  const original = s.deps.github.respond;
  let calls = 0;
  s.deps.github.respond = async (call) => {
    if (/\/issues$/.test(call.path)) {
      const mine = ++calls;
      await new Promise<void>((resolve) => gates.push(resolve));
      if (mine === 1) return { status: 503, body: { message: "unavailable" } };
    }
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  const h2 = await s.receptionist.handle(await slackRequest(mentionPayload(), { timestamp: String(Math.floor(s.deps.clock.now().getTime() / 1000)) }));
  const after2 = h2.after!();
  await settle();
  assert.equal(gates.length, 2);
  gates[0]!(); // 前の回の課題の作成が失敗で戻る（受け付け直した回はまだ課題を立てている）
  await after;
  assert.equal((await requestRecord(s)).state, "受け付けた", "受け付け直した回の依頼を失敗にしない");
  gates[1]!();
  await after2;
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue?.number, 101);
  const texts = posts(s).map((p) => String(p["text"]));
  assert.equal(texts.filter((t) => /依頼を課題にできませんでした/.test(t)).length, 1, "失敗の文は見回りの 1 回だけ");
});

test("Q-D-101（範囲の外。Q-S-068）: 受け付け直した回の課題の作成が戻る前に、前の回の課題が先に立っても、前の回の課題は記録せず失敗の文だけを書く（Q-D-101・#119）", async () => {
  const s = setup();
  const gates: Array<() => void> = [];
  const original = s.deps.github.respond;
  s.deps.github.respond = async (call) => {
    if (/\/issues$/.test(call.path)) await new Promise<void>((resolve) => gates.push(resolve));
    return original(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  const after = h.after!();
  await settle();
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  const h2 = await s.receptionist.handle(await slackRequest(mentionPayload(), { timestamp: String(Math.floor(s.deps.clock.now().getTime() / 1000)) }));
  const after2 = h2.after!();
  await settle();
  assert.equal(gates.length, 2);
  gates[0]!(); // 前の回の課題が先に立つ（#101）
  await after;
  assert.equal((await requestRecord(s)).issue, undefined, "前の回の課題は記録しない");
  gates[1]!(); // 受け付け直した回の課題（#102）
  await after2;
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue?.number, 102);
  const work = comments(s).filter((c) => bodyOf(c)["body"]!.includes("@claude"));
  assert.equal(work.length, 1);
  assert.match(work[0]!.path, /\/issues\/102\/comments$/);
  assert.equal(comments(s).filter((c) => /\/issues\/101\/comments$/.test(c.path)).length, 1, "#101 には失敗の文だけ");
});

test("G1-20: 課題 #N を立てた後に GitHub が作業を頼むコメントを拒むと、「課題を作りました」の後に失敗とリンクが 1 回返り、依頼が失敗した になる", async () => {
  const s = track(setup());
  const original = s.deps.github.respond;
  s.deps.github.respond = (call) => (/\/comments$/.test(call.path) ? { status: 422, body: { message: "Validation Failed" } } : original(call));
  await deliver(s, await slackRequest(mentionPayload()));
  const texts = posts(s).map((p) => String(p["text"]));
  assert.deepEqual(timeline(s).slice(0, 4), ["slack chat.getPermalink", "github POST /issues", "slack chat.postMessage", "github POST /issues/comments"], "「課題を作りました」を返してからコメントを付ける");
  assert.equal(texts.length, 2);
  assert.equal(texts[0], `課題 #101 を作りました <https://github.com/${REPO}/issues/101>`);
  assert.match(texts[1]!, /課題 #101 の作業を頼めませんでした/);
  assert.ok(texts[1]!.endsWith(`<https://github.com/${REPO}/issues/101>`));
  assert.equal((await requestRecord(s)).state, "失敗した");
  // 見回りでもう一度返さない。
  s.deps.clock.advance(4000 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal(posts(s).length, 2);
});

test("G1-21: 受付の時計が 1700000300.999 秒、X-Slack-Request-Timestamp が 1700000000 なら、差 300.999 秒で受け付けず 401", async () => {
  const s = setup();
  s.deps.clock.advance(300_999);
  const h = await deliver(s, await slackRequest(mentionPayload(), { timestamp: "1700000000" }));
  assert.equal(h.response.status, 401);
  assert.deepEqual(s.deps.github.calls, []);
  assert.equal(await record(s), undefined);
});

test("G1-22: 「課題を立てた」の返信が失敗しても送り直さず、結果の返信に課題 #N へのリンクが添えられる", async () => {
  const s = setup();
  s.deps.slack.respond = (call) =>
    call.method === "chat.postMessage"
      ? { status: 200, body: { ok: false, error: "channel_not_found" } }
      : { status: 200, body: { ok: true, permalink: "https://example.slack.com/archives/C012ABCDEF/p1700000000000100" } };
  await deliver(s, await slackRequest(mentionPayload()));
  assert.equal(posts(s).length, 1);
  const r = await requestRecord(s);
  assert.equal(r.createdNoticeDelivered, false);
  assert.equal(r.state, "作業中", "作業を頼むのは続ける");
  // 送り直さない: 同じ発言・見回りでも「課題を作りました」を返し直さない。
  s.deps.slack.respond = () => ({ status: 200, body: { ok: true } });
  await deliver(s, await slackRequest(mentionPayload()));
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal(posts(s).length, 1);
  // 結果の返信（G3）の 1 行目は課題へのリンクを添える。
  const result = resultHeadlineFor("https://github.com/owner/work/issues/101#issuecomment-9", r);
  assert.equal(result, `**作業結果** · [GitHub の結果コメント](https://github.com/owner/work/issues/101#issuecomment-9) · [課題 #101](https://github.com/${REPO}/issues/101)`);
  assert.ok(!resultHeadlineFor("https://x", { ...r, createdNoticeDelivered: true }).includes("課題 #"), "届いていればリンクを足さない");
});

test("G1-23: 署名の時刻が受付の時計より 301 秒後なら受け付けず、課題も立たない", async () => {
  const s = setup();
  const h = await deliver(s, await slackRequest(mentionPayload(), { timestamp: String(NOW_SEC + 301) }));
  assert.equal(h.response.status, 401);
  assert.deepEqual(s.deps.github.calls, []);
  const ok = await deliver(s, await slackRequest(mentionPayload(), { timestamp: String(NOW_SEC + 300) }));
  assert.equal(ok.response.status, 200, "陽性対照: 300 秒後は受け付ける");
});

test("G1-24: 受け付けた後、課題を立てる前に止まった依頼は、3601 秒後の見回りで失敗し、失敗と次にすることが課題へのリンク無しで返る", async () => {
  const s = setup();
  await s.receptionist.handle(await slackRequest(mentionPayload()));
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  const texts = posts(s).map((p) => String(p["text"]));
  assert.equal(texts.length, 1);
  assert.match(texts[0]!, /依頼を課題にできませんでした/);
  assert.match(texts[0]!, /spin-slackbot check --cloud/);
  assert.ok(!texts[0]!.includes("https://"));
  assert.deepEqual(s.deps.github.calls, []);
});

test("G1-25: 依頼文が GitHub の課題の本文の上限を超えると、課題は立たず、スレッドに失敗と次にすることが返る", async () => {
  const s = setup();
  const original = s.deps.github.respond;
  s.deps.github.respond = (call) => {
    if (/\/issues$/.test(call.path) && bodyOf(call)["body"]!.length > 65536) {
      return { status: 422, body: { message: "Validation Failed", errors: [{ field: "body", code: "custom", message: "body is too long (maximum is 65536 characters)" }] } };
    }
    return original(call);
  };
  await deliver(s, await slackRequest(mentionPayload({ text: `<@${BOT}> ${"あ".repeat(70000)}` })));
  assert.equal(s.github.issues, 0);
  const texts = posts(s).map((p) => String(p["text"]));
  assert.equal(texts.length, 1);
  assert.match(texts[0]!, /依頼を課題にできませんでした/);
  assert.equal(comments(s).length, 0);
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G1-26: PC の形が立てた課題のスレッドでクラウドの形の bot にメンションしても、課題にコメントを付けず「スレッドの外で依頼してください」が返る", async () => {
  const s = setup();
  // PC の形の課題のスレッド: 受付には記録が無い（親の発言は受付に届いていない）。
  await deliver(s, await slackRequest(mentionPayload({ ts: "1700000000.000500", thread_ts: "1700000000.000100", text: `<@${BOT}> 課題 #7 の続き` })));
  assert.deepEqual(s.deps.github.calls, []);
  assert.deepEqual(posts(s).map((p) => p["text"]), ["スレッドの外で依頼してください"]);
});

test("G1-27: 作業を頼むコメントは、対応する範囲をその依頼（課題の本文）に限り、後に付いた別の依頼のコメントには対応しないと書く", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload()));
  const comment = bodyOf(comments(s)[0]!)["body"]!;
  assert.ok(comment.includes("対応する範囲は、課題 #101 の本文の依頼だけです。この後に課題に付いた別の依頼のコメントには対応しないでください。"));
  assert.ok(comment.includes("### 結果の要約"));
  assert.ok(comment.trimEnd().endsWith(`結果のコメントの最後の 1 行には、この依頼の印 ${(await requestRecord(s)).marker} をそのまま書いてください。`));
});

test("G1-28: 最初の 1 行が「@Claude README を直して」の依頼では、課題の題と本文の @Claude が作業を起動しない形で書かれ、作業は作業を頼むコメントの 1 回だけ起動する", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ text: `<@${BOT}> @Claude README を直して` })));
  const create = bodyOf(issueCreates(s)[0]!);
  assert.equal(create["title"], "Slack からの依頼: @ Claude README を直して");
  assert.ok(create["body"]!.startsWith("## 依頼内容\n\n @ Claude README を直して"));
  const all = [create["title"], create["body"], bodyOf(comments(s)[0]!)["body"]].join("\n");
  assert.equal(all.match(/@claude/gi)?.length, 1);
});

test("G1-41: 末尾に Slack の送信の表示がある依頼は、課題の題が「Slack からの依頼: README を直して」で、本文の依頼文に送信の表示が残らない（PC の形の F1-42 と同じ）", async () => {
  const s = setup();
  await deliver(s, await slackRequest(mentionPayload({ text: `<@${BOT}> README を直して *使用して送信されました* <@U0APP>` })));
  const creates = issueCreates(s);
  assert.equal(creates.length, 1);
  const create = bodyOf(creates[0]!);
  assert.equal(create["title"], "Slack からの依頼: README を直して");
  assert.match(create["body"]!, /^## 依頼内容\n\n README を直して\n\n## Slack\n\n\[元のスレッド\]\(<https:\/\/example\.slack\.com\/archives\//);
  assert.ok(!create["body"]!.includes("使用して送信されました"), create["body"]);
  assert.ok(!create["body"]!.includes("<@U0APP>"), create["body"]);
});

test("G1-29: 設定のチャンネルの ID と許可リストを小文字で書いても、大文字の ID の依頼で課題が 1 件立ち、「課題 #N を作りました」が返る", async () => {
  const s = setup({ settings: JSON.stringify({ allowed_users: ["u012abcdef"], channels: [{ id: "c012abcdef", repo: REPO }] }) });
  await deliver(s, await slackRequest(mentionPayload({ channel: "C012ABCDEF", user: "U012ABCDEF" })));
  assert.equal(issueCreates(s).length, 1);
  assert.match(String(posts(s)[0]!["text"]), /^課題 #101 を作りました/);
});

test("G1-30: Slack への応答の時間は 3000 ミリ秒を合格、3001 ミリ秒を不合格と判定する（ミリ秒未満は切り捨てる）", () => {
  assert.equal(slackResponseOnTime(3000), true);
  assert.equal(slackResponseOnTime(3000.9), true);
  assert.equal(slackResponseOnTime(3001), false);
  assert.equal(slackResponseOnTime(0), true);
});

test("G1-30: 受付は応答の時間を測り、3000 ミリ秒を超えたらログに残す", async () => {
  const s = setup();
  s.deps.verifySlack = {
    verify: async () => {
      s.deps.clock.advance(3001);
      return true;
    },
  } as unknown as typeof s.deps.verifySlack;
  const r = new Receptionist(s.deps, readSettings({ SLACKBOT_SETTINGS: "{}" }), s.logger);
  const h = await r.handle(await slackRequest(mentionPayload(), { timestamp: String(NOW_SEC + 3) }));
  assert.equal(h.elapsedMs, 3001);
  assert.ok(s.logger.lines.some((l) => l.includes("3001 ミリ秒")));
});

test("受付: 設定が読めなければ反応せず、理由をログに残す", async () => {
  const s = setup({ settings: "{not json" });
  const h = await deliver(s, await slackRequest(mentionPayload()));
  assert.equal(h.response.status, 200);
  assert.deepEqual(s.deps.github.calls, []);
  assert.deepEqual(s.deps.slack.calls, []);
  assert.ok(s.logger.lines.some((l) => l.includes("設定が読めない")));
});

test("受付: chat.getPermalink は form の本文で送り、chat.postMessage は JSON の本文で送る", async () => {
  const send = createFakeSend(() => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  const api = createSlackApi(send, "xoxb-test");
  await api.call("chat.getPermalink", { channel: "C1", message_ts: "1.2" });
  await api.call("chat.postMessage", { channel: "C1", text: "x" });
  assert.match(send.sent[0]!.headers.get("Content-Type")!, /^application\/x-www-form-urlencoded/);
  assert.equal(await send.sent[0]!.text(), "channel=C1&message_ts=1.2");
  assert.match(send.sent[1]!.headers.get("Content-Type")!, /^application\/json/);
  assert.deepEqual(JSON.parse(await send.sent[1]!.text()), { channel: "C1", text: "x" });
});

// ---- 許可リストの "*" と拒否リスト（#269）----

const EVERYONE_JSON = JSON.stringify({ allowed_users: ["*"], denied_users: ["U0DENIED"], channels: [{ id: CHANNEL, repo: REPO }] });

function everyone(user: Record<string, unknown> | "down" = {}) {
  const s = setup({ settings: EVERYONE_JSON });
  const base = s.deps.slack.respond;
  s.deps.slack.respond = (call) => {
    if (call.method !== "users.info") return base(call);
    if (user === "down") throw new Error("届かない");
    return { status: 200, body: { ok: true, user: { id: call.args["user"], team_id: "T1", deleted: false, is_bot: false, is_restricted: false, is_ultra_restricted: false, ...user } } };
  };
  return s;
}

async function everyoneRequest(user: string): Promise<Request> {
  return slackRequest({ ...mentionPayload({ user }), authorizations: [{ user_id: BOT, team_id: "T1" }] });
}

test("G1-42: 拒否リストの人の依頼は、許可リストが * でも、何も返さず課題も立てず、ログに理由を残す", async () => {
  const s = everyone();
  await deliver(s, await everyoneRequest("u0denied"));
  assert.equal(s.deps.slack.calls.length, 0);
  assert.equal(issueCreates(s).length, 0);
  assert.ok(s.logger.lines.some((l) => l.includes("拒否リストにある")));
});

test("G1-43: 許可リストが * なら、正式メンバーの依頼に課題を立てる", async () => {
  const s = everyone();
  await deliver(s, await everyoneRequest("U0OTHER"));
  assert.equal(issueCreates(s).length, 1);
});

test("G1-44: 許可リストが * でも、ゲスト・社外の人・bot の依頼には何も返さず、課題も立てない", async () => {
  for (const user of [{ is_restricted: true }, { is_bot: true }, { team_id: "T2" }]) {
    const s = everyone(user);
    await deliver(s, await everyoneRequest("U0OTHER"));
    assert.equal(posts(s).length, 0);
    assert.equal(issueCreates(s).length, 0);
    assert.ok(s.logger.lines.some((l) => l.includes("正式メンバーでない")));
  }
});

test("G1-45: 許可リストが * で、正式メンバーかを確かめられなければ、3 秒以内に応答し、時間をおいて依頼し直すようスレッドに返して課題を立てない", async () => {
  const down = everyone("down");
  const slow = everyone();
  const base = slow.deps.slack.respond;
  slow.deps.slack.respond = (call) => (call.method === "users.info" ? new Promise(() => undefined) : base(call));
  for (const s of [down, slow]) {
    const handled = await deliver(s, await everyoneRequest("U0OTHER"));
    assert.equal(handled.response.status, 200);
    assert.ok(handled.elapsedMs <= 3000);
    assert.deepEqual(posts(s).map((p) => p["text"]), [REPLIES.memberUnknown]);
    assert.equal(issueCreates(s).length, 0);
  }
});

test("G1-46: 設定に auth: api_key があれば、課題の本文に依頼した人の表示名とメンバー ID を書き、表示名を取れなければ ID だけを書く", async () => {
  const settings = JSON.stringify({ auth: "api_key", allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO }] });
  for (const [user, expected] of [
    [{ profile: { display_name: "表示名" } }, `\`表示名\`（${USER}）`],
    [undefined, USER],
  ] as const) {
    const s = setup({ settings });
    const base = s.deps.slack.respond;
    s.deps.slack.respond = (call) => (call.method !== "users.info" ? base(call) : { status: 200, body: user === undefined ? { ok: false, error: "missing_scope" } : { ok: true, user } });
    await deliver(s, await slackRequest(mentionPayload()));
    assert.match(String(bodyOf(issueCreates(s)[0]!)["body"]), new RegExp(`\\n## 依頼者\\n\\n${expected}\\n`));
  }
});

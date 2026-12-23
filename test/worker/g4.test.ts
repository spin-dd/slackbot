// G4 続きの依頼と同時の依頼（クラウドの形）。docs/v1/spec/cloud.md の「G4 続きの依頼と同時の依頼」のテストケース G4-1〜G4-25 と、
// 見回りが止まった続きの依頼を失敗にするときの課題への書き方（#106。仕様のテストケースに無い）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { redactingLogger } from "../../worker/src/log.js";
import { Receptionist, resultHeadlineFor, STUCK_LIMIT_SECONDS, type Handled, type RequestRecord } from "../../worker/src/reception.js";
import { readSettings } from "../../worker/src/settings.js";
import { failedReply, failedText, followUpBody, REPLIES } from "../../worker/src/text.js";
import { WORK_ACCOUNT_LOGIN, WORK_RUN_NAME, WORK_WORKFLOW_PATH } from "../../worker/src/workflow.js";
import type { GitHubCall, SlackCall } from "./fakes.js";
import { scheduledTick } from "./fakes.js";
import {
  BOT,
  bodyOf,
  CHANNEL,
  comments,
  deliver,
  githubRequest,
  mentionPayload,
  MemoryLogger,
  posts,
  REPO,
  requestRecord,
  setup,
  slackBehavior,
  slackRequest,
  USER,
  type FakeComment,
  type Setup,
} from "./g1-helpers.js";

/** スレッドの親（新しい依頼）の発言の時刻。 */
const TS = "1700000000.000100";
/** 続きの依頼の発言の時刻。 */
const F1 = "1700000000.000200";
const F2 = "1700000000.000300";
const F3 = "1700000000.000400";

/** 雛形の run-name を評価した値（GitHub が display_title に入れる値）。 */
function displayTitle(issue: number, commentId: number): string {
  return WORK_RUN_NAME.replace("${{ github.event.issue.number }}", String(issue)).replace("${{ github.event.comment.id }}", String(commentId));
}

function runPayload(r: RequestRecord, conclusion: string): Record<string, unknown> {
  return {
    action: "completed",
    workflow_run: { id: 9001, name: "slackbot", path: WORK_WORKFLOW_PATH, event: "issue_comment", status: "completed", conclusion, display_title: displayTitle(r.issue!.number, r.workCommentId!) },
    repository: { full_name: REPO },
  };
}

async function runCompleted(s: Setup, r: RequestRecord, conclusion: string): Promise<Handled> {
  return deliver(s, await githubRequest("workflow_run", runPayload(r, conclusion)));
}

/** 作業（claude-code-action）が頼んだとおりに書いた結果のコメント。 */
function addResult(s: Setup, r: RequestRecord, lines: readonly string[] = ["README の誤字を直した", "テストを足した", "PR を作った"]): void {
  s.github.addComment(r.issue!.number, ["**Claude finished the task**", "", "### 結果の要約", ...lines.map((l) => `- ${l}`), "", r.marker].join("\n"), WORK_ACCOUNT_LOGIN);
}

/** 新しい依頼を受け付けて作業を頼むところまで進める（課題 #N の作業中）。 */
async function working(s: Setup, ts = TS): Promise<RequestRecord> {
  await deliver(s, await slackRequest(mentionPayload({ ts })));
  const r = await requestRecord(s, ts);
  assert.equal(r.state, "作業中");
  assert.ok(r.issue !== undefined && r.workCommentId !== undefined);
  return r;
}

/** 作業が成功で終わって結果を返したところまで進める（課題 #N の作業は終わっている）。 */
async function finished(s: Setup, ts = TS, lines?: readonly string[]): Promise<RequestRecord> {
  const r = await working(s, ts);
  addResult(s, r, lines);
  await runCompleted(s, r, "success");
  const done = await requestRecord(s, ts);
  assert.equal(done.state, "結果を返した");
  return done;
}

/** スレッド（親の発言 thread）で続きを頼む発言。 */
function followUp(ts: string, text = `<@${BOT}> 続きをして`, thread = TS, user = USER): Record<string, unknown> {
  return mentionPayload({ ts, thread_ts: thread, text, user });
}

/** 課題 n に付いたコメント（受付と作業の両方。付いた順）。 */
function issueComments(s: Setup, n: number): FakeComment[] {
  return s.github.comments.get(n) ?? [];
}

/** 受付が課題に付けたコメントのうち、作業を起動する綴り（@claude、大文字小文字を問わない）を含むもの。 */
function workTriggers(s: Setup, from = 0): GitHubCall[] {
  return comments(s)
    .slice(from)
    .filter((c) => /@claude/i.test(bodyOf(c)["body"] ?? ""));
}

/** 続きの依頼のコメント（本文が「Slack の発言: 」の行を持つ）。 */
function followUpComments(s: Setup, from = 0): GitHubCall[] {
  return comments(s)
    .slice(from)
    .filter((c) => /\nSlack の発言: /.test(bodyOf(c)["body"] ?? ""));
}

function permalinkOf(ts: string, channel = CHANNEL): string {
  return `https://example.slack.com/archives/${channel}/p${ts.replace(".", "")}`;
}

function textsOf(s: Setup, from = 0): string[] {
  return posts(s)
    .slice(from)
    .map((p) => String(p["text"] ?? p["markdown_text"]));
}

test("G4-1: 前の作業が終わった課題のスレッドで続きを頼むと、続きの依頼のコメントと作業を頼むコメントが付き、スレッドに受け付けたことが返る", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  const before = { c: comments(s).length, p: posts(s).length };
  const h = await deliver(s, await slackRequest(followUp(F1)));
  assert.equal(h.response.status, 200);
  const added = comments(s).slice(before.c);
  assert.equal(added.length, 2, "続きの依頼のコメントと作業を頼むコメント");
  assert.equal(added[0]!.path, `/repos/${REPO}/issues/${n}/comments`);
  assert.equal(bodyOf(added[0]!)["body"], followUpBody(" 続きをして", permalinkOf(F1)));
  assert.equal(added[1]!.path, `/repos/${REPO}/issues/${n}/comments`);
  assert.match(bodyOf(added[1]!)["body"]!, /^@claude /);
  const r = await requestRecord(s, F1);
  assert.equal(r.state, "作業中");
  assert.equal(r.threadTs, TS);
  assert.deepEqual(r.issue, parent.issue);
  const commentUrl = issueComments(s, n).find((c) => c.body.startsWith(" 続きをして"))!.html_url;
  assert.equal(r.followUpCommentUrl, commentUrl);
  assert.equal(r.workCommentId, issueComments(s, n).at(-1)!.id);
  const replies = posts(s).slice(before.p);
  assert.equal(replies.length, 1);
  assert.equal(replies[0]!["thread_ts"], TS, "スレッドの親に返す");
  assert.equal(replies[0]!["text"], `課題 #${n} に続きの依頼を書きました <${commentUrl}>\n\n追記した依頼\n> 続きをして`);
  assert.equal(s.deps.github.calls.filter((c) => c.method === "POST" && /\/issues$/.test(c.path)).length, 1, "課題は立てない");
});

test("G4-2: 作業中の課題のスレッドで続きを頼むと、コメントを付けずに「断った」が返り、前の作業が終わっても作業を頼むコメントは付かない", async () => {
  const s = setup();
  const parent = await working(s);
  const before = { c: comments(s).length, p: posts(s).length };
  await deliver(s, await slackRequest(followUp(F1)));
  assert.equal(comments(s).length, before.c, "課題にコメントが付かない");
  assert.deepEqual(
    posts(s).slice(before.p).map((p) => [p["thread_ts"], p["text"]]),
    [[TS, REPLIES.refused]],
  );
  assert.equal(REPLIES.refused, "前の依頼が動いています。終わってから、もう一度依頼してください");
  assert.equal((await requestRecord(s, F1)).state, "断った");
  // 前の作業が成功で終わって結果を返しても、断った依頼の作業は頼まない。
  addResult(s, parent);
  await runCompleted(s, parent, "success");
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.equal(workTriggers(s, before.c).length, 0, "作業を頼むコメントは付かない");
  assert.equal(followUpComments(s).length, 0);
  assert.equal((await requestRecord(s, F1)).state, "断った");
});

test("G4-3: 作業の終わった課題に続きの依頼を 3 件続けて頼むと、最初の 1 件だけがコメントされて作業が進み、ほかの 2 件は断られる", async () => {
  const s = setup();
  await finished(s);
  const before = { c: comments(s).length, p: posts(s).length };
  for (const ts of [F1, F2, F3]) await deliver(s, await slackRequest(followUp(ts, `<@${BOT}> 続き ${ts}`)));
  assert.equal(followUpComments(s, before.c).length, 1);
  assert.match(bodyOf(followUpComments(s, before.c)[0]!)["body"]!, new RegExp(`続き ${F1.replace(".", "\\.")}`));
  assert.equal(workTriggers(s, before.c).length, 1);
  assert.equal((await requestRecord(s, F1)).state, "作業中");
  assert.equal((await requestRecord(s, F2)).state, "断った");
  assert.equal((await requestRecord(s, F3)).state, "断った");
  assert.equal(textsOf(s, before.p).filter((t) => t === REPLIES.refused).length, 2);
});

test("G4-4: 課題 #N の作業中でも、別の課題 #M のスレッドの続きの依頼はすぐ作業が始まる", async () => {
  const s = setup();
  const TS_M = "1700000000.000150";
  const n = await working(s, TS);
  const m = await finished(s, TS_M);
  assert.notEqual(n.issue!.number, m.issue!.number);
  const before = comments(s).length;
  await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> M の続き`, TS_M)));
  const r = await requestRecord(s, F1);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue!.number, m.issue!.number);
  const added = comments(s).slice(before);
  assert.equal(added.length, 2);
  assert.ok(added.every((c) => c.path === `/repos/${REPO}/issues/${m.issue!.number}/comments`), "課題 #M にだけ付く");
  assert.equal((await requestRecord(s, TS)).state, "作業中", "課題 #N の作業はそのまま");
});

test("G4-5: 確認事項がスレッドに返った後に「承認します」とメンションすると、同じ課題で作業が続く", async () => {
  const s = setup();
  const parent = await finished(s, TS, ["確認事項: 既存の API を消してよいですか", "消すなら移行の手順を書きます", "返事を待っています"]);
  assert.ok(textsOf(s).some((t) => t.includes("確認事項")), "確認事項がスレッドに返った");
  const before = comments(s).length;
  await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> 承認します`)));
  const r = await requestRecord(s, F1);
  assert.equal(r.state, "作業中");
  assert.equal(r.issue!.number, parent.issue!.number);
  const added = comments(s).slice(before);
  assert.equal(added.length, 2);
  assert.match(bodyOf(added[0]!)["body"]!, /^ 承認します\n/);
  assert.match(bodyOf(added[1]!)["body"]!, new RegExp(`^@claude 課題 #${parent.issue!.number} に付いた続きの依頼のコメント `));
});

test("G4-6: 許可リストに無い人が続きを頼むと、何もせず、受付のログに理由を残す", async () => {
  const s = setup();
  await finished(s);
  const before = { g: s.deps.github.calls.length, sl: s.deps.slack.calls.length, l: s.logger.lines.length };
  const h = await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> 続き`, TS, "U0STRANGER")));
  assert.equal(h.response.status, 200);
  assert.equal(h.after, undefined);
  assert.equal(s.deps.github.calls.length, before.g);
  assert.equal(s.deps.slack.calls.length, before.sl);
  assert.ok(s.logger.lines.slice(before.l).some((l) => l.includes("許可リストに無い") && l.includes(`ts=${F1}`)));
});

test("G4-7: 課題のスレッドでメンションせずに書いた発言には何もしない", async () => {
  const s = setup();
  await finished(s);
  const before = { g: s.deps.github.calls.length, sl: s.deps.slack.calls.length };
  const payload = { type: "event_callback", authorizations: [{ user_id: BOT }], event: { type: "message", channel: CHANNEL, user: USER, text: "続きをして", ts: F1, thread_ts: TS } };
  const h = await deliver(s, await slackRequest(payload));
  assert.equal(h.response.status, 200);
  assert.equal(h.after, undefined);
  assert.equal(s.deps.github.calls.length, before.g);
  assert.equal(s.deps.slack.calls.length, before.sl);
  assert.equal((await s.deps.storage.list({ prefix: "msg:" })).size, 1, "記録も残さない");
});

/** 続きの依頼の作業を頼むコメント（本文に「続きの依頼のコメント」を含む @claude のコメント）だけを fail で答える。 */
function failWorkCommentOfFollowUp(s: Setup, status = 500): void {
  const base = s.deps.github.respond;
  s.deps.github.respond = (call: GitHubCall) => {
    const body = (call.body as Record<string, unknown> | undefined)?.["body"];
    if (call.method === "POST" && typeof body === "string" && body.startsWith("@claude ") && body.includes("続きの依頼のコメント")) {
      return { status, body: { message: "Server Error" } };
    }
    return base(call);
  };
}

test("G4-8: 続きの依頼 2 のコメントを付けた後に作業を頼むコメントを付けられなければ、`失敗した` にして失敗と次にすることを返し、その後の続きの依頼は断られない", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  const base = s.deps.github.respond;
  failWorkCommentOfFollowUp(s);
  const before = { c: comments(s).length, p: posts(s).length };
  await deliver(s, await slackRequest(followUp(F2)));
  const r = await requestRecord(s, F2);
  assert.equal(r.state, "失敗した");
  assert.equal(r.createFailed, false);
  const texts = textsOf(s, before.p);
  assert.equal(texts.length, 2, "続きの依頼を書きました と 失敗の文");
  assert.equal(texts[1], failedReply(parent.issue));
  assert.match(texts[1]!, /spin-slackbot check --cloud/, "次にすること");
  assert.equal(posts(s).at(-1)!["thread_ts"], TS);
  // 課題にも失敗の文（リンク無し）を書く（G1 の「エラー」と同じ）。
  assert.equal(issueComments(s, n).at(-1)!.body, failedText(parent.issue));
  // その後の続きの依頼は断られない。
  s.deps.github.respond = base;
  const c3 = comments(s).length;
  await deliver(s, await slackRequest(followUp(F3, `<@${BOT}> もう一度`)));
  assert.equal((await requestRecord(s, F3)).state, "作業中");
  assert.equal(followUpComments(s, c3).length, 1);
  assert.equal(workTriggers(s, c3).length, 1);
  assert.ok(!textsOf(s).slice(-1)[0]!.startsWith(REPLIES.refused));
});

/** 続きの依頼のコメント（本文に「Slack の発言: 」の行がある）を付けるときだけ、status で断る。 */
function failFollowUpComment(s: Setup, status = 500, onlyLongerThan = -1): () => void {
  const base = s.deps.github.respond;
  s.deps.github.respond = (call: GitHubCall) => {
    const body = (call.body as Record<string, unknown> | undefined)?.["body"];
    if (call.method === "POST" && typeof body === "string" && body.includes("\nSlack の発言: ") && body.length > onlyLongerThan) {
      return { status, body: { message: status === 422 ? "Validation Failed" : "Server Error" } };
    }
    return base(call);
  };
  return () => {
    s.deps.github.respond = base;
  };
}

test("G4-11: 1 回目は続きの依頼のコメントを付けられず `失敗した` になった発言がもう一度届くと、課題 #N に続きの依頼のコメントが 1 件付き、受け付けたことが返る", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  const restore = failFollowUpComment(s);
  const c0 = issueComments(s, n).length;
  await deliver(s, await slackRequest(followUp(F1)));
  const failed = await requestRecord(s, F1);
  assert.equal(failed.state, "失敗した");
  assert.equal(failed.createFailed, true);
  assert.equal(issueComments(s, n).length, c0, "1 回目は何も付かない");
  restore();
  const p0 = posts(s).length;
  await deliver(s, await slackRequest(followUp(F1)));
  const fu = issueComments(s, n).filter((c) => c.body.includes("\nSlack の発言: "));
  assert.equal(fu.length, 1);
  const r = await requestRecord(s, F1);
  assert.equal(r.state, "作業中");
  assert.deepEqual(textsOf(s, p0), [`課題 #${n} に続きの依頼を書きました <${fu[0]!.html_url}>\n\n追記した依頼\n> 続きをして`]);
});

test("G4-12: 同じ発言が 2 回届いても、続きの依頼のコメントは 1 件だけ付き、「続きの依頼を書きました」も 1 回だけ返る", async () => {
  // 続けて届く形
  {
    const s = setup();
    await finished(s);
    const before = { c: comments(s).length, p: posts(s).length, l: s.logger.lines.length };
    await deliver(s, await slackRequest(followUp(F1)));
    await deliver(s, await slackRequest(followUp(F1)));
    assert.equal(followUpComments(s, before.c).length, 1);
    assert.equal(textsOf(s, before.p).filter((t) => t.includes("続きの依頼を書きました")).length, 1);
    assert.equal(s.logger.lines.slice(before.l).filter((l) => l.includes("同じ発言") && l.includes(`ts=${F1}`)).length, 1);
  }
  // 1 回目の応答の後の処理が終わる前に 2 回目が届く形
  {
    const s = setup();
    await finished(s);
    const before = { c: comments(s).length, p: posts(s).length };
    const [h1, h2] = await Promise.all([s.receptionist.handle(await slackRequest(followUp(F1))), s.receptionist.handle(await slackRequest(followUp(F1)))]);
    await Promise.all([h1.after?.(), h2.after?.()]);
    assert.equal(followUpComments(s, before.c).length, 1);
    assert.equal(textsOf(s, before.p).filter((t) => t.includes("続きの依頼を書きました")).length, 1);
    assert.equal(workTriggers(s, before.c).length, 1);
  }
});

test("G4-13: 続きの依頼 2 が届き、その 1 秒後、依頼 2 のコメントが付く前に続きの依頼 3 が届くと、依頼 3 は課題にコメントされずに断られ、依頼 2 が `作業中` になる", async () => {
  const s = setup();
  await finished(s);
  const before = { c: comments(s).length, p: posts(s).length };
  const h2 = await s.receptionist.handle(await slackRequest(followUp(F2, `<@${BOT}> 依頼 2`)));
  assert.equal((await requestRecord(s, F2)).state, "受け付けた");
  assert.equal(comments(s).length, before.c, "依頼 2 のコメントはまだ付いていない");
  s.deps.clock.advance(1000);
  const h3 = await s.receptionist.handle(await slackRequest(followUp(F3, `<@${BOT}> 依頼 3`)));
  await h3.after?.();
  await h2.after?.();
  assert.equal((await requestRecord(s, F3)).state, "断った");
  assert.equal((await requestRecord(s, F2)).state, "作業中");
  const fu = followUpComments(s, before.c);
  assert.equal(fu.length, 1);
  assert.match(bodyOf(fu[0]!)["body"]!, /依頼 2/);
  assert.ok(!comments(s).slice(before.c).some((c) => (bodyOf(c)["body"] ?? "").includes("依頼 3")), "依頼 3 は課題に書かない");
  assert.equal(textsOf(s, before.p).filter((t) => t === REPLIES.refused).length, 1);
});

test("G4-14: 続きの依頼 2 のコメントを付けた後に Slack への返信が失敗しても、送り直さず作業を頼み、結果の返信に課題 #N へのリンクを添える", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  s.deps.slack.respond = (call: SlackCall) => {
    if (call.method === "chat.postMessage" && String(call.args["text"] ?? "").includes("続きの依頼を書きました")) throw new Error("通信が切れた");
    return slackBehavior(call);
  };
  const p0 = s.deps.slack.calls.length;
  await deliver(s, await slackRequest(followUp(F2)));
  const r = await requestRecord(s, F2);
  assert.equal(r.state, "作業中", "作業は頼まれる");
  assert.ok(r.workCommentId !== undefined);
  assert.equal(r.createdNoticeDelivered, false);
  assert.equal(s.deps.slack.calls.slice(p0).filter((c) => String(c.args["text"] ?? "").includes("続きの依頼を書きました")).length, 1, "送り直さない");
  assert.ok(s.logger.lines.some((l) => l.includes("スレッドに返せなかった") && l.includes(`thread=${TS}`)));
  // 依頼 2 の作業が成功で終わって結果を返す。
  addResult(s, r);
  const p1 = posts(s).length;
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s, F2)).state, "結果を返した");
  const result = posts(s).slice(p1);
  assert.equal(result.length, 1);
  assert.equal(result[0]!["thread_ts"], TS);
  const md = String(result[0]!["markdown_text"]);
  const resultUrl = issueComments(s, n).at(-1)!.html_url;
  assert.ok(md.startsWith(resultHeadlineFor(resultUrl, r)), md);
  assert.ok(md.split("\n")[0]!.endsWith(` · [課題 #${n}](${parent.issue!.url})`), "課題へのリンクを添える");
  assert.equal(textsOf(s, p1).filter((t) => t.includes("続きの依頼を書きました")).length, 0, "「続きの依頼を書きました」は送り直さない");
});

test("G4-16: 依頼 1 の workflow が失敗で終わったと知らされた後に続きの依頼 2 を頼むと、依頼 1 は `失敗した` になり、依頼 2 は断られずに作業を頼むコメントが付く", async () => {
  const s = setup();
  const parent = await working(s);
  await runCompleted(s, parent, "failure");
  assert.equal((await requestRecord(s)).state, "失敗した");
  const before = { c: comments(s).length, p: posts(s).length };
  await deliver(s, await slackRequest(followUp(F2)));
  assert.equal((await requestRecord(s, F2)).state, "作業中");
  assert.equal(followUpComments(s, before.c).length, 1);
  assert.equal(workTriggers(s, before.c).length, 1);
  assert.ok(!textsOf(s, before.p).includes(REPLIES.refused));
});

test("G4-17: メンションだけで本文が空の続きを頼むと、コメントを付けず「依頼の内容を書いて、もう一度メンションしてください」が返る", async () => {
  const s = setup();
  await finished(s);
  const before = { c: comments(s).length, p: posts(s).length };
  await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> 　 `)));
  assert.equal(comments(s).length, before.c);
  assert.deepEqual(
    posts(s).slice(before.p).map((p) => [p["thread_ts"], p["text"]]),
    [[TS, "依頼の内容を書いて、もう一度メンションしてください"]],
  );
  // 送り直しには何も書かない（Q-S-065）。
  await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> 　 `)));
  assert.equal(posts(s).length, before.p + 1);
});

test("G4-18: 依頼文が GitHub の課題のコメントの上限を超える続きを頼むと、課題にコメントが付かず、スレッドに失敗と次にすることが返り、`失敗した` になって作業を頼まない", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  // GitHub は課題のコメントの本文が 65536 文字を超えると断る（受付は長さを比べない）。
  failFollowUpComment(s, 422, 65536);
  const c0 = issueComments(s, n).length;
  const before = { c: comments(s).length, p: posts(s).length };
  await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> ${"あ".repeat(70_000)}`)));
  assert.equal(comments(s).length, before.c + 1, "続きの依頼のコメントを 1 回試しただけ");
  assert.equal(issueComments(s, n).length, c0, "課題にコメントが付かない（失敗の文も書かない）");
  const r = await requestRecord(s, F1);
  assert.equal(r.state, "失敗した");
  assert.equal(r.workCommentId, undefined, "作業を頼まない");
  assert.equal(workTriggers(s, before.c).length, 0);
  const texts = posts(s).slice(before.p);
  assert.equal(texts.length, 1);
  assert.equal(texts[0]!["thread_ts"], TS);
  assert.equal(texts[0]!["text"], failedReply(parent.issue));
  assert.match(String(texts[0]!["text"]), /spin-slackbot check --cloud/);
  assert.ok(String(texts[0]!["text"]).includes(parent.issue!.url), "課題へのリンクを添える");
});

test("G4-19: 続きの依頼の作業を頼むコメントは、対応する範囲をその続きの依頼のコメントに限り、後に付いた別の依頼のコメントには対応しないと書く", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  const before = comments(s).length;
  await deliver(s, await slackRequest(followUp(F1)));
  const r = await requestRecord(s, F1);
  const work = workTriggers(s, before);
  assert.equal(work.length, 1);
  const body = bodyOf(work[0]!)["body"]!;
  assert.ok(body.includes(`課題 #${n} に付いた続きの依頼のコメント ${r.followUpCommentUrl} を対応して`), body);
  assert.ok(body.includes("対応する範囲は、この続きの依頼のコメントだけです。この後に課題に付いた別の依頼のコメントには対応しないでください。"), body);
  assert.ok(!body.includes("本文の依頼だけです"), "課題の本文の範囲の文ではない");
  assert.ok(body.includes(r.marker), "その依頼の印");
  assert.notEqual(r.marker, parent.marker);
  assert.ok(!body.includes("続きをして"), "依頼文を含めない");
});

test("G4-20: 「@Claude にも見せて」と続きを頼むと、続きの依頼のコメントの `@Claude` は作業を起動しない形で書かれ、作業は作業を頼むコメントの 1 回だけ起動する", async () => {
  const s = setup();
  await finished(s);
  const before = comments(s).length;
  await deliver(s, await slackRequest(followUp(F1, `<@${BOT}> @Claude にも見せて`)));
  const fu = followUpComments(s, before);
  assert.equal(fu.length, 1);
  const body = bodyOf(fu[0]!)["body"]!;
  assert.ok(body.includes("@ Claude にも見せて"), body);
  assert.ok(!/@claude/i.test(body), "作業を起動する綴りを残さない");
  assert.equal(workTriggers(s, before).length, 1, "作業を起動するのは作業を頼むコメントの 1 回だけ");
  assert.equal(bodyOf(workTriggers(s, before)[0]!)["body"]!.match(/@claude/gi)!.length, 1);
});

test("G4-21: 作業中に断った続きの依頼 2 の発言を Slack が送り直しても（作業中と、作業が終わった後の両方）、「断った」は 2 回目を返さず、コメントも作業も付かず、受付のログに 1 行残る", async () => {
  const s = setup();
  const parent = await working(s);
  const before = { c: comments(s).length, p: posts(s).length };
  await deliver(s, await slackRequest(followUp(F2)));
  assert.equal((await requestRecord(s, F2)).state, "断った");
  // 作業中の送り直し
  let l0 = s.logger.lines.length;
  const h1 = await deliver(s, await slackRequest(followUp(F2)));
  assert.equal(h1.after, undefined);
  assert.equal(s.logger.lines.slice(l0).filter((l) => l.includes("同じ発言") && l.includes(`ts=${F2}`)).length, 1);
  // 作業が終わった後の送り直し
  addResult(s, parent);
  await runCompleted(s, parent, "success");
  assert.equal((await requestRecord(s)).state, "結果を返した");
  l0 = s.logger.lines.length;
  const h2 = await deliver(s, await slackRequest(followUp(F2)));
  assert.equal(h2.after, undefined);
  assert.equal(s.logger.lines.slice(l0).filter((l) => l.includes("同じ発言") && l.includes(`ts=${F2}`)).length, 1);
  assert.equal(textsOf(s, before.p).filter((t) => t === REPLIES.refused).length, 1, "「断った」は 1 回");
  assert.equal(followUpComments(s, before.c).length, 0);
  assert.equal(workTriggers(s, before.c).length, 0);
  assert.equal((await requestRecord(s, F2)).state, "断った");
});

test("G4-22: 課題 #N の作業中に Slack への返信が失敗するとき続きを頼むと、課題にコメントが付かず、「断った」は送り直さず、受付のログに残る", async () => {
  const s = setup();
  await working(s);
  s.deps.slack.respond = (call: SlackCall) => {
    if (call.method === "chat.postMessage") return { status: 200, body: { ok: false, error: "internal_error" } };
    return slackBehavior(call);
  };
  const before = { c: comments(s).length, sl: s.deps.slack.calls.length, l: s.logger.lines.length };
  await deliver(s, await slackRequest(followUp(F1)));
  assert.equal(comments(s).length, before.c);
  const tries = s.deps.slack.calls.slice(before.sl).filter((c) => c.method === "chat.postMessage");
  assert.equal(tries.length, 1, "送り直さない");
  assert.equal(tries[0]!.args["text"], REPLIES.refused);
  assert.ok(s.logger.lines.slice(before.l).some((l) => l.includes("スレッドに返せなかった") && l.includes(`thread=${TS}`)));
  assert.equal((await requestRecord(s, F1)).state, "断った");
});

test("G4-23: 1 回目は続きの依頼のコメントを付けた後に作業を頼むコメントを付けられず `失敗した` になった発言がもう一度届くと、コメントは 1 件のまま、作業も頼まず、スレッドに何も返さず、受付のログに 1 行残る", async () => {
  const s = setup();
  await finished(s);
  failWorkCommentOfFollowUp(s);
  const before = comments(s).length;
  await deliver(s, await slackRequest(followUp(F1)));
  const failed = await requestRecord(s, F1);
  assert.equal(failed.state, "失敗した");
  assert.equal(failed.createFailed, false);
  assert.equal(followUpComments(s, before).length, 1);
  const again = { c: comments(s).length, sl: s.deps.slack.calls.length, l: s.logger.lines.length };
  const h = await deliver(s, await slackRequest(followUp(F1)));
  assert.equal(h.after, undefined);
  assert.equal(comments(s).length, again.c, "続きの依頼のコメントも作業を頼むコメントも付かない");
  assert.equal(s.deps.slack.calls.length, again.sl, "スレッドに何も返さない");
  assert.equal(s.logger.lines.slice(again.l).filter((l) => l.includes("同じ発言") && l.includes(`ts=${F1}`)).length, 1);
  assert.equal(s.logger.lines.length, again.l + 1, "ログは 1 行");
  assert.equal((await requestRecord(s, F1)).state, "失敗した");
});

test("G4-24: チャンネルの作業のリポジトリを書き換えて deploy し直した後に、前のリポジトリの課題のスレッドで続きを頼むと、どちらの課題にもコメントせず、作業も頼まず、「スレッドの外で依頼してください」が返る", async () => {
  const s = setup();
  await finished(s);
  // deploy し直した受付: 同じ保存（Durable Object）を、書き換えた設定で読む。
  const logger = new MemoryLogger();
  const redeployed = new Receptionist(s.deps, readSettings({ SLACKBOT_SETTINGS: JSON.stringify({ allowed_users: [USER], channels: [{ id: CHANNEL, repo: "owner/other" }] }) }), redactingLogger(logger, []));
  const before = { g: s.deps.github.calls.length, p: posts(s).length };
  const h = await redeployed.handle(await slackRequest(followUp(F1)));
  await h.after?.();
  assert.equal(s.deps.github.calls.length, before.g, "A・B のどちらの課題にもコメントしない");
  assert.deepEqual(
    posts(s).slice(before.p).map((p) => [p["thread_ts"], p["text"]]),
    [[TS, "スレッドの外で依頼してください"]],
  );
  assert.ok(logger.lines.some((l) => l.includes("課題の無いスレッド") && l.includes(REPO) && l.includes("owner/other")));
  // 陽性対照: 大文字小文字だけが違う設定は同じリポジトリとして続きの依頼を受け付ける。
  const same = new Receptionist(s.deps, readSettings({ SLACKBOT_SETTINGS: JSON.stringify({ allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO.toUpperCase() }] }) }), redactingLogger(new MemoryLogger(), []));
  const h2 = await same.handle(await slackRequest(followUp(F2)));
  await h2.after?.();
  assert.equal(followUpComments(s).length, 1);
});

test("G4-25: 課題 #N のスレッドで続きを頼み、続きの依頼のコメントの付け加えに GitHub が応えないまま 3601 秒後の見回りで `失敗した` になった後に付け加えが戻ると、`失敗した` のままで、スレッドには何も足さず、課題 #N に失敗の文が付き、作業を頼むコメントは付かない", async () => {
  const s = setup();
  const parent = await finished(s);
  const n = parent.issue!.number;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const original = s.deps.github.respond;
  s.deps.github.respond = async (call: GitHubCall) => {
    const body = String((call.body as Record<string, unknown> | undefined)?.["body"] ?? "");
    if (call.method === "POST" && call.path.endsWith(`/issues/${n}/comments`) && /\nSlack の発言: /.test(body)) await gate;
    return original(call);
  };
  const c0 = comments(s).length;
  const ic0 = issueComments(s, n).length;
  const p0 = posts(s).length;
  const h = await s.receptionist.handle(await slackRequest(followUp(F1)));
  const after = h.after!();
  for (let i = 0; i < 20 && followUpComments(s, c0).length === 0; i++) await new Promise((r) => setImmediate(r));
  assert.equal(followUpComments(s, c0).length, 1, "続きの依頼のコメントの付け加えを送った（GitHub はまだ応えない）");
  assert.equal(issueComments(s, n).length, ic0, "まだ付いていない");
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s, F1)).state, "失敗した");
  assert.deepEqual(textsOf(s, p0), [failedReply(parent.issue)], "見回りがスレッドに失敗の文を返した");
  release(); // 続きの依頼のコメントの付け加えが戻る
  await after;
  const r = await requestRecord(s, F1);
  assert.equal(r.state, "失敗した", "`失敗した` のまま");
  assert.equal(r.followUpCommentUrl, issueComments(s, n)[ic0]?.html_url, "付いたコメントを記録に残す（G4 の「エラー」の決まり）");
  assert.deepEqual(textsOf(s, p0), [failedReply(parent.issue)], "スレッドには何も足さない");
  const added = issueComments(s, n).slice(ic0);
  assert.equal(added.length, 2, "課題 #N に付くのは続きの依頼のコメントと失敗の文の 2 件だけ");
  assert.match(added[0]!.body, /\nSlack の発言: /, "続きの依頼のコメント");
  assert.equal(added[1]!.body, failedText(parent.issue), "課題 #N に失敗の文が付く");
  assert.equal(workTriggers(s, c0).length, 0, "作業を頼むコメントは付かない");
  assert.equal(r.workCommentId, undefined);
});

test("見回りの続きの依頼（#106。仕様のテストケースに無い）: 見回りが止まった続きの依頼を失敗にするとき、続きの依頼のコメントを付けていなければ課題に書かず受け付け直しの印を付け、付けていれば課題にも書く", async () => {
  // コメントを付ける前（`受け付けた`）で止まった続きの依頼。
  {
    const s = setup();
    const parent = await finished(s);
    const n = parent.issue!.number;
    await s.receptionist.handle(await slackRequest(followUp(F1))); // 応答の後の処理を走らせない（止まった）
    const c0 = issueComments(s, n).length;
    const p0 = posts(s).length;
    s.deps.clock.advance((STUCK_LIMIT_SECONDS + 1) * 1000);
    await s.receptionist.patrol(scheduledTick(s.deps.clock));
    const r = await requestRecord(s, F1);
    assert.equal(r.state, "失敗した");
    assert.equal(r.createFailed, true, "同じ発言が届いたら受け付け直す");
    assert.equal(issueComments(s, n).length, c0, "課題には書かない");
    assert.deepEqual(textsOf(s, p0), [failedReply(parent.issue)]);
  }
  // 続きの依頼のコメントを付けた後（`課題に書いた`）で止まった続きの依頼。
  {
    const s = setup();
    const parent = await finished(s);
    const n = parent.issue!.number;
    s.deps.slack.respond = (call: SlackCall) => {
      if (call.method === "chat.postMessage" && String(call.args["text"] ?? "").includes("続きの依頼を書きました")) return new Promise(() => undefined);
      return slackBehavior(call);
    };
    const h = await s.receptionist.handle(await slackRequest(followUp(F1)));
    void h.after?.(); // 返信が返らないまま止まる
    for (let i = 0; i < 20 && (await requestRecord(s, F1)).state !== "課題に書いた"; i++) await new Promise((r) => setImmediate(r));
    assert.equal((await requestRecord(s, F1)).state, "課題に書いた");
    const c0 = issueComments(s, n).length;
    s.deps.clock.advance((STUCK_LIMIT_SECONDS + 1) * 1000);
    await s.receptionist.patrol(scheduledTick(s.deps.clock));
    const r = await requestRecord(s, F1);
    assert.equal(r.state, "失敗した");
    assert.equal(r.createFailed, false, "受け付け直さない");
    assert.equal(issueComments(s, n).slice(c0).map((c) => c.body).join("|"), failedText(parent.issue), "課題にも失敗の文を書く");
  }
});

test("G4-26: 設定に auth: api_key があれば、続きの依頼のコメントに、続きを頼んだ人の表示名とメンバー ID を書く", async () => {
  const s = setup({ settings: JSON.stringify({ auth: "api_key", allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO }] }) });
  const base = s.deps.slack.respond;
  s.deps.slack.respond = (call) => (call.method === "users.info" ? { status: 200, body: { ok: true, user: { profile: { display_name: "表示名" } } } } : base(call));
  await finished(s);
  const before = comments(s).length;
  await deliver(s, await slackRequest(followUp(F1)));
  assert.equal(bodyOf(comments(s)[before]!)["body"], followUpBody(" 続きをして", permalinkOf(F1), `\`表示名\`（${USER}）`));
});

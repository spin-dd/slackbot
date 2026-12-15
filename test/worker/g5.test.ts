// G5 打ち切り（クラウドの形）。docs/v1/spec/cloud.md の「G5 打ち切り」のテストケース G5-1〜G5-9。
// workflow の時間の上限（timeout-minutes）で止まった作業も、利用者が GitHub の画面で取り消した作業も、GitHub は workflow_run の
// conclusion を `cancelled` か `timed_out` にして知らせる（受付が見るのはこの知らせだけ。G5 の「境界値」）ので、テストはその知らせで再現する。
import assert from "node:assert/strict";
import { test } from "node:test";
import { AFTER_BUDGET_MS, type RequestRecord } from "../../worker/src/reception.js";
import { cutReply, cutText, followUpBody, REPLIES } from "../../worker/src/text.js";
import { WORK_ACCOUNT_LOGIN, WORK_RUN_NAME, WORK_WORKFLOW_PATH } from "../../worker/src/workflow.js";
import * as pc from "../../src/journal.js";
import { scheduledTick } from "./fakes.js";
import { BOT, bodyOf, comments, deliver, githubRequest, mentionPayload, posts, REPO, requestRecord, setup, slackBehavior, slackRequest, type Setup } from "./g1-helpers.js";

const TS = "1700000000.000100";

/** 依頼を受け付けて作業を頼むところまで進め、依頼の記録を返す。 */
async function working(s: Setup, ts = TS): Promise<RequestRecord> {
  await deliver(s, await slackRequest(mentionPayload({ ts })));
  const r = await requestRecord(s, ts);
  assert.equal(r.state, "作業中");
  assert.ok(r.issue !== undefined && r.workCommentId !== undefined);
  return r;
}

/** 雛形の run-name を評価した値（GitHub が display_title に入れる値）。 */
function displayTitle(issue: number, commentId: number): string {
  return WORK_RUN_NAME.replace("${{ github.event.issue.number }}", String(issue)).replace("${{ github.event.comment.id }}", String(commentId));
}

function runPayload(title: string, conclusion: string, repo = REPO): Record<string, unknown> {
  return {
    action: "completed",
    workflow_run: { id: 9001, name: "slackbot", path: WORK_WORKFLOW_PATH, event: "issue_comment", status: "completed", conclusion, display_title: title },
    repository: { full_name: repo },
  };
}

function notice(r: RequestRecord, conclusion: string): Promise<Request> {
  return githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, r.workCommentId!), conclusion));
}

async function runCompleted(s: Setup, r: RequestRecord, conclusion: string) {
  return deliver(s, await notice(r, conclusion));
}

function resultBody(r: RequestRecord): string {
  return `対応しました。\n${r.marker}\n[slackbot-summary]\nREADME を直した\n`;
}

/** スレッドへの「打ち切った」の返信（リンクつき）と、課題への同じ文（リンク無し）。 */
function cutPosts(s: Setup, from = 0) {
  return posts(s)
    .slice(from)
    .filter((p) => /^打ち切りました/.test(String(p["text"])));
}

function cutComments(s: Setup, from = 0) {
  return comments(s)
    .slice(from)
    .filter((c) => /^打ち切りました/.test(bodyOf(c)["body"] ?? ""));
}

/** 「打ち切った」がスレッドに 1 回（リンクつき）・課題に 1 回（リンク無し）書かれ、依頼が `打ち切った` になったか。 */
async function assertCutWritten(s: Setup, r: RequestRecord, before: { p: number; c: number }): Promise<void> {
  const issue = r.issue!;
  const newPosts = posts(s).slice(before.p);
  assert.equal(newPosts.length, 1, "スレッドに 1 回");
  assert.equal(newPosts[0]!["thread_ts"], r.threadTs);
  assert.equal(newPosts[0]!["text"], `打ち切りました。課題 #${issue.number} を確かめてください <${issue.url}>`);
  const newComments = comments(s).slice(before.c);
  assert.equal(newComments.length, 1, "課題に 1 回");
  assert.match(newComments[0]!.path, new RegExp(`/issues/${issue.number}/comments$`));
  assert.equal(bodyOf(newComments[0]!)["body"], `打ち切りました。課題 #${issue.number} を確かめてください`, "課題にはリンクを除いた同じ文");
  assert.equal((await requestRecord(s)).state, "打ち切った");
}

test("G5-1: workflow の時間の上限で GitHub が止めた知らせで、スレッドと課題に「打ち切りました。課題 #N を確かめてください」とリンクが書かれ、依頼が `打ち切った` になる", async () => {
  const s = setup();
  const r = await working(s);
  const before = { p: posts(s).length, c: comments(s).length, gets: s.deps.github.calls.filter((c) => c.method === "GET").length };
  // timeout-minutes を超えた実行は、GitHub が止めて conclusion を cancelled にして知らせる。
  const h = await runCompleted(s, r, "cancelled");
  assert.equal(h.response.status, 200);
  await assertCutWritten(s, r, before);
  assert.equal(s.deps.github.calls.filter((c) => c.method === "GET").length, before.gets, "課題のコメントは読まない");
  assert.ok(s.logger.lines.some((l) => l.includes("打ち切った") && l.includes("conclusion=cancelled")), "打ち切った理由をログに残す");
  // 止まった知らせの後に付いた、その依頼の印の付いたコメントは返さない（G5 の「呼ぶ側の分岐」の入力の順が崩れる）。
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  const after = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "success");
  // 見回りも、打ち切った依頼を失敗にしない。
  s.deps.clock.advance(7200_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal(posts(s).length, after.p);
  assert.equal(comments(s).length, after.c);
  assert.equal((await requestRecord(s)).state, "打ち切った");
});

test("G5-2: 上限で止まった知らせで打ち切った課題には、動いている依頼が残らない（続きの依頼を断る理由が無い）", async () => {
  const s = setup();
  const r = await working(s);
  // 陽性対照: 打ち切る前は、その課題に動いている依頼がある（続きの依頼は断られる側）。
  assert.equal((await s.receptionist.activeRequestFor(REPO, r.issue!.number))?.ts, TS);
  await runCompleted(s, r, "cancelled");
  assert.equal((await requestRecord(s)).state, "打ち切った");
  assert.equal(await s.receptionist.activeRequestFor(REPO, r.issue!.number), undefined, "続きの依頼を断る理由が残らない（G4 はこれで断るかを決める）");
});

test("G5-2: 上限で止まった（`cancelled`・`timed_out`）課題のスレッドで続きを頼むと、断られずに続きの依頼のコメントと作業を頼むコメントが付き、スレッドに受け付けたことが返る", async () => {
  for (const conclusion of ["cancelled", "timed_out"]) {
    const s = setup();
    const r = await working(s);
    const n = r.issue!.number;
    const F1 = "1700000000.000200";
    const F2 = "1700000000.000300";
    // 陽性対照: 止まった知らせが届く前の続きの依頼は、同じ課題に動いている依頼があるので断られる（コメントも作業も付かない）。
    const beforeRefused = { c: comments(s).length, p: posts(s).length };
    await deliver(s, await slackRequest(mentionPayload({ ts: F1, thread_ts: TS, text: `<@${BOT}> 続きをして` })));
    assert.equal((await requestRecord(s, F1)).state, "断った", conclusion);
    assert.equal(comments(s).length, beforeRefused.c, `${conclusion}: 断った依頼にはコメントを付けない`);
    assert.ok(posts(s).slice(beforeRefused.p).some((p) => p["text"] === REPLIES.refused), `${conclusion}: 止まる前は断られる`);

    await runCompleted(s, r, conclusion);
    assert.equal((await requestRecord(s)).state, "打ち切った", conclusion);

    const before = { c: comments(s).length, p: posts(s).length };
    const h = await deliver(s, await slackRequest(mentionPayload({ ts: F2, thread_ts: TS, text: `<@${BOT}> 続きをして` })));
    assert.equal(h.response.status, 200, conclusion);
    const added = comments(s).slice(before.c);
    assert.equal(added.length, 2, `${conclusion}: 続きの依頼のコメントと作業を頼むコメント`);
    for (const c of added) assert.equal(c.path, `/repos/${REPO}/issues/${n}/comments`, conclusion);
    const permalink = `https://example.slack.com/archives/${String(r.channel)}/p${F2.replace(".", "")}`;
    assert.equal(bodyOf(added[0]!)["body"], followUpBody(" 続きをして", permalink), conclusion);
    assert.match(bodyOf(added[1]!)["body"]!, /^@claude /, `${conclusion}: 作業を頼むコメント`);
    const next = await requestRecord(s, F2);
    assert.equal(next.state, "作業中", conclusion);
    assert.equal(next.threadTs, TS, conclusion);
    assert.deepEqual(next.issue, r.issue, conclusion);
    assert.equal(next.workCommentId, s.github.comments.get(n)!.at(-1)!.id, conclusion);
    const texts = posts(s)
      .slice(before.p)
      .map((p) => String(p["text"] ?? p["markdown_text"]));
    assert.ok(!texts.includes(REPLIES.refused), `${conclusion}: 断られない`);
    assert.equal(texts.length, 1, conclusion);
    assert.match(texts[0]!, new RegExp(`^課題 #${n} に続きの依頼を書きました <https://`), conclusion);
    assert.equal(s.deps.github.calls.filter((c) => c.method === "POST" && /\/issues$/.test(c.path)).length, 1, `${conclusion}: 課題は立て直さない`);
  }
});

test("G5-3: 結果を返した依頼に止まった知らせが届いても何もしない", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "結果を返した");
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  for (const conclusion of ["cancelled", "timed_out"]) {
    const h = await runCompleted(s, r, conclusion);
    assert.equal(h.response.status, 200);
  }
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls);
});

test("G5-3: 待つ時間を過ぎて見回りが失敗にした依頼に止まった知らせが後から届いても何もしない", async () => {
  const s = setup();
  const r = await working(s);
  s.deps.clock.advance(3601_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "cancelled");
  assert.equal((await requestRecord(s)).state, "失敗した");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
});

test("G5-4: 同じ止まった知らせが 2 回届いても（続けて・同時・見回りと競っても）、打ち切りは 1 回だけ書かれる", async () => {
  // 続けて 2 回。
  {
    const s = setup();
    const r = await working(s);
    const before = { p: posts(s).length, c: comments(s).length };
    await runCompleted(s, r, "cancelled");
    await runCompleted(s, r, "cancelled");
    await assertCutWritten(s, r, before);
  }
  // 同時に 2 回。
  {
    const s = setup();
    const r = await working(s);
    const before = { p: posts(s).length, c: comments(s).length };
    const [a, b] = await Promise.all([s.receptionist.handle(await notice(r, "timed_out")), s.receptionist.handle(await notice(r, "timed_out"))]);
    await Promise.all([a.after!(), b.after!()]);
    await assertCutWritten(s, r, before);
  }
  // 待つ時間を過ぎた見回りと同時。どちらか一方だけが終わりの状態に進めて書く。
  {
    const s = setup();
    const r = await working(s);
    const before = { p: posts(s).length, c: comments(s).length };
    s.deps.clock.advance(3601_000);
    const [a, b] = await Promise.all([s.receptionist.handle(await notice(r, "cancelled")), s.receptionist.handle(await notice(r, "cancelled"))]);
    await Promise.all([a.after!(), b.after!(), s.receptionist.patrol(scheduledTick(s.deps.clock))]);
    const state = (await requestRecord(s)).state;
    assert.ok(state === "打ち切った" || state === "失敗した", state);
    assert.equal(posts(s).length - before.p, 1, "スレッドに 1 回");
    assert.equal(comments(s).length - before.c, 1, "課題に 1 回");
  }
});

test("G5-5: 利用者が GitHub の画面で作業を取り消した知らせで、G5-1 と同じ文が書かれ、依頼が `打ち切った` になる", async () => {
  const s = setup();
  const r = await working(s);
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "cancelled");
  await assertCutWritten(s, r, before);
});

test("G5-6: 作業が時間切れ（`timed_out`）で終わった知らせで、G5-1 と同じ文が書かれ、依頼が `打ち切った` になる", async () => {
  const s = setup();
  const r = await working(s);
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "timed_out");
  await assertCutWritten(s, r, before);
  assert.ok(s.logger.lines.some((l) => l.includes("打ち切った") && l.includes("conclusion=timed_out")), "打ち切った理由をログに残す");
});

test("G5-7: どの課題の依頼の作業かを引けない取り消しの知らせでは、どの依頼も `打ち切った` にせず、何も書かず、受付のログに残す", async () => {
  const s = setup();
  const r = await working(s);
  // 第三者が同じ課題に付けたコメントで作られた実行（作業を頼むコメントで起動した実行でない）。
  const other = s.github.addComment(r.issue!.number, `@claude ${r.marker}`, "third-party");
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  const unknown = [
    runPayload("CI", "cancelled"), // 雛形の run-name でない実行
    runPayload(displayTitle(999, r.workCommentId!), "cancelled"), // 受付の記録に無い課題
    runPayload(displayTitle(r.issue!.number, r.workCommentId!), "cancelled", "someone/else"), // 別のリポジトリ
    runPayload(displayTitle(r.issue!.number, other.id), "cancelled"), // 作業を頼むコメントで起動した実行でない
    runPayload(displayTitle(r.issue!.number, other.id), "timed_out"),
    { action: "completed", workflow_run: { conclusion: "cancelled" }, repository: { full_name: REPO } }, // display_title が無い
    // 題が雛形の形でも、コメントで起動していない実行。
    { ...runPayload(displayTitle(r.issue!.number, r.workCommentId!), "cancelled"), workflow_run: { id: 9002, path: WORK_WORKFLOW_PATH, event: "pull_request", conclusion: "cancelled", display_title: displayTitle(r.issue!.number, r.workCommentId!) } },
  ];
  for (const payload of unknown) {
    const h = await deliver(s, await githubRequest("workflow_run", payload));
    assert.equal(h.response.status, 200);
  }
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls);
  const logged = s.logger.lines.filter((l) => l.includes("引けない") || l.includes("作業を頼むコメントで起動した実行でない"));
  assert.equal(logged.length, unknown.length, logged.join("\n"));
  // 陽性対照: 同じ依頼の作業の取り消しの知らせなら打ち切る。
  await runCompleted(s, r, "cancelled");
  assert.equal((await requestRecord(s)).state, "打ち切った");
});

test("G5-8: Slack への返信が失敗しても、課題には「打ち切った」が書かれ、スレッドへの返信は送り直さず、受付のログに残り、依頼は `打ち切った` になる", async () => {
  for (const failing of ["refused", "throws"] as const) {
    const s = setup();
    const r = await working(s);
    const issue = r.issue!;
    s.deps.slack.respond = (call) => {
      if (call.method !== "chat.postMessage") return slackBehavior(call);
      if (failing === "throws") throw new Error("network down");
      return { status: 200, body: { ok: false, error: "channel_not_found" } };
    };
    const before = { p: posts(s).length, c: comments(s).length };
    await runCompleted(s, r, "cancelled");
    assert.equal((await requestRecord(s)).state, "打ち切った", failing);
    assert.equal(cutPosts(s, before.p).length, 1, `${failing}: スレッドへの返信は 1 回だけ（送り直さない）`);
    const cutOnIssue = cutComments(s, before.c);
    assert.equal(cutOnIssue.length, 1, failing);
    assert.equal(bodyOf(cutOnIssue[0]!)["body"], `打ち切りました。課題 #${issue.number} を確かめてください`);
    assert.ok(s.logger.lines.some((l) => l.includes("スレッドに返せなかった")), `${failing}: ログに残す`);
    // 見回り・同じ知らせの送り直しでも、返し直さない。
    s.deps.slack.respond = slackBehavior;
    await runCompleted(s, r, "cancelled");
    s.deps.clock.advance(7200_000);
    await s.receptionist.patrol(scheduledTick(s.deps.clock));
    assert.equal(cutPosts(s, before.p).length, 1, failing);
    assert.equal(cutComments(s, before.c).length, 1, failing);
  }
});

test("G5-8: Slack が応えなくても、応答の後の処理は予算（30 秒）を越えて続けず、課題には「打ち切った」を書く", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  s.deps.slack.respond = (call) => (call.method === "chat.postMessage" ? new Promise(() => {}) : slackBehavior(call));
  const before = { p: posts(s).length, c: comments(s).length };
  const t0 = s.deps.clock.now().getTime();
  await runCompleted(s, r, "cancelled");
  assert.ok(s.deps.clock.now().getTime() - t0 <= AFTER_BUDGET_MS, `${s.deps.clock.now().getTime() - t0} ミリ秒`);
  assert.equal(cutPosts(s, before.p).length, 1, "送り直さない");
  assert.equal(cutComments(s, before.c).length, 1, "課題には書く");
  assert.equal((await requestRecord(s)).state, "打ち切った");
});

test("G5-9: 課題 #N にコメントを付けられなくても、スレッドには「打ち切りました。課題 #N を確かめてください」とリンクが書かれ、課題に書けなかったことが受付のログに残り、依頼は `打ち切った` になる", async () => {
  for (const failing of ["refused", "throws"] as const) {
    const s = setup();
    const r = await working(s);
    const issue = r.issue!;
    s.deps.github.respond = (call) => {
      if (call.method !== "POST" || !/\/comments$/.test(call.path)) return s.github.respond(call);
      if (failing === "throws") throw new Error("network down");
      return { status: 403, body: { message: "Resource not accessible by personal access token" } };
    };
    const before = { p: posts(s).length, c: comments(s).length };
    await runCompleted(s, r, "timed_out");
    assert.equal((await requestRecord(s)).state, "打ち切った", failing);
    const thread = cutPosts(s, before.p);
    assert.equal(thread.length, 1, failing);
    assert.equal(thread[0]!["text"], `打ち切りました。課題 #${issue.number} を確かめてください <${issue.url}>`);
    assert.equal(comments(s).length - before.c, 1, `${failing}: 課題に書くのを 1 回試した（送り直さない）`);
    assert.ok(s.logger.lines.some((l) => l.includes("打ち切りを課題に付けられなかった") && l.includes(`issue=#${issue.number}`)), `${failing}: ログに残す`);
  }
});

test("G5-9: GitHub が課題へのコメントに応えなくても、スレッドには「打ち切った」を書き、応答の後の処理は予算（30 秒）を越えて続けない", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  s.deps.github.respond = (call) => (call.method === "POST" && /\/comments$/.test(call.path) ? new Promise(() => {}) : s.github.respond(call));
  const before = { p: posts(s).length, c: comments(s).length };
  const t0 = s.deps.clock.now().getTime();
  await runCompleted(s, r, "cancelled");
  assert.ok(s.deps.clock.now().getTime() - t0 <= AFTER_BUDGET_MS, `${s.deps.clock.now().getTime() - t0} ミリ秒`);
  assert.equal(cutPosts(s, before.p).length, 1, "スレッドには書く");
  assert.equal(comments(s).length - before.c, 1, "課題に書くのは 1 回だけ試す");
  assert.ok(s.logger.lines.some((l) => l.includes("打ち切り（課題）を書き終える前に")), "書けなかったことをログに残す");
  assert.equal((await requestRecord(s)).state, "打ち切った");
});

test("G5-1: 「打ち切った」の文は PC の形の「返す文」（src/journal.ts）と同じ（スレッドはリンクつき・課題はリンク無し。Q-S-027）", () => {
  for (const n of [1, 101, 999999]) {
    const url = `https://github.com/${REPO}/issues/${n}`;
    assert.equal(cutReply({ number: n, url }), pc.abortedReply(n, url));
    assert.equal(cutText(n), pc.abortedIssueText(n));
  }
});

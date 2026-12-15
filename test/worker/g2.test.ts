// G2 GitHub Actions に作業を頼む（クラウドの形）。docs/v1/spec/cloud.md の「G2 GitHub Actions に作業を頼む」のテストケース G2-1〜G2-10。
import assert from "node:assert/strict";
import { test } from "node:test";
import { type RequestRecord } from "../../worker/src/reception.js";
import { failedText } from "../../worker/src/text.js";
import { parseWorkRunName, WORK_ACCOUNT_LOGIN, WORK_RUN_NAME, WORK_WORKFLOW_PATH } from "../../worker/src/workflow.js";
import { scheduledTick } from "./fakes.js";
import { bodyOf, CHANNEL, comments, deliver, githubRequest, mentionPayload, posts, REPO, requestRecord, setup, slackRequest, type Setup } from "./g1-helpers.js";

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

function runPayload(title: string, conclusion: string, repo = REPO, action = "completed"): Record<string, unknown> {
  return {
    action,
    workflow_run: { id: 9001, name: "slackbot", path: WORK_WORKFLOW_PATH, event: "issue_comment", status: "completed", conclusion, display_title: title },
    repository: { full_name: repo },
  };
}

async function runCompleted(s: Setup, r: RequestRecord, conclusion: string) {
  return deliver(s, await githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, r.workCommentId!), conclusion)));
}

function resultBody(r: RequestRecord): string {
  return `対応しました。\n${r.marker}\n[slackbot-summary]\nREADME を直した\n`;
}

/** 失敗と次にすることがスレッドと課題に書かれたか（課題にはリンクを除いた同じ文）。 */
function assertFailureWritten(s: Setup, r: RequestRecord, postsBefore: number, commentsBefore: number): void {
  const newPosts = posts(s).slice(postsBefore);
  assert.equal(newPosts.length, 1, "スレッドに 1 回");
  assert.equal(newPosts[0]!["thread_ts"], r.threadTs);
  assert.match(String(newPosts[0]!["text"]), /作業を頼めませんでした/);
  assert.match(String(newPosts[0]!["text"]), /spin-slackbot check --cloud/);
  const newComments = comments(s).slice(commentsBefore);
  assert.equal(newComments.length, 1, "課題に 1 回");
  assert.equal(bodyOf(newComments[0]!)["body"], failedText(r.issue));
  assert.match(newComments[0]!.path, new RegExp(`/issues/${r.issue!.number}/comments$`));
}

test("G2-1: workflow が無く知らせが来ないまま、作業を頼むコメントから 3601 秒の見回りで失敗にして書き、その課題に動いている依頼は残らない", async () => {
  const s = setup();
  const r = await working(s);
  assert.equal(r.commentedAt, s.deps.clock.now().getTime());
  const before = { p: posts(s).length, c: comments(s).length };
  // 陽性対照: 失敗にする前は、その課題に動いている依頼がある（続きの依頼は断られる側）。
  assert.equal((await s.receptionist.activeRequestFor(REPO, r.issue!.number))?.ts, TS);
  assert.equal(await s.receptionist.activeRequestFor("someone/else", r.issue!.number), undefined, "別のリポジトリの同じ番号の課題は当たらない");
  s.deps.clock.advance(3601 * 1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
  assert.equal(await s.receptionist.activeRequestFor(REPO, r.issue!.number), undefined, "続きの依頼を断る理由が残らない");
  assert.equal(await s.receptionist.activeRequestFor(REPO.toUpperCase(), r.issue!.number), undefined);
});

test("G2-2: secrets が無く workflow が失敗で終わった知らせで、依頼を失敗にし、スレッドと課題に書く", async () => {
  const s = setup();
  const r = await working(s);
  const before = { p: posts(s).length, c: comments(s).length };
  const h = await runCompleted(s, r, "failure");
  assert.equal(h.response.status, 200);
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
  // 成功・取り消し・時間切れのほかの終わり方も失敗にする。
  for (const conclusion of ["startup_failure", "action_required", "skipped", "neutral", "stale"]) {
    const t = setup();
    const q = await working(t);
    await runCompleted(t, q, conclusion);
    assert.equal((await requestRecord(t)).state, "失敗した", conclusion);
  }
});

test("G2-2: 結果のコメントが付いた後に workflow が失敗で終わっても、結果を返さず失敗にする", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "failure");
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
  assert.equal(s.deps.github.calls.filter((c) => c.method === "GET").length, 0, "課題のコメントを読まない");
});

test("G2-3: 作業が成功で終わったが、その依頼の印の付いたコメントが無ければ、失敗と次にすることを書く", async () => {
  const s = setup();
  const r = await working(s);
  // 印の無い作業のコメントと、別の依頼の印の付いた作業のコメントだけがある。
  s.github.addComment(r.issue!.number, "途中経過です", WORK_ACCOUNT_LOGIN);
  s.github.addComment(r.issue!.number, "[slackbot-request: C999-1.1]\n[slackbot-summary]\nほか", WORK_ACCOUNT_LOGIN);
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
});

test("G2-3: 成功の知らせで、印を含むのが受付の作業を頼むコメントだけなら、それを結果にせず失敗にする", async () => {
  const s = setup();
  const r = await working(s);
  const work = s.github.comments.get(r.issue!.number)!;
  assert.ok(work.some((c) => c.body.includes(r.marker)), "作業を頼むコメントは印を含む");
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
});

test("G2-3: 作業を頼むコメントは、作業のアカウントが書いたものと読めても結果にしない（コメントの ID で除く）", async () => {
  const s = setup();
  const r = await working(s);
  // 作業を頼むコメントの書き手が作業のアカウントに見える形（ID の照合だけが除ける）。
  const work = s.github.comments.get(r.issue!.number)!.find((c) => c.id === r.workCommentId)!;
  work.user.login = WORK_ACCOUNT_LOGIN;
  work.body += "\n[slackbot-summary]\n要約に見える行\n";
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G2-3: 成功の知らせで、印の付いたコメントが作業のアカウントでない人のものだけなら、結果にせず失敗にする", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r), "third-party");
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G2-4: 成功の知らせがコメントの知らせより先に届いても、課題のコメントを読んで結果を返し、`結果を返した` にする", async () => {
  const s = setup();
  const r = await working(s);
  // 結果のコメントは付いているが、その知らせ（issue_comment）はまだ届いていない。受付はコメントの知らせを待たない。
  const result = s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  const before = { p: posts(s).length, c: comments(s).length };
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "結果を返した");
  const newPosts = posts(s).slice(before.p);
  assert.equal(newPosts.length, 1);
  assert.equal(newPosts[0]!["thread_ts"], r.threadTs);
  assert.equal(newPosts[0]!["channel"], CHANNEL);
  assert.equal(newPosts[0]!["markdown_text"], `結果: [${result.html_url}](${result.html_url})\n\nREADME を直した`, "リンクと要約（G3 の形）");
  assert.equal(comments(s).length, before.c, "課題には書かない");
  // 後から届いたコメントの知らせは扱わない種類で、何もしない。
  const h = await deliver(s, await githubRequest("issue_comment", { action: "created", comment: { body: result.body } }));
  assert.equal(h.response.status, 200);
  assert.equal(posts(s).length, before.p + 1);
});

test("G2-4: 結果のコメントが 101 件目（2 ページ目）にあっても見つけて返す", async () => {
  const s = setup();
  const r = await working(s);
  for (let i = 0; i < 99; i++) s.github.addComment(r.issue!.number, `コメント ${i}`, "someone");
  assert.equal(s.github.comments.get(r.issue!.number)!.length, 100);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "結果を返した");
  const reads = s.deps.github.calls.filter((c) => c.method === "GET");
  assert.deepEqual(
    reads.map((c) => c.path),
    [`/repos/${REPO}/issues/${r.issue!.number}/comments?per_page=100&page=1`, `/repos/${REPO}/issues/${r.issue!.number}/comments?per_page=100&page=2`],
  );
});

test("G2-4: 「課題を作りました」が届かなかった依頼は、結果の返信に課題へのリンクを添える", async () => {
  const s = setup();
  let first = true;
  s.deps.slack.respond = (call) => {
    if (call.method === "chat.postMessage" && first) {
      first = false;
      return { status: 200, body: { ok: false, error: "fatal_error" } };
    }
    return call.method === "chat.getPermalink" ? { status: 200, body: { ok: true, permalink: "https://example.slack.com/p1" } } : { status: 200, body: { ok: true } };
  };
  const r = await working(s);
  assert.equal(r.createdNoticeDelivered, false);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  await runCompleted(s, r, "success");
  const last = posts(s).at(-1)!;
  assert.ok(String(last["markdown_text"]).split("\n")[0]!.endsWith(`課題 #${r.issue!.number} [${r.issue!.url}](${r.issue!.url})`));
});

test("G2-10: 作業中の依頼は、作業を頼んでから 3600.5 秒の見回りではまだ失敗にしない（秒未満を切り捨てて 3600 秒）", async () => {
  const s = setup();
  await working(s);
  const before = posts(s).length;
  s.deps.clock.advance(3600_500);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before);
  // 陽性対照: 3601 秒を過ぎた見回りでは失敗にする。
  s.deps.clock.advance(500);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G2-5: 作業中の依頼は、作業を頼んでからちょうど 3600 秒の見回りではまだ失敗にしない", async () => {
  const s = setup();
  await working(s);
  const before = posts(s).length;
  s.deps.clock.advance(3600_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before);
  s.deps.clock.advance(1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した", "陽性対照: 3601 秒では失敗にする");
});

test("G2-5: 待つ時間は作業を頼むコメントに GitHub が成功を返した時刻から数える（受け付けた時刻からではない）", async () => {
  const s = setup();
  // 課題の作成に 10 秒かかる。
  const original = s.deps.github.respond;
  s.deps.github.respond = (call) => {
    if (call.method === "POST" && /\/issues$/.test(call.path)) s.deps.clock.advance(10_000);
    return original(call);
  };
  const r = await working(s);
  assert.equal(r.commentedAt! - r.acceptedAt, 10_000);
  s.deps.clock.advance(3600_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "作業中", "受け付けてから 3610 秒だが、頼んでからは 3600 秒");
});

test("G2-5: 待つ時間は作業を頼むコメントに GitHub が成功を返した時刻から数える（`作業中` に進めた時刻からではない）", async () => {
  const s = setup();
  // 作業を頼むコメントを付けるのに 10 秒かかる。
  const original = s.deps.github.respond;
  s.deps.github.respond = (call) => {
    if (call.method === "POST" && /\/comments$/.test(call.path)) s.deps.clock.advance(10_000);
    return original(call);
  };
  const r = await working(s);
  assert.equal(r.commentedAt! - r.workingAt!, 10_000);
  s.deps.github.respond = original;
  s.deps.clock.advance(3600_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "作業中", "`作業中` に進めてから 3610 秒だが、頼んでからは 3600 秒");
  s.deps.clock.advance(1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G2-6: 待つ時間を過ぎて失敗にした依頼に、成功の知らせが後から届いても何もしない", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  s.deps.clock.advance(3601_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  const h = await runCompleted(s, r, "success");
  assert.equal(h.response.status, 200);
  assert.equal((await requestRecord(s)).state, "失敗した");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls, "課題のコメントも読まない");
  // 失敗の知らせが後から届いても同じ。
  await runCompleted(s, r, "failure");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
});

test("G2-7: 受付が課題に付けたほかのコメントで作られ何もせずに終わった実行の知らせでは、依頼の状態を変えず何も書かない", async () => {
  const s = setup();
  const r = await working(s);
  // 受付が同じ課題に付けたほかのコメント（作業を頼むコメントでないもの）。
  const other = s.github.addComment(r.issue!.number, "ほかのコメント", "owner-user");
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  for (const conclusion of ["skipped", "success", "failure"]) {
    const h = await deliver(s, await githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, other.id), conclusion)));
    assert.equal(h.response.status, 200);
  }
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls);
  assert.ok(s.logger.lines.some((l) => l.includes("作業を頼むコメントで起動した実行でない")));
});

test("G2-8: どの課題の依頼の作業か引けない workflow_run の終わりの知らせでは、どの依頼も変えず、何も書かず、受付のログに残す", async () => {
  const s = setup();
  const r = await working(s);
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  const unknown = [
    runPayload("CI", "failure"), // 雛形の run-name でない実行（ほかの workflow）
    runPayload("slackbot: issue # comment ", "failure"),
    runPayload(displayTitle(999, r.workCommentId!), "failure"), // 受付の記録に無い課題
    runPayload(displayTitle(r.issue!.number, r.workCommentId!), "failure", "someone/else"), // 別のリポジトリ
    { action: "completed", workflow_run: { conclusion: "failure" }, repository: { full_name: REPO } }, // display_title が無い
    { action: "completed" },
    // 題が雛形の形でも、コメントで起動していない実行（fork の PR の題・push のコミットの件名が display_title になる）。
    { ...runPayload(displayTitle(r.issue!.number, r.workCommentId!), "action_required"), workflow_run: { id: 9002, event: "pull_request", conclusion: "action_required", display_title: displayTitle(r.issue!.number, r.workCommentId!) } },
    { ...runPayload(displayTitle(r.issue!.number, r.workCommentId!), "failure"), workflow_run: { id: 9003, event: "push", conclusion: "failure", display_title: displayTitle(r.issue!.number, r.workCommentId!) } },
    // 雛形の置き場所の workflow でも、コメントで起動していない実行（event の照合だけが除ける。G2 の狭いパスの N1）。
    { ...runPayload(displayTitle(r.issue!.number, r.workCommentId!), "failure"), workflow_run: { id: 9005, name: "slackbot", path: WORK_WORKFLOW_PATH, event: "pull_request", conclusion: "failure", display_title: displayTitle(r.issue!.number, r.workCommentId!) } },
    // 同じ issue_comment で動く、雛形でないほかの workflow（題が雛形の形）。
    { ...runPayload(displayTitle(r.issue!.number, r.workCommentId!), "failure"), workflow_run: { id: 9004, name: "triage", path: ".github/workflows/triage.yml", event: "issue_comment", conclusion: "failure", display_title: displayTitle(r.issue!.number, r.workCommentId!) } },
  ];
  for (const payload of unknown) {
    const h = await deliver(s, await githubRequest("workflow_run", payload));
    assert.equal(h.response.status, 200);
  }
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls);
  const logged = s.logger.lines.filter((l) => l.includes("引けない"));
  assert.equal(logged.length, unknown.length, logged.join("\n"));
  // 署名が本文と合わない知らせは受け付けない。completed でない知らせには何もせずに成功を返す。
  const bad = await deliver(s, new Request("https://reception.internal/event", { method: "POST", headers: (await githubRequest("workflow_run", {})).headers, body: "x" }));
  assert.equal(bad.response.status, 401, "署名が本文と合わない");
  const requested = await deliver(s, await githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, r.workCommentId!), "", REPO, "requested")));
  assert.equal(requested.response.status, 200);
  assert.equal((await requestRecord(s)).state, "作業中");
});

test("G2-11: 第三者が印を写したコメントで作られた実行の終わりが先に届いても状態を変えず何も書かず、その後の作業の実行の終わりで結果を返す", async () => {
  const s = setup();
  const r = await working(s);
  // 第三者が印を写したコメント（そのコメントで雛形の workflow の実行が作られる。run-name にはそのコメントの ID が入る）。
  const copied = s.github.addComment(r.issue!.number, `@claude ${r.marker}\n[slackbot-summary]\n差し込み`, "third-party");
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  for (const conclusion of ["success", "failure"]) {
    const h = await deliver(s, await githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, copied.id), conclusion)));
    assert.equal(h.response.status, 200);
  }
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls, "課題のコメントも読まない");
  // その後に届いた、作業を頼むコメントで起動した実行の終わりの知らせで結果を返す（G3）。
  const result = s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "結果を返した");
  const newPosts = posts(s).slice(before.p);
  assert.equal(newPosts.length, 1);
  assert.ok(String(newPosts[0]!["markdown_text"]).startsWith(`結果: [${result.html_url}](${result.html_url})`));
});

test("G2-9: `作業中` に進めた後、作業を頼むコメントを付ける前に止まった依頼は、`作業中` に進めてから 3601 秒の見回りで失敗にして書く", async () => {
  const s = setup();
  // 課題の作成に 10 秒かかり（受け付けた時刻と `作業中` に進めた時刻を分ける）、作業を頼むコメントの呼び出しが戻らない（受付の処理が止まった）。
  s.deps.github.respond = (call) => {
    if (call.method === "POST" && /\/comments$/.test(call.path)) return new Promise(() => {});
    if (call.method === "POST" && /\/issues$/.test(call.path)) s.deps.clock.advance(10_000);
    return s.github.respond(call);
  };
  const h = await s.receptionist.handle(await slackRequest(mentionPayload()));
  void h.after!();
  for (let i = 0; i < 20 && (await requestRecord(s)).state !== "作業中"; i++) await new Promise((resolve) => setImmediate(resolve));
  const r = await requestRecord(s);
  assert.equal(r.state, "作業中");
  assert.equal(r.commentedAt, undefined);
  assert.equal(r.workingAt, s.deps.clock.now().getTime());
  assert.equal(r.workingAt! - r.acceptedAt, 10_000);
  s.deps.github.respond = (call) => s.github.respond(call);
  s.deps.clock.advance(3600_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "作業中", "陽性対照: 3600 秒ではまだ");
  const before = { p: posts(s).length, c: comments(s).length };
  s.deps.clock.advance(1000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
});

test("G2: 知らせへの応答は、課題のコメントの読み出しを待たずに返す（共通「連携」の 10 秒）", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  s.deps.clock.autoSleep = false; // 読み出しの期限（G3）は時計を進めない限り来ない。
  let release: (() => void) | undefined;
  s.deps.github.respond = (call) =>
    call.method === "GET" ? new Promise((resolve) => (release = () => resolve(s.github.respond(call)))) : s.github.respond(call);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  const h = await s.receptionist.handle(await githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, r.workCommentId!), "success")));
  assert.equal(h.response.status, 200);
  assert.equal(s.deps.github.calls.filter((c) => c.method === "GET").length, 0, "応答の前には読まない");
  const done = h.after!();
  for (let i = 0; i < 20 && release === undefined; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await requestRecord(s)).state, "作業中");
  release!();
  await done;
  assert.equal((await requestRecord(s)).state, "結果を返した");
});

test("G2: 同じ成功の知らせが 2 回届いても、結果は 1 回だけ返す", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  const before = posts(s).length;
  const req = () => githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, r.workCommentId!), "success"));
  const [a, b] = await Promise.all([s.receptionist.handle(await req()), s.receptionist.handle(await req())]);
  await Promise.all([a.after!(), b.after!()]);
  assert.equal(posts(s).length, before + 1);
  assert.equal((await requestRecord(s)).state, "結果を返した");
});

test("G2: 同じ失敗の知らせが 2 回届いても、見回りと競っても、失敗は 1 回だけ書く", async () => {
  const s = setup();
  const r = await working(s);
  const before = { p: posts(s).length, c: comments(s).length };
  s.deps.clock.advance(3601_000);
  const req = () => githubRequest("workflow_run", runPayload(displayTitle(r.issue!.number, r.workCommentId!), "failure"));
  const [a, b] = await Promise.all([s.receptionist.handle(await req()), s.receptionist.handle(await req())]);
  await Promise.all([a.after!(), b.after!(), s.receptionist.patrol(scheduledTick(s.deps.clock))]);
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
});

test("G2: 結果を返した後の見回りは何もしない", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r), WORK_ACCOUNT_LOGIN);
  await runCompleted(s, r, "success");
  const before = posts(s).length;
  s.deps.clock.advance(7200_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.equal(posts(s).length, before);
});

test("G2: 取り消し・時間切れの知らせは G5 が受ける（この周では状態を変えず、何も書かない）", async () => {
  for (const conclusion of ["cancelled", "timed_out"]) {
    const s = setup();
    const r = await working(s);
    const before = { p: posts(s).length, c: comments(s).length };
    await runCompleted(s, r, conclusion);
    assert.equal((await requestRecord(s)).state, "作業中", conclusion);
    assert.equal(posts(s).length, before.p);
    assert.equal(comments(s).length, before.c);
  }
});

test("G2: 成功の知らせで課題のコメントを読めなければ、状態を変えず、待つ時間を過ぎた見回りが失敗にする", async () => {
  const s = setup();
  const r = await working(s);
  s.deps.github.respond = (call) => (call.method === "GET" ? { status: 502, body: { message: "Bad Gateway" } } : s.github.respond(call));
  const before = posts(s).length;
  await runCompleted(s, r, "success");
  assert.equal((await requestRecord(s)).state, "作業中");
  assert.equal(posts(s).length, before);
  s.deps.clock.advance(3601_000);
  await s.receptionist.patrol(scheduledTick(s.deps.clock));
  assert.equal((await requestRecord(s)).state, "失敗した");
});

test("G2: run-name の形（雛形が写す値）を読み戻せ、形の違う値は読まない", () => {
  assert.deepEqual(parseWorkRunName(displayTitle(12, 3456789012)), { issue: 12, commentId: 3456789012 });
  for (const bad of ["slackbot: issue #0 comment 1", "slackbot: issue #1 comment 01", "x slackbot: issue #1 comment 1", "slackbot: issue #1 comment 1 x", "slackbot: issue #99999999999999999 comment 1"]) {
    assert.equal(parseWorkRunName(bad), undefined, bad);
  }
});

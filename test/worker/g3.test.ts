// G3 結果を返す（クラウドの形）。docs/v1/spec/cloud.md の「G3 結果を返す」のテストケース G3-1〜G3-21。
import assert from "node:assert/strict";
import { test } from "node:test";
import { REDACTED } from "../../worker/src/log.js";
import {
  AFTER_BUDGET_MS,
  GITHUB_RESPONSE_LIMIT_MS,
  githubResponseOnTime,
  READ_RETRY_INTERVAL_MS,
  READ_TIMEOUT_MS,
  REPLY_TIMEOUT_MS,
  REPLY_RETRY_INTERVAL_MS,
  type MessageRecord,
  type RequestRecord,
  messageKey,
} from "../../worker/src/reception.js";
import { codePoints, RESULT_REPLY_LIMIT } from "../../worker/src/result.js";
import { failedText } from "../../worker/src/text.js";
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
  posts,
  REPO,
  requestRecord,
  setup,
  slackBehavior,
  slackRequest,
  type FakeComment,
  type Setup,
} from "./g1-helpers.js";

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

function runPayload(r: RequestRecord, conclusion: string, runId = 9001): Record<string, unknown> {
  return {
    action: "completed",
    workflow_run: { id: runId, name: "slackbot", path: WORK_WORKFLOW_PATH, event: "issue_comment", status: "completed", conclusion, display_title: displayTitle(r.issue!.number, r.workCommentId!) },
    repository: { full_name: REPO },
  };
}

async function successNotice(s: Setup, r: RequestRecord, runId = 9001) {
  return deliver(s, await githubRequest("workflow_run", runPayload(r, "success", runId)));
}

/** 作業（claude-code-action）が頼んだとおりに書いた結果のコメント（action が HTML コメントを消した後の本文）。 */
function resultBody(r: RequestRecord, summary: readonly string[]): string {
  return [`**Claude finished the task**`, "", "README の誤字を直しました。", "", "### 結果の要約", ...summary.map((l) => `- ${l}`), "", r.marker].join("\n");
}

function addResult(s: Setup, r: RequestRecord, summary: readonly string[] = ["README の誤字を直した", "テストを足した", "PR を作った"]): FakeComment {
  return s.github.addComment(r.issue!.number, resultBody(r, summary), WORK_ACCOUNT_LOGIN);
}

/** 返信の 1 行目（Q-R-048）。 */
function head(url: string): string {
  return `**作業結果** · [GitHub の結果コメント](${url})`;
}

/** 結果の返信（Markdown として渡した文）。 */
function resultPosts(s: Setup, from = 0): Array<Readonly<Record<string, unknown>>> {
  return posts(s)
    .slice(from)
    .filter((p) => typeof p["markdown_text"] === "string");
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
}

function gets(s: Setup): GitHubCall[] {
  return s.deps.github.calls.filter((c) => c.method === "GET");
}

test("G3-1: 作業が書いたその依頼の印の付いたコメントがあれば、成功の知らせでスレッドにリンクと要約が返り、`結果を返した` になる", async () => {
  const s = setup();
  const r = await working(s);
  const result = addResult(s, r);
  const before = { p: posts(s).length, c: comments(s).length };
  const h = await successNotice(s, r);
  assert.equal(h.response.status, 200);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  const newPosts = posts(s).slice(before.p);
  assert.equal(newPosts.length, 1);
  assert.equal(newPosts[0]!["channel"], CHANNEL);
  assert.equal(newPosts[0]!["thread_ts"], r.threadTs);
  assert.equal(newPosts[0]!["markdown_text"], `${head(result.html_url)}\n\n- README の誤字を直した\n- テストを足した\n- PR を作った`);
  assert.equal(newPosts[0]!["text"], undefined, "markdown_text は text と一緒に使えない");
  assert.equal(comments(s).length, before.c, "課題には書かない");
});

test("F3-23: 受付の経路でも、要約が 3 項目で 2 項目目が `<!channel> に知らせる` なら、`markdown_text` の要約は `<` を `&lt;` で書き直後の `!` を逃がした 3 項目になる（全員への知らせにしない。#168・#209）", async () => {
  const s = setup();
  const r = await working(s);
  const result = addResult(s, r, ["一", "<!channel> に知らせる", "<@U0123ABCD> と <#C0123ABCD>"]);
  const before = posts(s).length;
  await successNotice(s, r);
  const sent = resultPosts(s, before);
  assert.equal(sent.length, 1);
  assert.equal(
    sent[0]!["markdown_text"],
    `${head(result.html_url)}\n\n- 一\n- &lt;\\!channel> に知らせる\n- &lt;\\@U0123ABCD> と &lt;\\#C0123ABCD>`,
  );
});

test("F3-30: 受付の経路でも、要約の `<https://…|文字>` は `markdown_text` で `<` と直後の scheme の `:` を逃がした形になる（見せる文字と行き先の違うリンクにしない。#177）", async () => {
  const s = setup();
  const r = await working(s);
  const result = addResult(s, r, ["<https://example.com|https://github.com/o/r/pull/1> を見て", "<mailto:a@example.com|x>", "a < b:c"]);
  const before = posts(s).length;
  await successNotice(s, r);
  const sent = resultPosts(s, before);
  assert.equal(sent.length, 1);
  assert.equal(
    sent[0]!["markdown_text"],
    `${head(result.html_url)}\n\n- &lt;https\\://example.com|https://github.com/o/r/pull/1> を見て\n- &lt;mailto\\:a@example.com|x>\n- a &lt; b:c`,
  );
});

test("G3-2: 途中経過の後に同じコメントに結果が書き足されたら、書き足した後の内容から要約を作り、1 回だけ返す", async () => {
  const s = setup();
  const r = await working(s);
  // claude-code-action は 1 つのコメントに途中経過を書き、後から結果を書き足す。
  const c = s.github.addComment(r.issue!.number, `作業中です…\n${r.marker}\n- [ ] 読む\n`, WORK_ACCOUNT_LOGIN);
  c.body = `作業が終わりました\n- [x] 読む\n\n### 結果の要約\n- 書き足した 1 行目\n- 書き足した 2 行目\n- 書き足した 3 行目\n${r.marker}\n`;
  const before = posts(s).length;
  await successNotice(s, r);
  await successNotice(s, r);
  const sent = resultPosts(s, before);
  assert.equal(sent.length, 1, "1 回だけ");
  assert.equal(sent[0]!["markdown_text"], `${head(c.html_url)}\n\n- 書き足した 1 行目\n- 書き足した 2 行目\n- 書き足した 3 行目`);
});

test("G3-3: 署名の誤った知らせには本文の無い 401 を返し、スレッドに何も返らない", async () => {
  const s = setup();
  const r = await working(s);
  addResult(s, r);
  const before = { p: posts(s).length, calls: s.deps.github.calls.length };
  for (const secret of ["wrong-secret", "webhook-secret-tes"]) {
    const h = await deliver(s, await githubRequest("workflow_run", runPayload(r, "success"), secret));
    assert.equal(h.response.status, 401);
    assert.equal(await h.response.text(), "");
    assert.equal(h.after, undefined);
  }
  // 署名の見出しが無い知らせも同じ。
  const noSig = new Request("https://reception.internal/event", { method: "POST", headers: { "X-GitHub-Event": "workflow_run" }, body: JSON.stringify(runPayload(r, "success")) });
  assert.equal((await deliver(s, noSig)).response.status, 401);
  assert.equal(posts(s).length, before.p);
  assert.equal(s.deps.github.calls.length, before.calls);
  assert.equal((await requestRecord(s)).state, "作業中");
  // 陽性対照: 署名の正しい同じ知らせなら返す。
  await successNotice(s, r);
  assert.equal(resultPosts(s, before.p).length, 1);
});

test("G3-4: 同じ知らせが 2 回届いても（同時・続けて・workflow のやり直し）、スレッドへの返信は 1 回だけ", async () => {
  const s = setup();
  const r = await working(s);
  addResult(s, r);
  const before = posts(s).length;
  const req = () => githubRequest("workflow_run", runPayload(r, "success"));
  const [a, b] = await Promise.all([s.receptionist.handle(await req()), s.receptionist.handle(await req())]);
  await Promise.all([a.after!(), b.after!()]);
  assert.equal(resultPosts(s, before).length, 1);
  // 続けて届いた送り直しと、利用者が workflow をやり直した実行（同じ run-name・別の実行の ID）の知らせ。
  await successNotice(s, r);
  await successNotice(s, r, 9999);
  assert.equal(resultPosts(s, before).length, 1);
  assert.equal(posts(s).length, before + 1);
  assert.equal((await requestRecord(s)).state, "結果を返した");
});

test("G3-5: 作業が確認事項として書いた、その依頼の印の付いたコメントも、リンクと要約で返す", async () => {
  const s = setup();
  const r = await working(s);
  const q = addResult(s, r, ["確認させてください: どのファイルの誤字ですか？", "README と docs/ のどちらでしょう", "決まるまで変更していません"]);
  await successNotice(s, r);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.equal(
    resultPosts(s).at(-1)!["markdown_text"],
    `${head(q.html_url)}\n\n- 確認させてください: どのファイルの誤字ですか？\n- README と docs/ のどちらでしょう\n- 決まるまで変更していません`,
  );
});

test("G3-6: 打ち切った依頼は、印の付いたコメントが付いて成功の知らせが届いても、スレッドに返さない", async () => {
  const s = setup();
  const r = await working(s);
  // G5（#107）が `打ち切った` にした依頼（記録を直に書いて作る）。
  const key = messageKey(CHANNEL, TS);
  const cut = (await s.deps.storage.get<MessageRecord>(key)) as RequestRecord;
  cut.state = "打ち切った";
  await s.deps.storage.put<MessageRecord>(key, cut);
  addResult(s, r);
  const before = { p: posts(s).length, c: comments(s).length, calls: s.deps.github.calls.length };
  const h = await successNotice(s, r);
  assert.equal(h.response.status, 200);
  assert.equal(posts(s).length, before.p);
  assert.equal(comments(s).length, before.c);
  assert.equal(s.deps.github.calls.length, before.calls, "課題のコメントも読まない");
  assert.equal((await requestRecord(s)).state, "打ち切った");
});

test("G3-7: 印を含むのが受付の作業を頼むコメントだけなら、それを結果にせず、失敗したことと次にすることを書く", async () => {
  const s = setup();
  const r = await working(s);
  assert.ok(s.github.comments.get(r.issue!.number)!.some((c) => c.id === r.workCommentId && c.body.includes(r.marker) && c.body.includes("### 結果の要約")));
  const before = { p: posts(s).length, c: comments(s).length };
  await successNotice(s, r);
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
  assert.equal(resultPosts(s).length, 0);
});

test("G3-8: 課題のコメントを読むのに 15 秒かかっても、知らせには 10 秒以内に成功を返し、結果はその後にスレッドに返る", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  const result = addResult(s, r);
  s.deps.clock.autoSleep = false; // 時計はテストが進める（読み出しの 15 秒と、1 回の読み出しの期限の 20 秒を実際の順で比べる）。
  s.deps.github.respond = async (call) => {
    if (call.method === "GET") await s.deps.clock.sleep(15_000);
    return s.github.respond(call);
  };
  const before = posts(s).length;
  const h = await s.receptionist.handle(await githubRequest("workflow_run", runPayload(r, "success")));
  assert.equal(h.response.status, 200);
  assert.ok(h.elapsedMs <= 10_000 && githubResponseOnTime(h.elapsedMs), `応答まで ${h.elapsedMs} ミリ秒`);
  assert.equal(posts(s).length, before, "応答の前には返さない");
  const t0 = s.deps.clock.now().getTime();
  const done = h.after!();
  for (let i = 0; i < 20 && gets(s).length === 0; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gets(s).length, 1);
  s.deps.clock.advance(14_999);
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(posts(s).length, before, "読み終わる前には返さない");
  s.deps.clock.advance(1);
  await done;
  assert.equal(s.deps.clock.now().getTime() - t0, 15_000);
  assert.equal(gets(s).length, 1, "15 秒の読み出しは打ち切らない");
  assert.ok(String(resultPosts(s, before)[0]!["markdown_text"]).startsWith(`${head(result.html_url)}`));
  assert.equal((await requestRecord(s)).state, "結果を返した");
});

test("G3-9: Slack への返信が 1 回目に失敗しても、時間をおいて送り直して 1 回だけ届き、依頼は `結果を返した`", async () => {
  // 1 回目の失敗の形: 応答が届かない（例外）・混雑（429）。どちらも要約つきのまま送り直す（5xx の ok:false の断りは G3-14）。
  const failures: Array<(call: SlackCall) => never | { status: number; body: Record<string, unknown> }> = [
    () => {
      throw new TypeError("fetch failed");
    },
    () => ({ status: 429, body: { ok: false, error: "ratelimited" } }),
  ];
  for (const fail of failures) {
    const s = setup();
    const r = await working(s);
    addResult(s, r);
    let first = true;
    s.deps.slack.respond = (call) => {
      if (call.method === "chat.postMessage" && typeof call.args["markdown_text"] === "string" && first) {
        first = false;
        return fail(call);
      }
      return slackBehavior(call);
    };
    const sleepsBefore = s.deps.clock.sleeps.length;
    await successNotice(s, r);
    const sent = resultPosts(s);
    assert.equal(sent.length, 2, "送り直した");
    assert.equal(sent[1]!["markdown_text"], sent[0]!["markdown_text"], "要約つきのまま");
    assert.ok(s.deps.clock.sleeps.slice(sleepsBefore).includes(REPLY_RETRY_INTERVAL_MS), "時間をおいて");
    assert.equal((await requestRecord(s)).state, "結果を返した");
  }
});

test("G3-9: 届かないまま送り直しの予算を過ぎたら諦めてログに残し、依頼は `結果を返した` のまま", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  addResult(s, r);
  s.deps.slack.respond = (call) => {
    if (call.method === "chat.postMessage") throw new TypeError("fetch failed");
    return slackBehavior(call);
  };
  await successNotice(s, r);
  const sent = resultPosts(s);
  assert.ok(sent.length >= 2, "送り直した");
  assert.ok(sent.length <= Math.ceil(AFTER_BUDGET_MS / REPLY_RETRY_INTERVAL_MS) + 1, `予算の中だけ（${sent.length} 回）`);
  assert.ok(s.logger.lines.some((l) => l.includes("送り直しを諦めた")));
  assert.equal((await requestRecord(s)).state, "結果を返した");
});

test("G3-10: claude-code-action が頼んだとおりに書いた結果のコメント（HTML コメントは消える）を印で見つけ、目印の後の最大 3 項目の箇条書きを要約として返す", async () => {
  const s = setup();
  const r = await working(s);
  // 作業を頼むコメントが頼んだ形: 最後に前後の空白を除くと目印だけの行と箇条書き、最後の 1 行に印。HTML コメントは action が消すので無い。
  const body = [
    "**Claude finished @owner-user's task in 1m 2s** —— [View job](https://github.com/owner/work/actions/runs/1)",
    "",
    "---",
    "## 直したこと",
    "",
    "  ### 結果の要約  ",
    "",
    "- README の誤字を 3 か所直した",
    "   ",
    "  - テストを 1 本足した  ",
    "- PR を作った",
    "- 4 項目目は返さない",
    r.marker,
  ].join("\n");
  const c = s.github.addComment(r.issue!.number, body, WORK_ACCOUNT_LOGIN);
  assert.ok(!c.body.includes("<!--"));
  await successNotice(s, r);
  assert.equal(resultPosts(s).at(-1)!["markdown_text"], `${head(c.html_url)}\n\n- README の誤字を 3 か所直した\n- テストを 1 本足した\n- PR を作った`);
});

test("G3-11: 要約の受付の秘密の値は「（伏せました）」に置き換わり、`/home/runner/work/r` はそのまま返る", async () => {
  const token = "github_pat_11ABCDEFG0123456789_secretvalue";
  const secrets = [token, "xoxb-1111-2222-slacktoken", "signing-secret-value", "webhook-secret-value"];
  const s = setup({ secrets });
  const r = await working(s);
  const c = addResult(s, r, [`トークン ${token} を使った`, "作業フォルダは /home/runner/work/r だった", `ほかの秘密 ${secrets[1]} ${secrets[2]} ${secrets[3]}`]);
  await successNotice(s, r);
  const text = String(resultPosts(s).at(-1)!["markdown_text"]);
  assert.equal(
    text,
    `${head(c.html_url)}\n\n- トークン ${REDACTED} を使った\n- 作業フォルダは /home/runner/work/r だった\n- ほかの秘密 ${REDACTED} ${REDACTED} ${REDACTED}`,
  );
  for (const v of secrets) {
    assert.ok(!text.includes(v));
    assert.ok(!s.logger.lines.some((l) => l.includes(v)), "ログにも出さない");
  }
});

test("G3-12: GitHub の知らせへの応答の時間は、10000 ミリ秒を合格・10001 ミリ秒を不合格とする（ミリ秒未満は切り捨て）", async () => {
  assert.equal(GITHUB_RESPONSE_LIMIT_MS, 10_000);
  assert.equal(githubResponseOnTime(10_000), true);
  assert.equal(githubResponseOnTime(10_000.9), true);
  assert.equal(githubResponseOnTime(10_001), false);
  assert.equal(githubResponseOnTime(0), true);
  // 受付は GitHub の知らせの応答の時間を 10000 ミリ秒で測る（Slack の 3000 ミリ秒ではない）。
  for (const [ms, late] of [
    [10_000, false],
    [10_001, true],
    [5_000, false],
  ] as const) {
    const s = setup();
    const r = await working(s);
    const verify = s.deps.verifyGitHub.verify.bind(s.deps.verifyGitHub);
    s.deps.verifyGitHub.verify = async (req) => {
      s.deps.clock.advance(ms);
      return verify(req);
    };
    const h = await s.receptionist.handle(await githubRequest("workflow_run", runPayload(r, "failure")));
    assert.equal(h.elapsedMs, ms);
    assert.equal(githubResponseOnTime(h.elapsedMs), !late);
    assert.equal(s.logger.lines.some((l) => l.includes(`応答に ${ms} ミリ秒かかった（上限 10000 ミリ秒）`)), late, String(ms));
  }
});

test("G3-13: 要約の 1 行が 13000 字なら、要約つきの返信を送らず、結果のコメントへのリンクだけを返し、`結果を返した` になる", async () => {
  const s = setup();
  const r = await working(s);
  const c = addResult(s, r, ["あ".repeat(13_000), "2 行目", "3 行目"]);
  await successNotice(s, r);
  const sent = resultPosts(s);
  assert.equal(sent.length, 1, "要約つきの返信は 1 度も送らない");
  assert.equal(sent[0]!["markdown_text"], `${head(c.html_url)}`);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.ok(s.logger.lines.some((l) => l.includes("上限（12000 字）を超える")));
});

test("G3-15: 返信の全文（1 行目・空行の区切り・項目の行）がちょうど 12,000 字なら要約つきで送り、12,001 字ならリンクだけを返す", async () => {
  for (const total of [RESULT_REPLY_LIMIT, RESULT_REPLY_LIMIT + 1]) {
    const s = setup();
    const r = await working(s);
    const c = addResult(s, r, ["仮"]);
    const first = head(c.html_url);
    // 全文 = 1 行目 + 空行の区切り（改行 2 つ）+ 項目の行（「- 」と項目）。要約にサロゲートペアを混ぜ、コードポイントで数えることも見る。
    const n = total - codePoints(first) - 4;
    const line = "𠮷" + "a".repeat(n - 1);
    c.body = resultBody(r, [line]);
    await successNotice(s, r);
    const sent = resultPosts(s);
    assert.equal(sent.length, 1);
    const text = String(sent[0]!["markdown_text"]);
    if (total === RESULT_REPLY_LIMIT) {
      assert.equal(text, `${first}\n\n- ${line}`);
      assert.equal(codePoints(text), 12_000);
    } else {
      assert.equal(text, first, "12,001 字ならリンクだけ");
    }
    assert.equal((await requestRecord(s)).state, "結果を返した");
  }
});

test("G3-14: Slack が要約つきの返信を通信の失敗・混雑でない理由で断れば、要約を付けずにリンクだけを送り直し、`結果を返した` になる", async () => {
  for (const refusal of [
    { status: 200, body: { ok: false, error: "msg_too_long" } },
    { status: 200, body: { ok: false, error: "invalid_blocks" } },
    { status: 400, body: { ok: false, error: "invalid_arguments" } },
    // F3-25 の例: internal_error・service_unavailable も、応答を返して断ったので「通信の失敗・混雑でない理由」（状態が 5xx でも）。
    { status: 200, body: { ok: false, error: "internal_error" } },
    { status: 503, body: { ok: false, error: "service_unavailable" } },
  ]) {
    const s = setup();
    const r = await working(s);
    const c = addResult(s, r);
    s.deps.slack.respond = (call) => {
      if (call.method === "chat.postMessage" && typeof call.args["markdown_text"] === "string" && String(call.args["markdown_text"]).includes("\n")) return refusal;
      return slackBehavior(call);
    };
    await successNotice(s, r);
    const sent = resultPosts(s);
    assert.equal(sent.length, 2, refusal.body.error);
    assert.ok(String(sent[0]!["markdown_text"]).includes("README の誤字を直した"), "1 回目は要約つき");
    assert.equal(sent[1]!["markdown_text"], `${head(c.html_url)}`, "リンクだけを送り直す");
    assert.equal((await requestRecord(s)).state, "結果を返した");
  }
});

test("G3-16: 作業が書いた印の付いたコメントが 2 件あり、時刻の遅いほうを先に見つけたら、先に見つけた 1 件だけを 1 回返す", async () => {
  const s = setup();
  const r = await working(s);
  const earlier = addResult(s, r, ["早いほう"]);
  const later = addResult(s, r, ["遅いほう"]);
  Object.assign(earlier, { created_at: "2026-01-01T00:01:00Z" });
  Object.assign(later, { created_at: "2026-01-01T00:02:00Z" });
  // 受付が読んだ一覧では、時刻の遅いほうが先に並ぶ。
  const list = s.github.comments.get(r.issue!.number)!;
  list.splice(list.indexOf(later), 1);
  list.splice(list.indexOf(earlier), 0, later);
  await successNotice(s, r);
  await successNotice(s, r);
  const sent = resultPosts(s);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!["markdown_text"], `${head(later.html_url)}\n\n- 遅いほう`);
});

test("G3-17: GitHub が課題のコメントの読み取りに応えないまま待つ時間を過ぎたら、読み直した後、見回りで `失敗した` にして失敗と次にすることを返す", { timeout: 10_000 }, async () => {
  // 応えない形: 決着しない（読み出しを期限で打ち切る）・5xx。
  for (const silent of ["hang", "502"] as const) {
    const s = setup();
    const r = await working(s);
    addResult(s, r);
    s.deps.github.respond = (call) => {
      if (call.method !== "GET") return s.github.respond(call);
      return silent === "hang" ? new Promise(() => {}) : { status: 502, body: { message: "Bad Gateway" } };
    };
    const before = { p: posts(s).length, c: comments(s).length };
    const t0 = s.deps.clock.now().getTime();
    await successNotice(s, r);
    assert.ok(gets(s).length >= 2, `読み直した（${gets(s).length} 回）`);
    assert.ok(s.deps.clock.now().getTime() - t0 <= AFTER_BUDGET_MS - REPLY_TIMEOUT_MS, `読み直しは予算から 1 回の送信の長さを残して諦める（${s.deps.clock.now().getTime() - t0} ミリ秒）`);
    assert.equal((await requestRecord(s)).state, "作業中", "諦めても状態は変えない");
    assert.equal(posts(s).length, before.p);
    if (silent === "hang") assert.ok(s.deps.clock.sleeps.includes(READ_TIMEOUT_MS), "1 回の読み出しを期限で打ち切る");
    s.deps.github.respond = (call) => (call.method === "GET" ? new Promise(() => {}) : s.github.respond(call));
    // 作業を頼むコメントを付けてから 3601 秒の見回り（待つ時間を過ぎた後）。
    s.deps.clock.advance(r.commentedAt! + 3601_000 - s.deps.clock.now().getTime());
    await s.receptionist.patrol(scheduledTick(s.deps.clock));
    assert.equal((await requestRecord(s)).state, "失敗した", silent);
    assertFailureWritten(s, r, before.p, before.c);
  }
});

test("G3-18: GitHub が課題のコメントの読み取りに 1 回目だけ応えなくても、読み直して結果のコメントを見つけ、スレッドに返し、`結果を返した` になる", { timeout: 10_000 }, async () => {
  for (const silent of ["hang", "502", "throw"] as const) {
    const s = setup();
    const r = await working(s);
    const c = addResult(s, r);
    let first = true;
    s.deps.github.respond = (call) => {
      if (call.method === "GET" && first) {
        first = false;
        if (silent === "hang") return new Promise(() => {});
        if (silent === "throw") throw new TypeError("fetch failed");
        return { status: 502, body: { message: "Bad Gateway" } };
      }
      return s.github.respond(call);
    };
    const t0 = s.deps.clock.now().getTime();
    await successNotice(s, r);
    assert.equal(gets(s).length, 2, silent);
    assert.ok(s.deps.clock.sleeps.includes(READ_RETRY_INTERVAL_MS), "時間をおいて読み直す");
    assert.equal(AFTER_BUDGET_MS, 30_000, "受付の処理の続けられる長さ（cloud.md の設計メモの 30 秒）");
    assert.ok(s.deps.clock.now().getTime() - t0 <= 30_000, "受付の処理の続けられる長さの中");
    assert.equal((await requestRecord(s)).state, "結果を返した");
    assert.ok(String(resultPosts(s).at(-1)!["markdown_text"]).startsWith(`${head(c.html_url)}`));
  }
});

test("G3-19: 第三者が作業の結果のコメントより先に印と要約の目印を付けたコメントを書いても、それは返さず、作業が書いた結果のコメントを返す", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r, ["差し込まれた要約"]), "third-party");
  const c = addResult(s, r);
  await successNotice(s, r);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  const sent = resultPosts(s);
  assert.equal(sent.length, 1);
  assert.ok(String(sent[0]!["markdown_text"]).startsWith(`${head(c.html_url)}`));
  assert.ok(!String(sent[0]!["markdown_text"]).includes("差し込まれた要約"));
});

test("G3-20: 印と要約の目印を付けたコメントが第三者の 1 件だけなら、結果にせず `失敗した` にし、失敗したことと次にすることを書く", async () => {
  const s = setup();
  const r = await working(s);
  s.github.addComment(r.issue!.number, resultBody(r, ["差し込まれた要約"]), "third-party");
  const before = { p: posts(s).length, c: comments(s).length };
  await successNotice(s, r);
  assert.equal((await requestRecord(s)).state, "失敗した");
  assertFailureWritten(s, r, before.p, before.c);
  assert.equal(resultPosts(s).length, 0);
});

test("G3-21: 依頼 1 が `結果を返した` で終わり続きの依頼 2 が作業中に、作業が依頼 1 の印と要約の目印のコメントを依頼 2 の結果のコメントより後に付けても、依頼 2 の結果にせず、依頼 2 の印の付いた結果のコメントを返し、依頼 2 は `結果を返した` になる", async () => {
  const s = setup();
  // 課題 #N の依頼 1 は結果を返して終わっている。
  const r1 = await working(s);
  addResult(s, r1, ["依頼 1 の要約"]);
  await successNotice(s, r1, 9001);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  // 同じスレッドで続きの依頼 2 を頼み、作業中にする。
  const TS2 = "1700000100.000200";
  await deliver(s, await slackRequest(mentionPayload({ ts: TS2, thread_ts: TS, text: `<@${BOT}> 続きをして` })));
  const r2 = await requestRecord(s, TS2);
  assert.equal(r2.state, "作業中");
  assert.equal(r2.issue!.number, r1.issue!.number, "同じ課題 #N の続きの依頼");
  assert.notEqual(r2.marker, r1.marker);
  // 作業が依頼 2 の印の付いた結果のコメントを付け、その後に依頼 1 の印と要約の目印を付けたコメントを付けた。
  const c2 = addResult(s, r2, ["依頼 2 の要約"]);
  const late = addResult(s, r1, ["後から付いた依頼 1 の要約"]);
  const list = s.github.comments.get(r1.issue!.number)!;
  assert.ok(list.indexOf(late) > list.indexOf(c2), "依頼 1 の印のコメントは依頼 2 の結果のコメントより後");
  const before = resultPosts(s).length;
  await successNotice(s, r2, 9002);
  const sent = resultPosts(s).slice(before);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!["thread_ts"], TS, "依頼 2 のスレッドに返す");
  assert.equal(sent[0]!["markdown_text"], `${head(c2.html_url)}\n\n- 依頼 2 の要約`);
  assert.ok(!String(sent[0]!["markdown_text"]).includes(late.html_url));
  assert.equal((await requestRecord(s, TS2)).state, "結果を返した");
  assert.equal((await requestRecord(s)).state, "結果を返した", "依頼 1 の記録は変えない");
});

test("G3-9: 読み直しの後に Slack が応えなくても、応答の後の処理は予算（30 秒）を越えて続けない", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  addResult(s, r);
  let first = true;
  s.deps.github.respond = (call) => {
    if (call.method === "GET" && first) {
      first = false;
      return new Promise(() => {});
    }
    return s.github.respond(call);
  };
  s.deps.slack.respond = (call) => (call.method === "chat.postMessage" && typeof call.args["markdown_text"] === "string" ? new Promise(() => {}) : slackBehavior(call));
  const t0 = s.deps.clock.now().getTime();
  await successNotice(s, r);
  assert.ok(resultPosts(s).length >= 1, "1 回は送る");
  assert.ok(s.deps.clock.now().getTime() - t0 <= AFTER_BUDGET_MS, `${s.deps.clock.now().getTime() - t0} ミリ秒`);
  // 1 回目の読み出しを 16 秒で打ち切り、1 秒おいて 17 秒に読み直して通る。送信は min(10 秒, 残り 13 秒) で打ち切り、2 秒おいた 29 秒の送り直しは残りの 1 秒で打ち切る。
  assert.deepEqual(
    s.deps.clock.sleeps.filter((ms) => ms === READ_TIMEOUT_MS || ms === REPLY_TIMEOUT_MS),
    [READ_TIMEOUT_MS, REPLY_TIMEOUT_MS],
    "送信を期限で打ち切る",
  );
  assert.equal(resultPosts(s).length, 2, "29 秒の送り直しまで");
  assert.equal((await requestRecord(s)).state, "結果を返した");
});

test("G3-7: 読み直しの後に結果のコメントが無く、失敗の文の書き込みが応えなくても、応答の後の処理は予算（30 秒）を越えて続けない", { timeout: 10_000 }, async () => {
  const s = setup();
  const r = await working(s);
  let first = true;
  s.deps.github.respond = (call) => {
    if (call.method === "GET" && first) {
      first = false;
      return new Promise(() => {});
    }
    if (call.method === "POST") return new Promise(() => {}); // 課題への失敗の文も応えない
    return s.github.respond(call);
  };
  s.deps.slack.respond = (call) => (call.method === "chat.postMessage" ? new Promise(() => {}) : slackBehavior(call));
  const before = posts(s).length;
  const t0 = s.deps.clock.now().getTime();
  await successNotice(s, r);
  assert.equal((await requestRecord(s)).state, "失敗した");
  assert.equal(posts(s).length, before + 1, "スレッドに失敗の文を送った");
  assert.ok(s.deps.clock.now().getTime() - t0 <= 30_000, `${s.deps.clock.now().getTime() - t0} ミリ秒`);
});

test("F3-34: 受付の経路でも、その依頼の印を最後の行でなく途中の行に含む作業のコメントを結果のコメントとして返す", async () => {
  const s = setup();
  const r = await working(s);
  const c = s.github.addComment(r.issue!.number, ["結果です", `途中の行に ${r.marker} がある`, "### 結果の要約", "- 一", "最後の行は印でない"].join("\n"), WORK_ACCOUNT_LOGIN);
  await successNotice(s, r);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.equal(resultPosts(s).at(-1)!["markdown_text"], `${head(c.html_url)}\n\n- 一`);
});

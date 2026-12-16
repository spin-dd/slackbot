// 受付の依頼文・題・本文の作り方が PC の形の F1（src/accept.ts）と同じか（I12）と、署名の時刻の差の境目（I13）。
// fast-check は依存に無いので、手書きの乱数の生成器で入力を作る（計画の「プロパティテスト」の表）。
import assert from "node:assert/strict";
import { test } from "node:test";
import * as pc from "../../src/accept.js";
import * as pcr from "../../src/result.js";
import * as pcw from "../../src/work.js";
import { slackTimestampFresh } from "../../worker/src/reception.js";
import * as wkr from "../../worker/src/result.js";
import * as wk from "../../worker/src/text.js";

const PIECES = [
  "a", "Z", "0", " ", "\t", "\n", "\r\n", "\r", "　", " ", "​", "﻿", " ",
  "@claude", "@Claude", "@CLAUDE", "@cLaUdE", "@claudebot", "(@claude)", "@ claude", "@", "claude",
  "<@U.B*T>", "<@UxBT>", "<@UBBBT>", "<@U.BT>", "&amp;", "&lt;", "&gt;", "&quot;", "&amp;lt;", "<@UBOT>", "<@ubot>", "<@UOTHER>", "<https://x.example|x>",
  "依頼", "あ", "😀", "𠮷", "README を直して", "*太字*", "`code`", "\\", "$1", ".*",
];

function randomText(maxPieces: number): string {
  const n = Math.floor(Math.random() * maxPieces);
  let s = "";
  for (let i = 0; i < n; i++) s += PIECES[Math.floor(Math.random() * PIECES.length)];
  return s;
}

test("I12: 受付の依頼文・題・本文は PC の形と同じ（乱数の 2000 例）", () => {
  for (let i = 0; i < 2000; i++) {
    const raw = randomText(i % 10 === 0 ? 400 : 30);
    const bot = Math.random() < 0.5 ? "UBOT" : "U.B*T";
    const a = wk.requestText(raw, bot);
    assert.equal(a, pc.requestText(raw, bot), JSON.stringify(raw));
    assert.equal(wk.isBlank(a), pc.isBlank(a), JSON.stringify(a));
    assert.equal(wk.issueTitle(a), pc.issueTitle(a), JSON.stringify(a));
    assert.equal(wk.issueBody(a, "https://l"), pc.issueBody(a, "https://l"));
    assert.equal(wk.neutralizeClaude(raw), pc.neutralizeClaude(raw));
    assert.ok(!/@claude/i.test(wk.issueTitle(a)), "題に作業を起動する綴りを残さない");
    assert.ok(Array.from(wk.issueTitle(a)).length <= wk.TITLE_LIMIT);
  }
  assert.equal(wk.TITLE_PREFIX, pc.TITLE_PREFIX);
  assert.equal(wk.TITLE_LIMIT, pc.TITLE_LIMIT);
});

test("I12: 境目の例——256 文字ちょうどの題は切らず、257 文字なら 256 文字に切る（サロゲートペアを含む）", () => {
  const fill = (k: number) => "𠮷".repeat(k - Array.from(wk.TITLE_PREFIX).length);
  assert.equal(Array.from(wk.issueTitle(fill(256))).length, 256);
  assert.equal(wk.issueTitle(fill(256)), `${wk.TITLE_PREFIX}${fill(256)}`);
  assert.equal(Array.from(wk.issueTitle(fill(257))).length, 256);
  assert.equal(wk.issueTitle(fill(257)), pc.issueTitle(fill(257)));
});

test("F1-42: Slack の末尾の送信フッターをタイトルと依頼文から除く", () => {
  for (const formatter of [pc, wk]) {
    const text = formatter.requestText("<@UBOT> README を更新 *使用して送信されました* <@U123>", "UBOT");
    assert.equal(text, " README を更新");
    assert.equal(formatter.issueTitle(text), "Slack からの依頼: README を更新");
    assert.equal(formatter.requestText("<@UBOT> *使用して送信されました* <@U123> の表記を確認", "UBOT"), " *使用して送信されました* <@U123> の表記を確認");
    assert.ok(formatter.isBlank(formatter.requestText("<@UBOT>\n*使用して送信されました* <@U123>", "UBOT")));
  }
});

/** 参照の式: 差は |now_ms − ts×1000|（整数のミリ秒）。BigInt で比べる。 */
function referenceFresh(header: string, nowMs: number): boolean {
  const diff = BigInt(nowMs) - BigInt(header) * 1000n;
  return (diff < 0n ? -diff : diff) <= 300_000n;
}

test("I13: 署名の時刻の差の境目（乱数の 2000 例。300 秒ちょうどまで受け付け、秒未満を切り捨てずに超えたら受け付けない）", () => {
  for (let i = 0; i < 2000; i++) {
    const ts = 1_600_000_000 + Math.floor(Math.random() * 200_000_000);
    const offset = (Math.random() < 0.5 ? -1 : 1) * (300_000 + Math.floor(Math.random() * 4001) - 2000);
    const now = ts * 1000 + offset;
    assert.equal(slackTimestampFresh(String(ts), now), referenceFresh(String(ts), now), `ts=${ts} now=${now}`);
  }
  assert.equal(slackTimestampFresh("1700000000", 1_700_000_300_000), true);
  assert.equal(slackTimestampFresh("1700000000", 1_700_000_300_001), false);
  assert.equal(slackTimestampFresh("1700000000", 1_699_999_700_000), true);
  assert.equal(slackTimestampFresh("1700000000", 1_699_999_699_999), false);
  for (const bad of [null, "", "abc", "1700000000.5", "-1", " 1700000000"]) assert.equal(slackTimestampFresh(bad, 1_700_000_000_000), false, String(bad));
});

const SUMMARY_PIECES = [
  "[slackbot-summary]", " [slackbot-summary] ", "[slackbot-summary]x", "\n", "\r\n", "\n\n", " ", "\t", "　", "#", "## 見出し", "**太字**",
  "<", "&", "\\", "\\<", "<!channel>", "&amp;", "a", "結果", "😀", "𠮷", "- 箇条", "`code`", "[x](y)",
  "<!here>", "<@U1>", "<#C1>", "!", "@", "\\!", "`",
  "<https://example.com|https://github.com/o/r/pull/1>", "<mailto:a@b|x>", "https:", "h", ":", "|", "\\:", "1:",
  "<Slack+1.x-y:z>", "<HTTPS://a|b>", "H", "+", ".", "-", "_", "1", "<1:", "<_a:b>",
];

function randomBody(maxPieces: number): string {
  const n = Math.floor(Math.random() * maxPieces);
  let s = "";
  for (let i = 0; i < n; i++) s += SUMMARY_PIECES[Math.floor(Math.random() * SUMMARY_PIECES.length)];
  return s;
}

test("G3: 受付の返信の文（要約の 3 行・逃がし方・1 行目・全文・文字の数）は PC の形の F3 と同じ（乱数の 2000 例）", () => {
  for (let i = 0; i < 2000; i++) {
    const body = randomBody(i % 10 === 0 ? 200 : 40);
    const lines = wkr.summaryLines(body);
    assert.deepEqual(lines, pcr.summaryLines(body), JSON.stringify(body));
    assert.ok(lines.length <= wkr.SUMMARY_LINES);
    for (const line of lines) {
      const escaped = pcr.escapeSummaryLine(line);
      assert.equal(wkr.escapeSummaryLine(line), escaped, JSON.stringify(line));
      // 逃がした行には、逃がしていない `<`・`&` と、逃がした `<` の直後の逃がしていない `!`・`@`・`#` が無い（F3-23・#168）。
      assert.ok(![...escaped.matchAll(/(\\*)[<&]/g)].some((m) => m[1]!.length % 2 === 0), JSON.stringify(escaped));
      assert.ok(![...escaped.matchAll(/(\\*)<([!@#])/g)].some((m) => m[1]!.length % 2 === 1), JSON.stringify(escaped));
      // 逃がした `<` の直後の URL の scheme の `:` は逃がしてある（見せる文字と行き先の違うリンクにしない。#177）。
      assert.ok(
        ![...escaped.matchAll(/(\\*)<[A-Za-z][A-Za-z0-9+.-]*:/g)].some((m) => m[1]!.length % 2 === 1),
        JSON.stringify(escaped),
      );
    }
    const url = `https://github.com/o/r/issues/1#issuecomment-${i}`;
    const issue = i % 2 === 0 ? { number: i + 1, url: `https://github.com/o/r/issues/${i + 1}` } : undefined;
    const head = wkr.resultHeadline(url, issue);
    assert.equal(head, pcr.resultHeadline(url, issue));
    assert.equal(wkr.resultReplyText(head, lines), pcr.resultReplyText(head, lines));
    assert.equal(wkr.codePoints(body), pcr.codePoints(body));
  }
  assert.equal(wkr.RESULT_REPLY_LIMIT, pcr.RESULT_REPLY_LIMIT);
  assert.equal(wkr.SUMMARY_LINES, pcr.SUMMARY_LINES);
});

test("G3: 受付の要約の逃がし方は、scheme の形の `<` も scheme の形でない `<` も PC の形と同じ文を返す（決まった例。#177）", () => {
  const cases: [string, string][] = [
    ["<https://example.com|https://github.com/o/r/pull/1>", "\\<https\\://example.com|https://github.com/o/r/pull/1>"],
    ["<HTTPS://a|b> と <Slack+1.x-y:z>", "\\<HTTPS\\://a|b> と \\<Slack+1.x-y\\:z>"],
    ["<1:2> と <_a:b> と < https://x と a < b:c", "\\<1:2> と \\<_a:b> と \\< https://x と a \\< b:c"],
    ["\\<https://x|y>", "\\\\\\<https\\://x|y>"],
    ["<結:x> と <h結:x> と <ｈttps://x>", "\\<結:x> と \\<h結:x> と \\<ｈttps://x>"],
    [`<${"a".repeat(40)}:x>`, `\\<${"a".repeat(40)}\\:x>`],
  ];
  for (const [line, escaped] of cases) {
    assert.equal(pcr.escapeSummaryLine(line), escaped, JSON.stringify(line));
    assert.equal(wkr.escapeSummaryLine(line), escaped, JSON.stringify(line));
  }
});

test("G4 の文: 「断った」「続きの依頼を書きました」・続きの依頼のコメントの本文・続きの依頼の作業を頼む文は PC の形と同じ", () => {
  assert.equal(wk.REPLIES.refused, pc.REPLIES.refused);
  assert.equal(wk.REPLIES.followUpWritten(12, "https://github.com/o/r/issues/12#issuecomment-3"), pc.REPLIES.followUpWritten(12, "https://github.com/o/r/issues/12#issuecomment-3"));
  for (const text of ["", " 続き", "a\nb", "@ claude"]) assert.equal(wk.followUpBody(text, "https://x.slack.com/p1"), pc.followUpBody(text, "https://x.slack.com/p1"));
  // 作業を頼むコメント（受付）は PC の形の頼み文から「作業のリポジトリ <repo> の」を除き、先頭に @claude を置いた文（共通「許す操作」）。
  const url = "https://github.com/o/r/issues/12#issuecomment-3";
  const prompt = pcw.workPrompt({ channel: { id: "C1", repo: "o/r" }, ts: "1.2", issue: { number: 12, url: "https://github.com/o/r/issues/12" }, followUpCommentUrl: url } as Parameters<typeof pcw.workPrompt>[0]);
  const lines = wk.workComment(12, url).split("\n");
  const pcLines = prompt.split("\n");
  assert.equal(lines[0], `@claude ${pcLines[0]!.replace("作業のリポジトリ o/r の", "")}`);
  assert.equal(lines[1], pcLines[1]);
  assert.ok(lines.some((line) => line.includes(wk.SUMMARY_HEADING)));
});

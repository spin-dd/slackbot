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
  // 末尾の Slack の送信の表示（F1 の入出力・Q-R-046）とその部品。
  "*使用して送信されました*", "*使用して送信されました* <@U0APP>", " *使用して送信されました*\n<@W0APP|名前>  ", "使用して送信されました", "*Sent using*", "<@U0APP>", "\u2028", "\v",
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

test("F1-44: 課題の本文は「## 依頼内容」の下に依頼文、「## Slack」の下に元のスレッドへのリンクを書く（PC の形と受付で同じ。Q-D-111）", () => {
  const expected = "## 依頼内容\n\nREADME を直して\n\n## Slack\n\n[元のスレッド](<https://example.slack.com/thread>)\n";
  assert.equal(pc.issueBody("README を直して", "https://example.slack.com/thread"), expected);
  assert.equal(wk.issueBody("README を直して", "https://example.slack.com/thread"), expected);
});

test("F1-45: 課題の本文の依頼文は、Slack のメールアドレスのリンクの表記を外してアドレスを表示する（Markdown の行はそのまま。Q-D-111）", () => {
  const input = " メールは <mailto:sample@example.com|sample@example.com>\n\n- 確認";
  const expected = "## 依頼内容\n\n メールは sample@example.com\n\n- 確認\n\n## Slack\n\n[元のスレッド](<https://example.slack.com/thread>)\n";
  assert.equal(pc.issueBody(input, "https://example.slack.com/thread"), expected);
  assert.equal(wk.issueBody(input, "https://example.slack.com/thread"), expected);
});

const FOLLOW_UP_LINK = "https://github.com/o/r/issues/12#issuecomment-3";

test("F4-18: 続きの依頼を受け付けた返信は、リンクの後に空行・「追記した依頼」・依頼文の引用を返す（PC の形と受付で同じ。Q-D-110）", () => {
  const expected = `課題 #12 に続きの依頼を書きました <${FOLLOW_UP_LINK}>\n\n追記した依頼\n> テストも足して`;
  assert.equal(pc.REPLIES.followUpWritten(12, FOLLOW_UP_LINK, " テストも足して "), expected);
  assert.equal(wk.REPLIES.followUpWritten(12, FOLLOW_UP_LINK, " テストも足して "), expected);
});

test("F4-19: 返信の引用は & < > を書き換え、メンションもチャンネルへの通知も起こさない（Q-D-110）", () => {
  for (const f of [pc.REPLIES.followUpWritten, wk.REPLIES.followUpWritten]) {
    const text = f(12, FOLLOW_UP_LINK, "対象は <@U1> & <!channel>");
    assert.ok(text.endsWith("\n> 対象は &lt;@U1&gt; &amp; &lt;!channel&gt;"), text);
    assert.ok(!/<@U1>|<!channel>/.test(text), text);
  }
});

test("F4-20: 依頼文が 601 文字なら、返信の引用は先頭 600 文字で末尾に「…」が付く（サロゲートペアを 1 文字に数える。Q-D-110）", () => {
  const request = "𠮷".repeat(600) + "x";
  for (const f of [pc.REPLIES.followUpWritten, wk.REPLIES.followUpWritten]) {
    assert.equal(f(12, FOLLOW_UP_LINK, request), `課題 #12 に続きの依頼を書きました <${FOLLOW_UP_LINK}>\n\n追記した依頼\n> ${"𠮷".repeat(600)}…`);
  }
});

test("F4-21: 依頼文が 600 文字ちょうどなら、返信の引用は全文で「…」は付かない（Q-D-110）", () => {
  const request = "a".repeat(600);
  for (const f of [pc.REPLIES.followUpWritten, wk.REPLIES.followUpWritten]) {
    assert.equal(f(12, FOLLOW_UP_LINK, request), `課題 #12 に続きの依頼を書きました <${FOLLOW_UP_LINK}>\n\n追記した依頼\n> ${request}`);
  }
});

test("I12: 境目の例——256 文字ちょうどの題は切らず、257 文字なら 256 文字に切る（サロゲートペアを含む）", () => {
  const fill = (k: number) => "𠮷".repeat(k - Array.from(wk.TITLE_PREFIX).length);
  assert.equal(Array.from(wk.issueTitle(fill(256))).length, 256);
  assert.equal(wk.issueTitle(fill(256)), `${wk.TITLE_PREFIX}${fill(256)}`);
  assert.equal(Array.from(wk.issueTitle(fill(257))).length, 256);
  assert.equal(wk.issueTitle(fill(257)), pc.issueTitle(fill(257)));
});

test("I12: 境目の例——末尾の Slack の送信の表示の境目（間の空白・幅の無い文字・後ろの文字・メンションの数・bot 自身）で、受付の依頼文は PC の形と同じ（F1-42・F1-43 と同じ形）", () => {
  const F = "*使用して送信されました*";
  const heads = ["README を直して", "<@UBOT> README を直して", "", "<@UBOT>", "a\u00A0"];
  const tails = [
    ` ${F} <@U0APP>`, `${F} <@U0APP>`, ` ${F}\n<@W0APP|名前>  `, ` ${F} <@UBOT>`, ` ${F}\u3000<@U0APP>\u0085`,
    ` ${F}\u200B<@U0APP>`, ` ${F}\uFEFF<@U0APP>`, ` ${F} \uFEFF<@U0APP>`, ` ${F}\u200B <@U0APP>`, ` ${F} <@U0APP>\uFEFF`, ` ${F} <@U0APP>\u200B`,
    ` ${F}<@U0APP>`, ` ${F} <@>`, ` ${F} <@U0APP> <@UBOT>`, ` ${F} <@U0APP> の表示を消して`, " *Sent using* <@U0APP>", ` ${F}`,
  ];
  for (const h of heads) {
    for (const t of tails) {
      const raw = `${h}${t}`;
      assert.equal(wk.requestText(raw, "UBOT"), pc.requestText(raw, "UBOT"), JSON.stringify(raw));
      assert.equal(wk.stripSendFooter(raw), pc.stripSendFooter(raw), JSON.stringify(raw));
    }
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
  "[slackbot-summary]", " [slackbot-summary] ", "[slackbot-summary]x", "### 結果の要約", "  ### 結果の要約 ", "\t### 結果の要約\u3000", "### 結果の要約x",
  "## 結果の要約", "<!-- 結果の要約 -->", "- ", "-", "* ", "+ ", "1. ", "\u00A0", "\u200B", "\uFEFF", "\r", "\n", "\r\n", "\n\n", " ", "\t", "　", "#", "## 見出し", "**太字**",
  "<", "&", "\\", "\\<", "<!channel>", "&amp;", "a", "結果", "😀", "𠮷", "- 箇条", "`code`", "[x](y)",
  "<!here>", "<@U1>", "<#C1>", "!", "@", "\\!", "`", "``", "*", "\\`", "```", "~~~", "    ", "_",
  "<https://example.com|https://github.com/o/r/pull/1>", "<mailto:a@b|x>", "https:", "h", ":", "|", "\\:", "1:",
  "<Slack+1.x-y:z>", "<HTTPS://a|b>", "H", "+", ".", "-", "_", "1", "<1:", "<_a:b>",
];

function randomBody(maxPieces: number): string {
  const n = Math.floor(Math.random() * maxPieces);
  let s = "";
  for (let i = 0; i < n; i++) s += SUMMARY_PIECES[Math.floor(Math.random() * SUMMARY_PIECES.length)];
  return s;
}

test("G3: 受付の返信の文（最大 3 項目の要約・逃がし方・1 行目・全文・文字の数）は PC の形の F3 と同じ（乱数の 2000 例）", () => {
  for (let i = 0; i < 2000; i++) {
    const body = randomBody(i % 10 === 0 ? 200 : 40);
    const lines = wkr.summaryLines(body);
    assert.deepEqual(lines, pcr.summaryLines(body), JSON.stringify(body));
    assert.ok(lines.length <= wkr.SUMMARY_LINES);
    for (const line of lines) {
      const escaped = pcr.escapeSummaryLine(line);
      assert.equal(wkr.escapeSummaryLine(line), escaped, JSON.stringify(line));
      // 逃がした行には、逃がしていない `<`・`&` と、`<` に見える字（`\\<`・コードの外で書いた `&lt;`。#209）の直後の
      // 逃がしていない `!`・`@`・`#` が無い（F3-23・#168）。
      assert.ok(![...escaped.matchAll(/(\\*)(<|&(?!lt;))/g)].some((m) => m[1]!.length % 2 === 0), JSON.stringify(escaped));
      assert.ok(
        ![...escaped.matchAll(/(\\*)(<|&lt;)([!@#])/g)].some((m) => m[1]!.length % 2 === (m[2] === "<" ? 1 : 0)),
        JSON.stringify(escaped),
      );
      // `<` に見える字の直後の URL の scheme の `:` は逃がしてある（見せる文字と行き先の違うリンクにしない。#177）。
      assert.ok(
        ![...escaped.matchAll(/(\\*)(<|&lt;)[A-Za-z][A-Za-z0-9+.-]*:/g)].some((m) => m[1]!.length % 2 === (m[2] === "<" ? 1 : 0)),
        JSON.stringify(escaped),
      );
      // コードの中として逃がした行には `&lt;` を書かない（フェンス・字下げのコードでは字のまま見える。#209）。
      assert.ok(!/(^|[^\\])(\\\\)*&lt;/.test(pcr.escapeSummaryLine(line, true)), JSON.stringify(line));
      assert.equal(wkr.escapeSummaryLine(line, true), pcr.escapeSummaryLine(line, true), JSON.stringify(line));
    }
    assert.deepEqual(wkr.escapeSummaryLines(lines), pcr.escapeSummaryLines(lines), JSON.stringify(lines));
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
    ["<https://example.com|https://github.com/o/r/pull/1>", "&lt;https\\://example.com|https://github.com/o/r/pull/1>"],
    ["<HTTPS://a|b> と <Slack+1.x-y:z>", "&lt;HTTPS\\://a|b> と &lt;Slack+1.x-y\\:z>"],
    ["<1:2> と <_a:b> と < https://x と a < b:c", "&lt;1:2> と &lt;_a:b> と &lt; https://x と a &lt; b:c"],
    ["\\<https://x|y>", "\\\\&lt;https\\://x|y>"],
    ["<結:x> と <h結:x> と <ｈttps://x>", "&lt;結:x> と &lt;h結:x> と &lt;ｈttps://x>"],
    [`<${"a".repeat(40)}:x>`, `&lt;${"a".repeat(40)}\\:x>`],
    // 太字・斜体の中で `\\<` の直後に逃がしや `_`・`*`・`` ` `` が続くと Slack が `<` を落とすので、コードの外の `<` は `&lt;` で書く（#209）。
    ["- **<!channel>** と *<&x* と **<\\*x** と **<_x** と **<`a`**", "- **&lt;\\!channel>** と *&lt;\\&x* と **&lt;\\*x** と **&lt;_x** と **&lt;`a`**"],
    ["`<!x>` と ``<@U1>`` と \\`<#C1>\\` と `<!y>", "`\\<\\!x>` と ``\\<\\@U1>`` と \\`&lt;\\#C1>\\` と `&lt;\\!y>"],
  ];
  for (const [line, escaped] of cases) {
    assert.equal(pcr.escapeSummaryLine(line), escaped, JSON.stringify(line));
    assert.equal(wkr.escapeSummaryLine(line), escaped, JSON.stringify(line));
  }
});

test("G3: 受付の要約の逃がし方は、行をまたぐフェンス・字下げのコードの行を PC の形と同じくコードの中として逃がし（`&lt;` にしない）、箇条の続きの字下げはコードにしない（#209）", () => {
  const cases: [string[], string[]][] = [
    [["```", "let v: Vec<&str> = f(x<!y>);", "```"], ["```", "let v: Vec\\<\\&str> = f(x\\<\\!y>);", "```"]],
    [["~~~~ ts", "<@U1> ~~~", "~~~~", "<@U1>"], ["~~~~ ts", "\\<\\@U1> ~~~", "~~~~", "&lt;\\@U1>"]],
    [["    <!x>", "\t<#C1>", "   <!y>"], ["    \\<\\!x>", "\t\\<\\#C1>", "   &lt;\\!y>"]],
    // 情報文字列に `` ` `` を含む ``` の行はフェンスを始めない（CommonMark）。
    [["``` `a` <!x>", "<!y>"], ["``` `a` &lt;\\!x>", "&lt;\\!y>"]],
    // 閉じないフェンスは最後の行までコードの中。
    [["```", "<!x>", "<!y>"], ["```", "\\<\\!x>", "\\<\\!y>"]],
    // 箇条の後の字下げの行は箇条の続き（コードでない）。字下げでない行で箇条が終わる。タブは 4 の倍数の桁まで進める。
    [["- 親", "    - **<!x>** 子", "    **<_y>**"], ["- 親", "    - **&lt;\\!x>** 子", "    **&lt;_y>**"]],
    [["1. a", "\t<x>", "b", "    <z>"], ["1. a", "\t&lt;x>", "b", "    \\<z>"]],
    [["  \t<!y>", " \t <#C1>"], ["  \t\\<\\!y>", " \t \\<\\#C1>"]],
    // 箇条の中では字下げを中身の桁から数える（#209 の L1）。中身の桁に届かない行で箇条が終わる。
    [["- a", "  b", "    **<_x>** c"], ["- a", "  b", "    **&lt;_x>** c"]],
    [["- a", " b", "    <x>"], ["- a", " b", "    \\<x>"]],
    [["- a", "      <x>"], ["- a", "      \\<x>"]],
    [["+ a", "    <x>"], ["+ a", "    &lt;x>"]],
    [["-", "  <x>"], ["-", "  &lt;x>"]],
    [["   - a", "     <x>"], ["   - a", "     &lt;x>"]],
    [["-     a", "  <x>", "      <y>"], ["-     a", "  &lt;x>", "      \\<y>"]],
    // 箇条の中のフェンスはコード。字下げでないフェンスは箇条を終える。
    [["- a", "  ```", "  <x>", "  ```", "    <y>"], ["- a", "  ```", "  \\<x>", "  ```", "    &lt;y>"]],
    [["- a", "```", "x", "```", "    <x>"], ["- a", "```", "x", "```", "    \\<x>"]],
    // 4 桁以上の字下げの ``` はフェンスを閉じない（中身）。閉じは長さ・字の種類・後ろの空白も見る。
    [["```", "    ```", "<x>", "```", "<y>"], ["```", "    ```", "\\<x>", "```", "&lt;y>"]],
    [["- a", "  ```", "      ```", "  <x>", "  ```", "  <y>"], ["- a", "  ```", "      ```", "  \\<x>", "  ```", "  &lt;y>"]],
    [["````", "```", "<x>"], ["````", "```", "\\<x>"]],
    [["```", "~~~", "<x>"], ["```", "~~~", "\\<x>"]],
    [["```", "``` info", "<x>"], ["```", "``` info", "\\<x>"]],
  ];
  for (const [lines, escaped] of cases) {
    assert.deepEqual(pcr.escapeSummaryLines(lines), escaped, JSON.stringify(lines));
    assert.deepEqual(wkr.escapeSummaryLines(lines), escaped, JSON.stringify(lines));
  }
});

test("G4 の文: 「断った」「続きの依頼を書きました」・続きの依頼のコメントの本文・続きの依頼の作業を頼む文は PC の形と同じ", () => {
  assert.equal(wk.REPLIES.refused, pc.REPLIES.refused);
  const followUpLink = "https://github.com/o/r/issues/12#issuecomment-3";
  const followUpText = "続きをお願いします\n対象は <@U1> & <!channel>";
  const followUpNotice = `課題 #12 に続きの依頼を書きました <${followUpLink}>\n\n追記した依頼\n> 続きをお願いします\n> 対象は &lt;@U1&gt; &amp; &lt;!channel&gt;`;
  assert.equal(wk.REPLIES.followUpWritten(12, followUpLink, followUpText), followUpNotice);
  assert.equal(pc.REPLIES.followUpWritten(12, followUpLink, followUpText), followUpNotice);
  for (const text of ["", " 続き", "a\nb", "@ claude"]) assert.equal(wk.followUpBody(text, "https://x.slack.com/p1"), pc.followUpBody(text, "https://x.slack.com/p1"));
  // 作業を頼むコメント（受付）は PC の形の頼み文から「作業のリポジトリ <repo> の」を除き、先頭に @claude を置いた文（共通「許す操作」）。
  const url = "https://github.com/o/r/issues/12#issuecomment-3";
  const marker = wk.resultMarker("C1", "1.2");
  const prompt = pcw.workPrompt({ channel: { id: "C1", repo: "o/r" }, ts: "1.2", issue: { number: 12, url: "https://github.com/o/r/issues/12" }, followUpCommentUrl: url } as Parameters<typeof pcw.workPrompt>[0]);
  const lines = wk.workComment(12, marker, url).split("\n");
  const pcLines = prompt.split("\n");
  assert.equal(lines[0], `@claude ${pcLines[0]!.replace("作業のリポジトリ o/r の", "")}`);
  assert.equal(lines[1], pcLines[1]);
  assert.equal(lines.length, pcLines.length);
  // 印の値は形ごとに作り方が違う（PC の形は推測できない値を足す）ので、印を除いて比べる。
  const pcMarker = pcw.resultMarker("C1", "1.2");
  assert.deepEqual(lines.slice(1), pcLines.slice(1).map((l) => l.replace(pcMarker, marker)));
});

test("F3-33: 受付の作業を頼むコメントは、PC の形の頼み文と同じく、最後に `### 結果の要約` と最大 3 項目の箇条書きを、最後の 1 行に依頼の印を書くことを頼む（新しい依頼・続きの依頼）", () => {
  const marker = wk.resultMarker("C1", "1.2");
  for (const url of [undefined, "https://github.com/o/r/issues/12#issuecomment-3"]) {
    const lines = wk.workComment(12, marker, url).trimEnd().split("\n");
    const pcMarker = pcw.resultMarker("C1", "1.2");
    const pcLines = pcw
      .workPrompt({ channel: { id: "C1", repo: "o/r" }, ts: "1.2", issue: { number: 12, url: "https://github.com/o/r/issues/12" }, followUpCommentUrl: url } as Parameters<typeof pcw.workPrompt>[0])
      .trimEnd()
      .split("\n")
      .map((l) => l.replace(pcMarker, marker));
    assert.deepEqual(lines.slice(-2), pcLines.slice(-2), String(url));
    assert.equal(lines.at(-1), `結果のコメントの最後の 1 行には、この依頼の印 ${marker} をそのまま書いてください。`);
    assert.ok(lines.at(-2)!.includes("### 結果の要約 だけの行") && lines.at(-2)!.includes("最大 3 項目の箇条書き"));
    assert.equal(wk.SUMMARY_MARK, pcw.SUMMARY_MARK);
  }
});

/** 行の形を作る部品（目印の行・箇条書きの行・空白だけの行・ほかの行）。行の単位で組み、要約の取り方の分かれ目に当てる。 */
const SUMMARY_LINE_PIECES = [
  "### 結果の要約", "  ### 結果の要約\t", "\u3000### 結果の要約\u00A0", "## 結果の要約", "### 結果の要約x", "<!-- 結果の要約 -->", "[slackbot-summary]",
  "- A", "  - B  ", "\t- C", "-", "- ", "-D", "* E", "+ F", "1. G", "", " ", "\t", "\u3000", "\u200B", "\uFEFF- H", "文の行", "## 見出し", "```", "- <!channel>",
];

test("F3-17: 受付の要約の取り方は、行の形を組んだ本文（目印・箇条書き・空白だけの行・ほかの行）でも PC の形と同じ（乱数の 2000 例。P-S の受付の側）", () => {
  for (let i = 0; i < 2000; i++) {
    const n = Math.floor(Math.random() * 12);
    const lines: string[] = [];
    for (let k = 0; k < n; k++) lines.push(SUMMARY_LINE_PIECES[Math.floor(Math.random() * SUMMARY_LINE_PIECES.length)]!);
    const body = lines.join(Math.random() < 0.2 ? "\r\n" : "\n");
    assert.deepEqual(wkr.summaryLines(body), pcr.summaryLines(body), JSON.stringify(body));
  }
  // 決まった例（陽性対照）: 箇条書きでない行で終える・後の目印の行は数えずに飛ばす。
  for (const r of [wkr, pcr]) {
    assert.deepEqual(r.summaryLines("### 結果の要約\n- A\n文の行\n- B"), ["- A"]);
    assert.deepEqual(r.summaryLines("### 結果の要約\n- A\n### 結果の要約\n- B\n- C\n- D"), ["- A", "- B", "- C"]);
    assert.deepEqual(r.summaryLines("### 結果の要約\n\n  - A  \n \n- B"), ["- A", "- B"]);
  }
});

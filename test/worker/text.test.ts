// 受付の依頼文・題・本文の作り方が PC の形の F1（src/accept.ts）と同じか（I12）と、署名の時刻の差の境目（I13）。
// fast-check は依存に無いので、手書きの乱数の生成器で入力を作る（計画の「プロパティテスト」の表）。
import assert from "node:assert/strict";
import { test } from "node:test";
import * as pc from "../../src/accept.js";
import { slackTimestampFresh } from "../../worker/src/reception.js";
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

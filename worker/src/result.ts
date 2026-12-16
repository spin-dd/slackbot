// G3 結果を返す（クラウドの形）の返信の文。docs/v1/spec/cloud.md の「G3」が指す request.md の F3（入出力・境界値・境界の細部）と同じ作り方にする。
// PC の形の src/result.ts の写しで、受付は Worker の型で検査する（node の型を持てない）ので src/result.ts を読み込まない。
// 2 つが同じ値を返すことは test/worker/text.test.ts が見る——片方を直したらもう片方も直す。
import { SUMMARY_MARK } from "./text.js";

/** 要約つきの返信の長さの上限（Slack の markdown_text の上限。コードポイントの数。F3 の「境界の細部」）。 */
export const RESULT_REPLY_LIMIT = 12_000;
/** 要約の行の数。 */
export const SUMMARY_LINES = 3;

const BLANK = /^\p{White_Space}*$/u;

function isMarkLine(line: string): boolean {
  return line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") === SUMMARY_MARK;
}

/**
 * 結果のコメントから 3 行の要約を取る（F3 の入出力・境界値・Q-S-031）。
 * 最初の目印の行の後の、空白だけでない先頭の 3 行。後の目印の行は数えずに飛ばす。目印が無ければ空。
 */
export function summaryLines(body: string): string[] {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex(isMarkLine);
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (out.length >= SUMMARY_LINES) break;
    if (BLANK.test(line) || isMarkLine(line)) continue;
    out.push(line);
  }
  return out;
}

/**
 * Markdown として渡す要約の 1 行の書き方: `<` と `&` を `\` で逃がす（Slack の書式の記号・`<!channel>` にさせず、書いたとおりの文字に見せる）。
 * `<`・`&` の直前に続く `\` は倍にしてから逃がす。`<` の直後の `!`・`@`・`#` の前にも `\` を足す（全員へのメンション・メンション・
 * チャンネルの参照にさせない。#168）。`<` の直後が URL の scheme の形（`https:` など）なら、その `:` の前にも `\` を足す（見せる文字と行き先の違う
 * リンクにさせない。#177）。PC の形の src/result.ts の説明を正とする。Markdown の記号（`**`・`#` など）はそのまま渡して Slack に整形させる（Q-S-048）。
 */
export function escapeSummaryLine(line: string): string {
  return line
    .replace(/(\\*)([<&])/g, (_, bs: string, c: string) => `${bs}${bs}\\${c}`)
    .replace(/\\<([!@#])/g, "\\<\\$1")
    .replace(/\\<([A-Za-z][A-Za-z0-9+.-]*):/g, "\\<$1\\:");
}

function mdLink(url: string): string {
  return `[${url}](${url})`;
}

/** 返信の 1 行目（「結果: 」とリンク。課題を立てたときの返信が届いていなければ課題へのリンクも）。 */
export function resultHeadline(commentUrl: string, issue?: { number: number; url: string }): string {
  const head = `結果: ${mdLink(commentUrl)}`;
  return issue === undefined ? head : `${head} 課題 #${issue.number} ${mdLink(issue.url)}`;
}

/** Slack に渡す返信の全文。要約の行は空行で分ける。 */
export function resultReplyText(headline: string, summary: readonly string[]): string {
  return [headline, ...summary.map(escapeSummaryLine)].join("\n\n");
}

/** 文字の数（Unicode のコードポイント）。 */
export function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

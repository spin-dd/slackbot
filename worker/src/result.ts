// G3 結果を返す（クラウドの形）の返信の文。docs/v1/spec/cloud.md の「G3」が指す request.md の F3（入出力・境界値・境界の細部）と同じ作り方にする。
// PC の形の src/result.ts の写しで、受付は Worker の型で検査する（node の型を持てない）ので src/result.ts を読み込まない。
// 2 つが同じ値を返すことは test/worker/text.test.ts が見る——片方を直したらもう片方も直す。
import { SUMMARY_HEADING, SUMMARY_MARK } from "./text.js";

/** 要約つきの返信の長さの上限（Slack の markdown_text の上限。コードポイントの数。F3 の「境界の細部」）。 */
export const RESULT_REPLY_LIMIT = 12_000;
/** 要約の行の数。 */
export const SUMMARY_LINES = 3;

const BLANK = /^\p{White_Space}*$/u;

export function summaryLines(body: string): string[] {
  const lines = body.split(/\r?\n/);
  let heading = -1;
  let fence: { marker: string; indent: number } | undefined;
  for (const [index, line] of lines.entries()) {
    if (fence !== undefined) {
      const closing = /^( *)(`{3,}|~{3,})[ \t]*$/u.exec(line);
      if (closing?.[2]?.startsWith(fence.marker) && closing[1]!.length <= fence.indent + 3) fence = undefined;
      continue;
    }
    const marker = /^ {0,3}(?:(?:[-+*]|\d{1,9}[.)]) {1,4})?(`{3,}|~{3,})/u.exec(line)?.[1];
    if (marker !== undefined) {
      fence = { marker, indent: line.trimStart().startsWith(marker) ? 0 : line.indexOf(marker) };
    } else if (line.replace(/^ {0,3}/u, "").trimEnd() === SUMMARY_HEADING) {
      heading = index;
    }
  }
  const start = heading >= 0 ? heading : lines.findIndex((line) => line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") === SUMMARY_MARK);
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (out.length >= SUMMARY_LINES) break;
    if (line.includes(SUMMARY_MARK) || line.includes("[slackbot-request:")) continue;
    if (BLANK.test(line)) continue;
    if (heading >= 0 && !line.startsWith("- ")) break;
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

export function resultHeadline(commentUrl: string, issue?: { number: number; url: string }): string {
  const head = `**作業結果** · [GitHub の結果コメント](${commentUrl})`;
  return issue === undefined ? head : `${head} · [課題 #${issue.number}](${issue.url})`;
}

export function resultReplyText(headline: string, summary: readonly string[]): string {
  if (summary.length === 0) return headline;
  const separator = summary.every((line) => line.startsWith("- ")) ? "\n" : "\n\n";
  return `${headline}\n\n${summary.map(escapeSummaryLine).join(separator)}`;
}

/** 文字の数（Unicode のコードポイント）。 */
export function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

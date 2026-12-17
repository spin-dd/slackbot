// G3 結果を返す（クラウドの形）の返信の文。docs/v1/spec/cloud.md の「G3」が指す request.md の F3（入出力・境界値・境界の細部）と同じ作り方にする。
// PC の形の src/result.ts の写しで、受付は Worker の型で検査する（node の型を持てない）ので src/result.ts を読み込まない。
// 2 つが同じ値を返すことは test/worker/text.test.ts が見る——片方を直したらもう片方も直す。
import { SUMMARY_MARK } from "./text.js";

/** 要約つきの返信の長さの上限（Slack の markdown_text の上限。コードポイントの数。F3 の「境界の細部」）。 */
export const RESULT_REPLY_LIMIT = 12_000;
/** 要約の行の数。 */
export const SUMMARY_LINES = 3;

const BLANK = /^\p{White_Space}*$/u;

function trimWhiteSpace(line: string): string {
  return line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}

function isMarkLine(line: string): boolean {
  return trimWhiteSpace(line) === SUMMARY_MARK;
}

/**
 * 結果のコメントから要約の項目を取る（F3 の入出力・境界値・Q-S-031・Q-R-048）。
 * 最初の目印の行の後の、前後の空白を除くと `- ` で始まる箇条書きの行を、先頭から最大 3 つ（前後の空白を除いた形で）。
 * 空白だけの行と後の目印の行は数えずに飛ばし、箇条書きでも空白だけでもない行（見出し・文の行）に当たったら終える。目印が無ければ空。
 */
export function summaryLines(body: string): string[] {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex(isMarkLine);
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (out.length >= SUMMARY_LINES) break;
    if (BLANK.test(line) || isMarkLine(line)) continue;
    const item = trimWhiteSpace(line);
    if (!item.startsWith("- ")) break;
    out.push(item);
  }
  return out;
}

/**
 * Markdown として渡す要約の 1 行の書き方: `<` と `&` を `\` で逃がす（Slack の書式の記号・`<!channel>` にさせず、書いたとおりの文字に見せる）。
 * `<`・`&` の直前に続く `\` は倍にしてから逃がす。`<` の直後の `!`・`@`・`#` の前にも `\` を足す（全員へのメンション・メンション・
 * チャンネルの参照にさせない。#168）。`<` の直後が URL の scheme の形（`https:` など）なら、その `:` の前にも `\` を足す（見せる文字と行き先の違う
 * リンクにさせない。#177）。コードの外の逃がした `\<` は `&lt;` にする（#209）。PC の形の src/result.ts の説明を正とする。Markdown の記号（`**`・`#` など）はそのまま渡して Slack に整形させる（Q-S-048）。
 */
export function escapeSummaryLine(line: string, inCodeBlock = false): string {
  const escaped = line
    .replace(/(\\*)([<&])/g, (_, bs: string, c: string) => `${bs}${bs}\\${c}`)
    .replace(/\\<([!@#])/g, "\\<\\$1")
    .replace(/\\<([A-Za-z][A-Za-z0-9+.-]*):/g, "\\<$1\\:");
  return inCodeBlock ? escaped : ltOutsideCode(escaped);
}

/**
 * コードの外の逃がした `\<` を `&lt;` にする（#209）。太字・斜体の中で `\<` の直後に逃がし（`\!`・`\&` など）や `_`・`*`・`` ` `` が続くと、
 * Slack は `<` を落とした。`&lt;` は段落・箇条・太字・斜体・取り消し線・引用・リンクの文字の中で `<` に見えた（テスト用のチャンネルで blocks を読んで確かめた）。
 * コード（インラインのコード・フェンス・字下げ）の中では `&lt;` が字のまま見えるので `\<` のまま。インラインのコードの見分けは CommonMark の書き方
 * （同じ数の `` ` `` の並びで閉じる。逃がした `` ` `` は始めない）に倣う。どちらの形でも直後の `!`・`@`・`#` と scheme の `:` は逃がしたままなので、
 * 見分けを誤っても見え方が変わるだけで、メンション・参照・リンクにはならない。
 */
function ltOutsideCode(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") {
      // コードの外の逃がし: `\` と次の 1 文字をひとまとまりに読む。
      out += s[i + 1] === "<" ? "&lt;" : s.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "`") {
      let n = 0;
      while (s[i + n] === "`") n++;
      const close = closingBackticks(s, i + n, n);
      const end = close < 0 ? i + n : close + n;
      out += s.slice(i, end);
      i = end;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** `from` から先で、ちょうど `n` 個の `` ` `` の並びが始まる位置。無ければ -1。 */
function closingBackticks(s: string, from: number, n: number): number {
  let i = from;
  while (i < s.length) {
    if (s[i] !== "`") {
      i++;
      continue;
    }
    let m = 0;
    while (s[i + m] === "`") m++;
    if (m === n) return i;
    i += m;
  }
  return -1;
}

/**
 * 返信の 1 行目（返す文の表・F3 の入出力・Q-R-048）: `**作業結果** · [GitHub の結果コメント](<コメントへのリンク>)`。
 * 課題を立てたとき・続きの依頼を受け付けたときの返信が届いていなければ、続けて ` · [課題 #N](<課題へのリンク>)` を置く。
 */
export function resultHeadline(commentUrl: string, issue?: { number: number; url: string }): string {
  const head = `**作業結果** · [GitHub の結果コメント](${commentUrl})`;
  return issue === undefined ? head : `${head} · [課題 #${issue.number}](${issue.url})`;
}

/**
 * 要約の行を逃がす。行は 1 つの Markdown にするので、行をまたぐフェンス（```` ``` ````・`~~~`）の中の行と、
 * 4 桁以上の字下げで始まる行（字下げのコード。タブは 4 の倍数の桁まで進める）はコードの中として扱う（`&lt;` にしない。#209）。
 * 箇条の中では、字下げをその箇条の中身の桁から数える（`- a` の後の `    - b`・`  b` の後の `    **c**` は箇条の続きで、コードでない。テスト用のチャンネルで確かめた）。
 */
export function escapeSummaryLines(summary: readonly string[]): string[] {
  let fence: { char: string; len: number; base: number } | undefined;
  // 開いている箇条の中身の桁（入れ子ごと。外側から）。字下げはこの桁から数える（CommonMark）。
  const items: number[] = [];
  return summary.map((line) => {
    const { width, rest } = leading(line);
    if (fence !== undefined) {
      const close = /^(`{3,}|~{3,})[ \t]*$/.exec(rest);
      // 閉じのフェンスの字下げは 0〜3 桁まで（4 桁以上の ``` はフェンスの中身。テスト用のチャンネルで確かめた）。
      if (close && width - fence.base <= 3 && close[1]![0] === fence.char && close[1]!.length >= fence.len) fence = undefined;
      return escapeSummaryLine(line, true);
    }
    // 中身の桁に届かない行は、その箇条の外（要約の行はどれも行頭の `- ` で始まる箇条なので、続きの段落にはならない）。
    while (items.length > 0 && width < items[items.length - 1]!) items.pop();
    const base = items.length > 0 ? items[items.length - 1]! : 0;
    if (width - base >= 4) return escapeSummaryLine(line, true); // 字下げのコード
    const open = /^(`{3,}|~{3,})/.exec(rest);
    if (open && !(open[1]![0] === "`" && rest.slice(open[1]!.length).includes("`"))) {
      fence = { char: open[1]![0]!, len: open[1]!.length, base };
      return escapeSummaryLine(line, true);
    }
    const content = listContentColumn(width, rest);
    if (content !== undefined) items.push(content);
    return escapeSummaryLine(line);
  });
}

/** 行頭の空白の桁数（タブは次の 4 の倍数の桁まで進める。CommonMark。`  \t` も 4 桁）と、空白の後ろ。 */
function leading(line: string): { width: number; rest: string } {
  let width = 0;
  let i = 0;
  for (; i < line.length; i++) {
    if (line[i] === " ") width++;
    else if (line[i] === "\t") width += 4 - (width % 4);
    else break;
  }
  return { width, rest: line.slice(i) };
}

/** 箇条の印（`-`・`*`・`+`・`1.`・`1)`）で始まる行なら、その中身の桁。印の後の空白が無いか 5 桁以上なら、印の後ろ 1 桁（CommonMark）。 */
function listContentColumn(width: number, rest: string): number | undefined {
  const m = /^([-*+]|\d{1,9}[.)])/.exec(rest);
  if (!m) return undefined;
  const after = rest.slice(m[1]!.length);
  if (after !== "" && after[0] !== " " && after[0] !== "\t") return undefined;
  const markerEnd = width + m[1]!.length;
  const { width: spaced, rest: text } = leading(" ".repeat(markerEnd) + after);
  const gap = spaced - markerEnd;
  return text === "" || gap >= 5 ? markerEnd + 1 : spaced;
}

/** Slack に渡す返信の全文: 1 行目と、要約があれば空行の後に項目を 1 行ずつ（F3 の入出力・Q-R-048）。 */
export function resultReplyText(headline: string, summary: readonly string[]): string {
  return summary.length === 0 ? headline : `${headline}\n\n${escapeSummaryLines(summary).join("\n")}`;
}

/** 文字の数（Unicode のコードポイント）。 */
export function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

// 受付（クラウドの形）が課題とスレッドに書く文（docs/v1/spec/cloud.md の「共通」の「許す操作」「結果のコメントの印」「返す文」と G1 の入出力）。
// 依頼文・課題の題と本文の作り方は PC の形の F1（docs/v1/spec/request.md）と同じにする。PC の形の src/accept.ts の写しで、
// 受付は Worker の型で検査する（node の型を持てない）ので src/accept.ts を読み込まない。2 つが同じ値を返すことは test/worker/text.test.ts が見る。

/** 要約の目印。どの依頼でも同じ文字列で、Markdown の見出しとして画面に見える（共通「結果のコメントの印」・Q-S-039・Q-R-048。PC の形の src/work.ts と同じ）。 */
export const SUMMARY_MARK = "### 結果の要約";

export const TITLE_PREFIX = "Slack からの依頼: ";
/** 題の長さの上限（コードポイントの数。F1 の「境界の細部」）。 */
export const TITLE_LIMIT = 256;

const WHITE_SPACE_ONLY = /^\p{White_Space}*$/u;
const LEADING_WS = /^\p{White_Space}+/u;
const TRAILING_WS = /\p{White_Space}+$/u;
const WHITE_SPACE_CHAR = /^\p{White_Space}$/u;
/** 本文の末尾の Slack の送信の表示: `*使用して送信されました*`・空白・メンション 1 つ `<@…>`・空白だけ（F1 の入出力・Q-R-046）。 */
const SEND_FOOTER = /\*使用して送信されました\*\p{White_Space}+<@[^<>]+>\p{White_Space}*$/u;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 依頼文の中の @claude（大文字小文字を問わない綴りのすべて）を、作業を起動しない形 `@ claude` に変える（Q-S-046・Q-S-052）。 */
export function neutralizeClaude(text: string): string {
  return text.replace(/@(claude)/giu, "@ $1");
}

/**
 * 本文の末尾に Slack の送信の表示があれば、その前の空白ごと除く（F1 の入出力・Q-R-046）。
 * 除くのは末尾の表示だけで、途中の同じ文字・ほかの言語の表示は除かない。空白は White_Space だけ（幅の無い U+200B・U+FEFF を含まない）。
 */
export function stripSendFooter(raw: string): string {
  const found = SEND_FOOTER.exec(raw);
  if (found === null) return raw;
  let end = found.index;
  while (end > 0 && WHITE_SPACE_CHAR.test(raw[end - 1]!)) end -= 1;
  return raw.slice(0, end);
}

/**
 * 本文から依頼文を作る: 末尾の Slack の送信の表示を前の空白ごと除き、bot へのメンション `<@bot の ID>` を全部除き（前後の空白は残す）、
 * Slack が置き換えた `&amp;`・`&lt;`・`&gt;` だけを戻し、@claude を変える。
 */
export function requestText(raw: string, botUserId: string): string {
  const mention = new RegExp(`<@${escapeRegExp(botUserId)}>`, "giu");
  const withoutMention = stripSendFooter(raw).replace(mention, "");
  const unescaped = withoutMention.replace(/&(amp|lt|gt);/g, (_, name: string) => (name === "amp" ? "&" : name === "lt" ? "<" : ">"));
  return neutralizeClaude(unescaped);
}

/** 依頼文が空（空白だけ）か。空白は Unicode の White_Space で、幅の無い文字（U+200B・U+FEFF）は含まない。 */
export function isBlank(text: string): boolean {
  return WHITE_SPACE_ONLY.test(text);
}

function trimWhiteSpace(s: string): string {
  return s.replace(LEADING_WS, "").replace(TRAILING_WS, "");
}

/** 課題の題: 「Slack からの依頼: 」＋空でない最初の行（前後の空白を除く）。コードポイントで 256 文字を超えたら末尾を切る。 */
export function issueTitle(text: string): string {
  const first = text.split(/\r\n|\n|\r/).find((line) => !isBlank(line)) ?? "";
  const title = neutralizeClaude(`${TITLE_PREFIX}${trimWhiteSpace(first)}`);
  const chars = Array.from(title);
  return chars.length > TITLE_LIMIT ? chars.slice(0, TITLE_LIMIT).join("") : title;
}

/** 課題の本文: 依頼文とスレッドへのリンク。requester は、記録するときの依頼者（API 接続モード）。 */
export function issueBody(text: string, threadLink: string, requester?: string): string {
  const request = text.replace(/<mailto:([^|<>\s]+)(?:\|[^<>]*)?>/g, "$1");
  return `## 依頼内容\n\n${request}\n\n${requester === undefined ? "" : `## 依頼者\n\n${requester}\n\n`}## Slack\n\n[元のスレッド](<${threadLink}>)\n`;
}

/**
 * 結果のコメントの印（クラウドの形）。依頼ごとに別の値（チャンネルの ID と依頼の発言の時刻の組）で、画面に見える文字列にする
 * （共通「結果のコメントの印」・Q-S-039）。クラウドの形では印を課題のコメント（作業を頼むコメント）に書くので、PC の形の推測できない値は足さない。
 */
export function resultMarker(channelId: string, ts: string): string {
  return `[slackbot-request: ${channelId}-${ts}]`;
}

/**
 * 作業を頼むコメント。`@claude`・課題の番号・その依頼の印・要約の書き方・続きの依頼のコメントへのリンク・対応する範囲を限る文だけで組み、依頼文を含めない
 * （共通「許す操作」・Q-S-042。PC の形の頼み文と同じ文）。`@claude` はこのコメントの先頭の 1 つだけ。
 */
export function workComment(issueNumber: number, marker: string, followUpCommentUrl?: string): string {
  const n = issueNumber;
  // 続きの依頼（G4）なら、対応する範囲をその続きの依頼のコメントに限る（G4-19。PC の形の src/work.ts の頼み文と同じ文）。
  const scope =
    followUpCommentUrl === undefined
      ? [
          `@claude 課題 #${n} を対応して、結果を課題にコメントしてください。`,
          `対応する範囲は、課題 #${n} の本文の依頼だけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
        ]
      : [
          `@claude 課題 #${n} に付いた続きの依頼のコメント ${followUpCommentUrl} を対応して、結果を課題にコメントしてください。`,
          `対応する範囲は、この続きの依頼のコメントだけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
        ];
  return [
    ...scope,
    "作業フォルダの AGENTS.md が存在する場合は参照し、適用される作業ルールを確認してください。",
    // 結果のコメントの書き方（最後に要約の目印と最大 3 項目の箇条書き、最後の 1 行に印。Q-R-047・Q-R-048）。PC の形の src/work.ts の resultFormatLines と同じ文。
    `結果のコメントの最後に、前後の空白を除くと ${SUMMARY_MARK} だけの行を書き、その次の行から結果の要約を最大 3 項目の箇条書き（1 項目 1 行、行頭は「- 」）で書いてください。`,
    `結果のコメントの最後の 1 行には、この依頼の印 ${marker} をそのまま書いてください。`,
    "",
  ].join("\n");
}

/** 続きの依頼のコメントの本文: 依頼文と、その発言へのリンク（G4 の入出力。PC の形の src/accept.ts の followUpBody と同じ）。 */
export function followUpBody(text: string, messageLink: string, requester?: string): string {
  return `${text}\n\n${requester === undefined ? "" : `依頼者: ${requester}\n\n`}Slack の発言: ${messageLink}\n`;
}

/** スレッドに返す文（cloud.md の「返す文」＝ request.md の「共通」の「返す文」）。 */
export const REPLIES = {
  created: (n: number, url: string) => `課題 #${n} を作りました <${url}>`,
  /** 続きの依頼を受け付けた（G4）。 */
  followUpWritten(n: number, commentUrl: string, request: string): string {
    const characters = Array.from(request.trim());
    const preview = characters.slice(0, 600).join("").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const quoted = preview.split(/\r\n|\n|\r/).map((line) => `> ${line}`).join("\n");
    return `課題 #${n} に続きの依頼を書きました <${commentUrl}>\n\n追記した依頼\n${quoted}${characters.length > 600 ? "…" : ""}`;
  },
  /** 同じ課題に動いている依頼がある（G4・Q-S-058）。 */
  refused: "前の依頼が動いています。終わってから、もう一度依頼してください",
  empty: "依頼の内容を書いて、もう一度メンションしてください",
  noIssueThread: "スレッドの外で依頼してください",
  /** 許可リストの "*" で、依頼した人が正式メンバーかを確かめられなかった。 */
  memberUnknown: "依頼した人を確認できなかったので、作業を始めませんでした。時間をおいて、もう一度依頼してください",
} as const;

/**
 * 依頼が `失敗した` で終わったときの文（原則 P-2・Q-S-059）。失敗の種類ごとに分けず、理由の細部は書かない（原則 P-1）。
 * 次にすることは設定を確かめる（`spin-slackbot check --cloud`）ことと、もう一度依頼すること（課題があれば課題を確かめること）。
 * スレッドには課題へのリンクを足し、課題にはリンクを除いて書く（Q-S-027）。
 */
export function failedText(issue: { number: number } | undefined): string {
  if (issue === undefined) {
    return "依頼を課題にできませんでした。`spin-slackbot check --cloud` で設定とトークンを確かめてから、もう一度依頼してください";
  }
  return `課題 #${issue.number} の作業を頼めませんでした。\`spin-slackbot check --cloud\` で設定とトークンを確かめ、作業のリポジトリの Actions の画面と課題を確かめてから、もう一度依頼してください`;
}

/**
 * 依頼が `打ち切った` で終わったときの課題に書く文（G5・共通「返す文」・Q-S-021・Q-S-058）。取り消しと時間切れを見分けない。
 * PC の形の `src/journal.ts` の `abortedIssueText` の写し——同じ値を返すことは test/worker/text.test.ts が見る。
 */
export function cutText(issueNumber: number): string {
  return `打ち切りました。課題 #${issueNumber} を確かめてください`;
}

/** 「打ち切った」をスレッドに返す形（課題へのリンクを添える。PC の形の `abortedReply` の写し）。課題にはリンクを除いて書く（Q-S-027）。 */
export function cutReply(issue: { number: number; url: string }): string {
  return `${cutText(issue.number)} <${issue.url}>`;
}

/** 失敗の文をスレッドに返す形（課題があればリンクを添える）。 */
export function failedReply(issue: { number: number; url: string } | undefined): string {
  return issue === undefined ? failedText(undefined) : `${failedText(issue)} <${issue.url}>`;
}

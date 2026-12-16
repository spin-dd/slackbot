// 受付（クラウドの形）が課題とスレッドに書く文（docs/v1/spec/cloud.md の「共通」の「許す操作」「結果のコメントの印」「返す文」と G1 の入出力）。
// 依頼文・課題の題と本文の作り方は PC の形の F1（docs/v1/spec/request.md）と同じにする。PC の形の src/accept.ts の写しで、
// 受付は Worker の型で検査する（node の型を持てない）ので src/accept.ts を読み込まない。2 つが同じ値を返すことは test/worker/text.test.ts が見る。

export const SUMMARY_MARK = "[slackbot-summary]";
export const SUMMARY_HEADING = "### 結果の要約";

export const TITLE_PREFIX = "Slack からの依頼: ";
/** 題の長さの上限（コードポイントの数。F1 の「境界の細部」）。 */
export const TITLE_LIMIT = 256;

const WHITE_SPACE_ONLY = /^\p{White_Space}*$/u;
const LEADING_WS = /^\p{White_Space}+/u;
const TRAILING_WS = /\p{White_Space}+$/u;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 依頼文の中の @claude（大文字小文字を問わない綴りのすべて）を、作業を起動しない形 `@ claude` に変える（Q-S-046・Q-S-052）。 */
export function neutralizeClaude(text: string): string {
  return text.replace(/@(claude)/giu, "@ $1");
}

/**
 * 本文から依頼文を作る: bot へのメンション `<@bot の ID>` を全部除き（前後の空白は残す）、
 * Slack が置き換えた `&amp;`・`&lt;`・`&gt;` だけを戻し、@claude を変える。
 */
export function requestText(raw: string, botUserId: string): string {
  const mention = new RegExp(`<@${escapeRegExp(botUserId)}>`, "giu");
  const withoutFooter = raw.replace(/(?:^|\s+)\*使用して送信されました\*[ \t]+<@[UW][A-Z0-9]+>\s*$/u, "");
  const withoutMention = withoutFooter.replace(mention, "");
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

/** 課題の本文: 依頼文とスレッドへのリンク。 */
export function issueBody(text: string, threadLink: string): string {
  return `${text}\n\nSlack のスレッド: ${threadLink}\n`;
}

export function resultMarker(channelId: string, ts: string): string {
  return `[slackbot-request: ${channelId}-${ts}]`;
}

export function workComment(issueNumber: number, followUpCommentUrl?: string): string {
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
    "この GitHub Actions 実行の進捗コメントを更新して、結果を Markdown で報告してください。",
    `最後に見出し「${SUMMARY_HEADING}」と空行を書き、その後に要約を最大 3 項目の箇条書き（1 項目 1 行、行頭は「- 」）で記載してください。`,
    "",
  ].join("\n");
}

/** 続きの依頼のコメントの本文: 依頼文と、その発言へのリンク（G4 の入出力。PC の形の src/accept.ts の followUpBody と同じ）。 */
export function followUpBody(text: string, messageLink: string): string {
  return `${text}\n\nSlack の発言: ${messageLink}\n`;
}

/** スレッドに返す文（cloud.md の「返す文」＝ request.md の「共通」の「返す文」）。 */
export const REPLIES = {
  created: (n: number, url: string) => `課題 #${n} を作りました <${url}>`,
  /** 続きの依頼を受け付けた（G4）。 */
  followUpWritten: (n: number, commentUrl: string) => `課題 #${n} に続きの依頼を書きました <${commentUrl}>`,
  /** 同じ課題に動いている依頼がある（G4・Q-S-058）。 */
  refused: "前の依頼が動いています。終わってから、もう一度依頼してください",
  empty: "依頼の内容を書いて、もう一度メンションしてください",
  noIssueThread: "スレッドの外で依頼してください",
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

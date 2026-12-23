// F1 依頼を受け付ける（docs/v1/spec/request.md の「F1 依頼を受け付ける」と「共通」）。
// Slack の app_mention を 1 件ずつ受け取り、決定表 1〜4・6・12 行目で振り分け、課題を立ててスレッドに返す。
// 課題を立てた依頼は F2 の口（対応を頼む）に渡す。
// 課題のあるスレッドへのメンションは F4（docs/v1/spec/request.md の「F4 続きの依頼を受け付ける」）として、同じ課題に続きの依頼のコメントを付けて F2 の口に渡す。
// 依頼の記録の無いスレッドへのメンションは、親投稿を読み、報告スレッドなら F8（docs/v1/spec/request.md の「F8 報告スレッドの指示を受け付ける」）として課題に紐づける。
// Slack との接続（Socket Mode）は C2 の周が入れ、ここの handleMention を呼ぶ。
import { allowsEveryone, decideAccess, membershipOf, type Membership } from "./access.js";
import { SlackApiError, type Deps } from "./deps.js";
import { MAX_WAITING_PER_USER, type RequestQueue } from "./queue.js";
import { ReportThreadIndex, hasPlanMarker, issueLinks, issueUrl, type Plan, type ReportThread } from "./report-threads.js";
import { displayNameOf, requesterText } from "./requester.js";
import type { ThreadIndex } from "./threads.js";
import type { ReportWork } from "./work.js";

/** 依頼の状態（共通「依頼の状態」）。 */
export type RequestState = "受け付けた" | "課題に書いた" | "順番待ち" | "対応中" | "結果を返した" | "打ち切った" | "失敗した" | "断った";

/** 終わりの状態。ここから戻らない。 */
export const TERMINAL_STATES: ReadonlySet<RequestState> = new Set<RequestState>(["結果を返した", "打ち切った", "失敗した", "断った"]);

/** チャンネルの設定（channels.yml の 1 件）。 */
export interface ChannelSetting {
  id: string;
  /** 作業のリポジトリ（owner/name）。 */
  repo: string;
  mode: "cloud" | "local";
  /** 作業フォルダ（絶対パス）。 */
  workdir: string;
  claudeArgs?: readonly string[];
  /** 課題ごとの worktree で動かすときだけ: 実行を分ける印。workdir はその worktree（F9）。 */
  lane?: string;
}

export interface AcceptSettings {
  /** bot 自身のメンバー ID（本文から bot へのメンションを除くのに使う）。 */
  botUserId: string;
  /** 許可リスト（メンバー ID）。 */
  allowedUsers: readonly string[];
  /** 拒否リスト（メンバー ID）。許可リストより優先する。 */
  deniedUsers?: readonly string[] | undefined;
  /** bot のワークスペースの ID（許可リストの "*" で、正式メンバーかを見るのに使う）。 */
  teamId?: string | undefined;
  channels: readonly ChannelSetting[];
  /** 課題に依頼者（表示名とメンバー ID）を書くか。API 接続モードだけで真。 */
  recordRequester?: boolean | undefined;
}

/** Slack の app_mention・発言の知らせ（message.channels・message.groups）から受け取るもの（F1・F8 の入出力）。 */
export interface MentionEvent {
  channel?: string | undefined;
  user?: string | undefined;
  text?: string | undefined;
  /** 発言の時刻（秒と 6 桁の小数の文字列）。 */
  ts: string;
  /** スレッドの親の時刻（スレッドの中の発言のとき）。 */
  threadTs?: string | undefined;
  /** どの知らせで届いたか。無ければ app_mention。`message` は発言の知らせ（F8・Issue #225）。 */
  via?: "message" | undefined;
  /** 発言の知らせの種類（Slack の subtype）。無ければ人が書いた新しい発言。 */
  subtype?: string | undefined;
}

/** 報告スレッドでないと覚えておくスレッドの数の上限（Receiver.notReportThreads）。 */
const NOT_REPORT_THREADS_MAX = 1000;

/** 受付の中で付ける印: メンションの無い報告スレッドの返信（F8・Issue #225・Q-R-050）。 */
type IncomingEvent = MentionEvent & { source?: "threadReply" };

/**
 * 発言の知らせのうち、新しい発言とする種類（subtype なし・ファイルつき・チャンネルにも送った・アプリ経由の `bot_message`。F8 の入出力）。
 * `bot_message` は発言した人のメンバー ID が付いていれば人の発言と同じく許可リストで見る（Q-S-082）。メンバー ID が無ければ bot の発言。
 */
const NEW_MESSAGE_SUBTYPES: ReadonlySet<string | undefined> = new Set([undefined, "file_share", "thread_broadcast", "bot_message"]);

export interface Logger {
  log(line: string): void;
}

/** 受け付けた依頼（スレッドの外の発言 1 件）。 */
export interface AcceptedRequest {
  readonly channel: ChannelSetting;
  readonly ts: string;
  readonly user: string;
  /** 課題の本文に書いた依頼文（メンションを除き、エスケープを戻し、@claude を変えた後）。 */
  readonly text: string;
  readonly state: RequestState;
  /** 課題（立てた後）。 */
  readonly issue: { readonly number: number; readonly url: string } | undefined;
  /**
   * 「課題 #N を作りました」（続きの依頼なら「課題 #N に続きの依頼を書きました」）がスレッドに届いたか。
   * 届いていなければ F3 が結果の返信に課題へのリンクを添える。
   */
  readonly createdNoticeDelivered: boolean;
  /** 続きの依頼（F4）なら、スレッドの親の時刻（返信はここに返す）。スレッドの外の依頼なら undefined。 */
  readonly threadTs?: string | undefined;
  /** 続きの依頼なら、bot が課題に付けた続きの依頼のコメントへのリンク（付けた後）。 */
  readonly followUpCommentUrl?: string | undefined;
  /** 報告スレッドの作業の前の指示（F8 の計画の修正・承認）なら、その頼み方（今の計画・承認した計画へのリンク）。 */
  readonly report?: ReportWork | undefined;
}

export interface AcceptHooks {
  /**
   * F4: 課題を立てたスレッドの記録（src/threads.ts）。課題を立てたら足し、bot を再起動した後もスレッドから課題を引く。
   * 無ければ、同じ起動で課題を立てたスレッドだけを引く。
   */
  threads?: Pick<ThreadIndex, "find" | "remember" | "findByIssue">;
  /**
   * F8: 報告スレッドと課題の紐づけの記録（src/report-threads.ts）。bot を再起動した後も紐づけを保つ。
   * 無ければ、紐づけをメモリにだけ持つ（起動し直すと消える）。
   */
  reportThreads?: ReportThreadsPort;
  /**
   * F2: 課題に書いた依頼（続きの依頼を含む）の対応を頼む。呼ぶ前に依頼は `対応中` になっている。
   * F2・F3 に渡すときは src/followup.ts の workItemFromRequest・resultItemFromRequest で写す（続きの依頼はスレッドの親に返す）。
   */
  startWork(request: AcceptedRequest): void | Promise<void>;
  /** 課題を立てて `課題に書いた` になった直後（「課題 #N を作りました」を返す前）。依頼の記録（F7・src/journal.ts）が使う。 */
  issueWritten?(request: AcceptedRequest): void | Promise<void>;
  /**
   * F5: 動いている依頼のほかに、このチャンネルの依頼を断る理由（止まっていない local の claude -p の実行）があれば、返す文。無ければ undefined。
   * await を挟まずに答える（断る判定を同時に届いた発言の順で決めるため）。src/limit.ts の Limiter.refusal が答える。
   */
  refusal?(channel: ChannelSetting): string | undefined;
  /** F9: 同時の依頼と順番待ち（API 接続モードの local のチャンネルだけ）。無ければ、同じチャンネルの依頼は 1 件ずつで、重なれば断る。 */
  parallel?: ParallelPort;
  /**
   * 受付が、課題に書いた後の依頼を自分で終わりの状態に進めたとき（F8 の承認が「計画が変わった」で `断った`、計画を読み直せずに `失敗した`）。
   * 依頼の記録（F7・src/journal.ts）から外すのに使う。
   */
  finished?(request: AcceptedRequest, state: RequestState): void;
}

/** F9 の口（src/queue.ts と src/start.ts）。 */
export interface ParallelPort {
  readonly queue: Pick<RequestQueue, "isFull" | "enter" | "leave" | "ahead" | "turn" | "pump">;
  applies(channel: ChannelSetting): boolean;
  /** その課題に止まっていない前の実行があれば、断る文。 */
  refusal(channel: ChannelSetting, issue: number): string | undefined;
  /** 順番待ちにした依頼を記録に残す（再起動の後に再開する）。 */
  waiting(request: AcceptedRequest): Promise<void>;
}

/** 再起動の後に再開する、順番待ちの依頼。 */
export interface WaitingRequest {
  readonly channel: ChannelSetting;
  readonly ts: string;
  readonly user: string;
  readonly issue: { readonly number: number; readonly url: string };
  readonly createdNoticeDelivered: boolean;
  readonly threadTs?: string | undefined;
  readonly followUpCommentUrl?: string | undefined;
  readonly report?: ReportWork | undefined;
}

/** 受付が使う、報告スレッドの紐づけの記録の口（src/report-threads.ts の ReportThreadIndex）。 */
export type ReportThreadsPort = Pick<ReportThreadIndex, "find" | "findByIssue" | "bind" | "addPlan" | "approve" | "startWork" | "unbind">;

/** 報告スレッドで、作業の前に承認とする言葉（指示文がこのどれかだけなら承認。Q-R-051）。 */
export const APPROVAL_WORDS: readonly string[] = ["OK", "この計画で進めて", "進めて", "お願いします"];

/** 承認の言葉と比べる前に、前後から除く空白と句読点（Q-R-051・Q-S-085・F8 の入出力）。 */
const APPROVAL_EDGE = /^[\s。、.,!?]$/u;

/**
 * 前後から除いてよい 1 字か。NFKC で上の 6 字（か空白）のどれか 1 字だけになる文字に限る（全角の `！` など）。
 * NFKC で 2 字以上になる文字（`…`→`...`・`‼`→`!!`）は除かない（Q-S-085）——だから NFKC の前に 1 字ずつ見る。
 */
function isApprovalEdge(ch: string): boolean {
  return APPROVAL_EDGE.test(ch.normalize("NFKC"));
}

function approvalKey(text: string): string {
  const chars = [...text];
  let start = 0;
  let end = chars.length;
  while (start < end && isApprovalEdge(chars[start]!)) start++;
  while (end > start && isApprovalEdge(chars[end - 1]!)) end--;
  return chars.slice(start, end).join("").normalize("NFKC").toLowerCase();
}

/**
 * 指示文が承認の言葉だけか（F8 の入出力・Q-R-051）。NFKC で正規化し、英字の大文字小文字を区別せず、
 * 前後の空白と句読点を除いた後に、承認の言葉のどれかとちょうど同じかで決める。「OK、ただし〜」は承認でない。
 */
export function isApproval(text: string): boolean {
  const key = approvalKey(text);
  return APPROVAL_WORDS.some((word) => approvalKey(word) === key);
}

/** handleMention が何をしたか（テストとログのため）。 */
export type MentionOutcome =
  | "通常返信の対象外"
  | "古い発言"
  | "入力が欠けた"
  | "同じ発言"
  | "チャンネルが設定に無い"
  | "許可リストに無い"
  | "拒否リストにある"
  | "正式メンバーでない"
  | "正式メンバーか確認できない"
  | "課題の無いスレッド"
  | "報告スレッドを受けないチャンネル"
  | "別のスレッドで扱っている"
  | "報告スレッドを読めなかった"
  | "計画の修正を書いた"
  | "承認を書いた"
  | "計画が変わった"
  | "続きの依頼を書いた"
  | "続きの依頼を書けなかった"
  | "依頼文が空"
  | "断った"
  | "課題を作れなかった"
  | "課題を立てた";

/** スレッドに返す文（共通「返す文」）。 */
export const REPLIES = {
  created: (n: number, url: string) => `課題 #${n} を作りました <${url}>`,
  refused: "前の依頼が動いています。終わってから、もう一度依頼してください",
  /** F9: すぐに始められない依頼の、受け付けたことの返信に続ける文。 */
  waiting: (ahead: number) => `順番待ちです。先に受け付けた依頼が ${ahead} 件あります。順番が来たら作業を始めます`,
  /** F9: 1 人の順番待ちの上限。 */
  tooManyWaiting: (limit: number) => `順番待ちの依頼が ${limit} 件あるので、受け付けませんでした。どれかの作業が始まってから、もう一度依頼してください`,
  empty: "依頼の内容を書いて、もう一度メンションしてください",
  noIssueThread: "スレッドの外で依頼してください",
  /** 許可リストの "*" で、依頼した人が正式メンバーかを確かめられなかった。 */
  memberUnknown: "依頼した人を確認できなかったので、作業を始めませんでした。時間をおいて、もう一度依頼してください",
  /** 課題を作れなかったとき（P-2）。パス・トークンを含めない。課題が無いのでリンクは無い。 */
  createFailed: "依頼を課題にできませんでした。`spin-slackbot check` で設定を確かめてから、もう一度依頼してください",
  /** 続きの依頼を受け付けた（F4）。 */
  followUpWritten(n: number, commentUrl: string, request: string): string {
    const characters = Array.from(request.trim());
    const preview = characters.slice(0, 600).join("").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const quoted = preview.split(/\r\n|\n|\r/).map((line) => `> ${line}`).join("\n");
    return `課題 #${n} に続きの依頼を書きました <${commentUrl}>\n\n追記した依頼\n${quoted}${characters.length > 600 ? "…" : ""}`;
  },
  /** 続きの依頼を課題に書けなかったとき（P-2・Q-S-059）。パス・トークンを含めない。課題へのリンクを添える。 */
  followUpFailed: (n: number, issueUrl: string) =>
    `続きの依頼を課題 #${n} に書けませんでした。\`spin-slackbot check\` で設定を確かめ、課題を確かめてから、もう一度依頼してください <${issueUrl}>`,
  /** F8: 課題がもう別のスレッドに紐づいている（決定表 23 行目）。リンクを取れなければリンクを付けない。 */
  elsewhere: (n: number, threadLink: string | undefined) =>
    threadLink === undefined ? `課題 #${n} は別のスレッドで扱っています` : `課題 #${n} は別のスレッドで扱っています <${threadLink}>`,
  /** F8: 実行の方法が cloud のチャンネルの報告スレッド（Q-S-073・Q-R-028）。 */
  noReportChannel: "このチャンネルでは報告スレッドの指示を受けません。実行の方法が local のチャンネルで使えます",
  /** F8: 親投稿・課題を読めなかったとき（P-2・Q-S-059）。パス・トークンを含めない。 */
  reportFailed:
    "報告スレッドの指示を受け付けられませんでした。`spin-slackbot check` で設定を確かめ、親投稿の課題を確かめてから、もう一度メンションしてください",
  /** F8: 計画の修正を受け付けた（決定表 18 行目）。 */
  planWritten: (n: number, commentUrl: string) => `課題 #${n} に計画の修正の依頼を書きました <${commentUrl}>`,
  /** F8: 承認を受け付けた（決定表 19 行目）。 */
  approved: (n: number, planUrl: string) => `課題 #${n} の計画で作業を始めます <${planUrl}>`,
  /** F8: 承認の後に計画が変わった（決定表 21 行目）。 */
  planChanged: (planUrl: string) =>
    `承認の後に計画が変わりました。計画を確かめて、もう一度承認の言葉（「OK」など）だけを返信してください <${planUrl}>`,
} as const;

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

/**
 * 本文が bot へのメンション（`<@bot の ID>` か `<@bot の ID|名前>`。大文字と小文字を区別しない）を含むか。
 * F8: 親投稿が bot へのメンションのスレッドは依頼のスレッドで、報告スレッドにしない（Q-S-076・Issue #227）。
 */
export function mentionsBot(raw: string, botUserId: string): boolean {
  return new RegExp(`<@${escapeRegExp(botUserId)}(?:\\|[^<>]*)?>`, "iu").test(raw);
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

/** 続きの依頼のコメントの本文: 依頼文と、その発言へのリンク（F4 の入出力）。 */
export function followUpBody(text: string, messageLink: string, requester?: string): string {
  return `${text}\n\n${requester === undefined ? "" : `依頼者: ${requester}\n\n`}Slack の発言: ${messageLink}\n`;
}

/** F8 の承認のコメントの本文: 指示文と、承認した計画へのリンクと、その発言へのリンク（F8 の入出力）。 */
export function approvalBody(text: string, planUrl: string, messageLink: string, requester?: string): string {
  return `${text}\n\n${requester === undefined ? "" : `依頼者: ${requester}\n\n`}承認した計画: ${planUrl}\n\nSlack の発言: ${messageLink}\n`;
}

/** Slack の発言の時刻（"1700000000.122999"）をマイクロ秒の整数にする。形が違えば undefined。 */
export function slackTsMicros(ts: string): bigint | undefined {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(ts);
  if (!m) return undefined;
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}

interface MutableRequest {
  channel: ChannelSetting;
  ts: string;
  user: string;
  text: string;
  state: RequestState;
  issue: { number: number; url: string } | undefined;
  createdNoticeDelivered: boolean;
  /** 課題を作れずに（続きの依頼なら、課題にコメントを付けられずに）`失敗した` で終わった（同じ発言が届いたら受け付け直す）。 */
  createFailed: boolean;
  threadTs?: string | undefined;
  followUpCommentUrl?: string | undefined;
  report?: ReportWork | undefined;
}

/** F8: 紐づけたばかりの報告スレッドの最初の指示（同じチャンネルを塞いだ仮の依頼と、紐づける前に読んだ今の計画）。 */
interface FirstInstruction {
  request: MutableRequest;
  plan: Plan;
}

/**
 * F1 の受け付け。1 つの bot（PC の形）に 1 つ作る。
 * 起動した時刻は作るときに 1 回だけ決め、Slack とつなぎ直しても変えない（F1 の「境界の細部」）。
 */
export class Receiver {
  private readonly startedMicros: bigint;
  /** 届いた発言の印（チャンネルの ID の小文字・発言の時刻）→ 受け付けた依頼（依頼でない発言は null）。 */
  private readonly seen = new Map<string, MutableRequest | null>();
  /**
   * 発言ごとに、どの知らせ（app_mention・message）で届いたか。メンションの付いた発言は 2 つの知らせで届くので、
   * 課題を作れなかった発言の受け付け直しは、同じ種類の知らせの送り直しだけにする（もう一方の知らせは同じ発言。F8-46）。
   */
  private readonly deliveries = new Map<string, Set<"app_mention" | "message">>();
  /**
   * 親投稿から報告スレッドでないと分かったスレッド（親投稿が bot へのメンション・課題へのリンクがちょうど 1 つでない）。
   * メンションの無い返信のたびに親投稿を読み直さない（Slack の読み取りの回数の制限）。起動し直すと忘れる。
   */
  private readonly notReportThreads = new Set<string>();
  private readonly all: MutableRequest[] = [];
  /** 正式メンバーの確認を待っている発言の列の末尾。確認を待つ発言の後に届いた発言は、先の発言の判定の後に決める。 */
  private admission: Promise<unknown> = Promise.resolve();
  private admissionsPending = 0;
  /** F8: 報告スレッドと課題の紐づけ。 */
  private readonly reportThreads: ReportThreadsPort;

  constructor(
    private readonly deps: Deps,
    private readonly settings: AcceptSettings,
    startedAt: Date,
    private readonly logger: Logger,
    private readonly hooks: AcceptHooks,
  ) {
    // ミリ秒より細かい桁は 0 とする。
    this.startedMicros = BigInt(startedAt.getTime()) * 1000n;
    this.reportThreads = hooks.reportThreads ?? ReportThreadIndex.inMemory(logger);
  }

  /** 受け付けた依頼の全部（届いた順）。 */
  requests(): readonly AcceptedRequest[] {
    return this.all;
  }

  /** F2・F3・F5 が依頼を終わりの状態に進める。終わりの状態からは戻さない。 */
  finish(request: AcceptedRequest, state: RequestState): void {
    const r = this.all.find((x) => x === request);
    if (r === undefined || TERMINAL_STATES.has(r.state) || !TERMINAL_STATES.has(state)) return;
    r.state = state;
  }

  /** 同じチャンネルに動いている依頼（終わりの状態でない依頼）があるか。 */
  busy(channelId: string): boolean {
    const id = channelId.toLowerCase();
    return this.all.some((r) => r.channel.id.toLowerCase() === id && !TERMINAL_STATES.has(r.state));
  }

  private log(line: string): void {
    this.logger.log(`受付: ${line}`);
  }

  private async reply(channel: string, threadTs: string, text: string): Promise<boolean> {
    try {
      await this.deps.slack.postMessage({ channel, text, threadTs });
      return true;
    } catch (error) {
      this.log(`スレッドに返せなかった: channel=${channel} thread=${threadTs}（${errorText(error)}）`);
      return false;
    }
  }

  /**
   * bot へのメンション 1 件を受け付ける。判定は await を挟まずに済ませ（同じ発言・動いている依頼の登録を含む）、
   * 同時に届いた発言でも、先に呼ばれたほうから順に決まる。許可リストの "*" で正式メンバーかを確かめる間は、後の発言も待たせて順を保つ。
   */
  async handleMention(incoming: MentionEvent): Promise<MentionOutcome> {
    try {
      return await this.receive(incoming);
    } finally {
      this.hooks.parallel?.queue.pump();
    }
  }

  private async receive(incoming: MentionEvent): Promise<MentionOutcome> {
    let event: IncomingEvent = incoming;
    if (event.via === "message") {
      // 発言の知らせ: 人が書いた新しい発言だけを見る。bot へのメンションを含めばメンションとして受け、
      // app_mention と同じ発言（チャンネルと時刻が同じ）は先に届いたほうだけが受ける（F8 の入出力・Issue #225）。
      if (!NEW_MESSAGE_SUBTYPES.has(event.subtype) || event.user === undefined || event.user === "") return "通常返信の対象外";
      if (event.user.toLowerCase() === this.settings.botUserId.toLowerCase()) return "通常返信の対象外";
      if (!mentionsBot(event.text ?? "", this.settings.botUserId)) {
        if (!this.ordinaryReplyTarget(event)) return "通常返信の対象外";
        event = { ...event, source: "threadReply" };
      }
    }
    const tsMicros = slackTsMicros(event.ts);
    if (tsMicros === undefined || event.channel === undefined || event.channel === "" || event.user === undefined || event.user === "") {
      this.log(`反応しない（チャンネルの ID か発言した人か時刻が取れない）: channel=${event.channel ?? "?"} user=${event.user ?? "?"} ts=${event.ts}`);
      return "入力が欠けた";
    }
    if (tsMicros < this.startedMicros) {
      this.log(`拾わない（起動した時刻より前の発言）: channel=${event.channel} ts=${event.ts}`);
      return "古い発言";
    }
    const key = `${event.channel.toLowerCase()}:${event.ts}`;
    const previous = this.seen.get(key);
    const delivery = event.via ?? "app_mention";
    const delivered = this.deliveries.get(key);
    const otherDelivery = delivered !== undefined && !delivered.has(delivery);
    if (delivered === undefined) this.deliveries.set(key, new Set([delivery]));
    else delivered.add(delivery);
    if (previous !== undefined && (otherDelivery || !(previous !== null && previous.createFailed))) {
      this.log(`同じ発言なので何も書かない: channel=${event.channel} ts=${event.ts}`);
      return "同じ発言";
    }
    this.seen.set(key, null);

    const channelId = event.channel.toLowerCase();
    const channel = this.settings.channels.find((c) => c.id.toLowerCase() === channelId);
    if (channel === undefined) {
      this.log(`反応しない（チャンネルが設定に無い）: channel=${event.channel} user=${event.user} ts=${event.ts}`);
      return "チャンネルが設定に無い";
    }
    const access = decideAccess(this.settings, event.user);
    if (access === "拒否リストにある" || access === "許可リストに無い") {
      this.log(`反応しない（${access}）: channel=${event.channel} user=${event.user} ts=${event.ts}`);
      return access;
    }
    if (access === "正式メンバーかを確かめる" || this.admissionsPending > 0) {
      const membership = await this.admit(access === "許可" ? undefined : event.user);
      if (membership === "正式メンバーでない") {
        this.log(`反応しない（許可リストが "*" で、正式メンバーでない）: channel=${event.channel} user=${event.user} ts=${event.ts}`);
        return "正式メンバーでない";
      }
      if (membership === "確認できない") {
        this.log(`作業を始めない（正式メンバーか確認できない）: channel=${event.channel} user=${event.user} ts=${event.ts}`);
        await this.reply(event.channel, event.threadTs ?? event.ts, REPLIES.memberUnknown);
        return "正式メンバーか確認できない";
      }
    }

    if (event.source === "threadReply" && event.threadTs !== undefined) {
      // bot が依頼から立てた課題のスレッドでは、メンションの無い返信は何もしない（決定表 25 行目・Q-R-050）。
      if (this.threadIssue(channel, event.threadTs) !== undefined || this.hasRequestRecord(channel, event.threadTs)) {
        this.log(`メンションの無い返信なので何もしない（bot が依頼から立てたスレッド）: channel=${event.channel} thread=${event.threadTs} ts=${event.ts}`);
        return "通常返信の対象外";
      }
      return this.acceptReportThread(event, event.channel, event.user, key, channel, event.threadTs);
    }

    const raw = event.text ?? "";
    if (event.threadTs !== undefined && event.threadTs !== event.ts) {
      const parent = this.threadIssue(channel, event.threadTs);
      if (parent !== undefined) {
        return this.acceptFollowUp(event, event.channel, event.user, key, channel, event.threadTs, parent);
      }
      if (this.hasRequestRecord(channel, event.threadTs)) {
        // 依頼の記録のあるスレッド（課題を作り終えていない・作れなかった・断った親、記録の作業のリポジトリが今の設定と違う親）は
        // F4 で受け、報告スレッドかどうかを見ない（F8・F1-28）。親投稿を読まない。
        this.log(`課題の無いスレッド: channel=${event.channel} thread=${event.threadTs} ts=${event.ts}`);
        await this.reply(event.channel, event.threadTs, REPLIES.noIssueThread);
        return "課題の無いスレッド";
      }
      return this.acceptReportThread(event, event.channel, event.user, key, channel, event.threadTs);
    }

    const text = requestText(raw, this.settings.botUserId);
    if (isBlank(text)) {
      this.log(`依頼文が空: channel=${event.channel} ts=${event.ts}`);
      await this.reply(event.channel, event.ts, REPLIES.empty);
      return "依頼文が空";
    }

    const request: MutableRequest = {
      channel,
      ts: event.ts,
      user: event.user,
      text,
      state: "受け付けた",
      issue: undefined,
      createdNoticeDelivered: false,
      createFailed: false,
    };
    const blocked = this.enterOrRefuse(request);
    if (blocked !== undefined) {
      request.state = "断った";
      this.all.push(request);
      this.seen.set(key, request);
      this.log(`断った（${blocked.why}）: channel=${event.channel} ts=${event.ts}`);
      await this.reply(event.channel, event.ts, blocked.reply);
      return "断った";
    }
    this.all.push(request);
    this.seen.set(key, request);
    this.log(`受け付けた: channel=${event.channel} user=${event.user} ts=${event.ts}`);

    const issue = await this.createIssue(request);
    if (issue === undefined) {
      request.state = "失敗した";
      request.createFailed = true;
      await this.reply(event.channel, event.ts, REPLIES.createFailed);
      return "課題を作れなかった";
    }
    request.issue = issue;
    request.state = "課題に書いた";
    this.log(`課題を立てた: channel=${event.channel} ts=${event.ts} repo=${channel.repo} issue=#${issue.number}`);
    await this.rememberThread(request, issue);
    if (this.hooks.issueWritten !== undefined) {
      try {
        await this.hooks.issueWritten(request);
      } catch (error) {
        this.log(`課題に書いた口が投げた: channel=${event.channel} ts=${event.ts}（${errorText(error)}）`);
      }
    }
    request.createdNoticeDelivered = await this.reply(event.channel, event.ts, this.withWaiting(request, REPLIES.created(issue.number, issue.url)));
    await this.begin(request, undefined);
    return "課題を立てた";
  }

  /** 受け付けられない依頼なら、その理由と返す文。受け付けるなら F9 の列に足して undefined。await を挟まない。 */
  private enterOrRefuse(request: MutableRequest): { why: string; reply: string } | undefined {
    const { channel } = request;
    const parallel = this.hooks.parallel;
    if (parallel?.applies(channel) !== true) {
      if (this.busy(channel.id)) return { why: "同じチャンネルに動いている依頼がある", reply: REPLIES.refused };
      // F5（#35）の口: 止まっていない local の claude -p の実行があれば断る（Q-S-047・Q-S-049・F7-11）。
      const refusal = this.hooks.refusal?.(channel);
      return refusal === undefined ? undefined : { why: "同じチャンネルに止まっていない実行がある", reply: refusal };
    }
    const refusal = request.issue === undefined ? undefined : parallel.refusal(channel, request.issue.number);
    if (refusal !== undefined) return { why: "同じ課題に止まっていない実行がある", reply: refusal };
    if (parallel.queue.isFull(request.user)) return { why: "この人の順番待ちが上限に達している", reply: REPLIES.tooManyWaiting(MAX_WAITING_PER_USER) };
    parallel.queue.enter(request);
    return undefined;
  }

  /** 受け付けたことの返信に、順番待ちなら前の件数を続ける。 */
  private withWaiting(request: MutableRequest, notice: string): string {
    const ahead = this.hooks.parallel?.queue.ahead(request);
    return ahead === undefined ? notice : `${notice}\n\n${REPLIES.waiting(ahead)}`;
  }

  /** F9 の順番を待つ。始めてよければ true。待たない依頼では呼ばない。 */
  private async takeTurn(request: MutableRequest, parallel: ParallelPort): Promise<boolean> {
    if (parallel.queue.ahead(request) !== undefined) {
      request.state = "順番待ち";
      this.log(`順番待ち: channel=${request.channel.id} ts=${request.ts} issue=#${request.issue?.number ?? "?"}`);
      await parallel.waiting(request);
    }
    if (!(await parallel.queue.turn(request)) || TERMINAL_STATES.has(request.state)) return false;
    request.state = "課題に書いた";
    return true;
  }

  /**
   * 課題に書いた依頼の対応を頼む。F9 の依頼は順番を待ってから頼む。
   * approved は、F8 の承認なら承認した計画——起動の直前に今の計画を読み直し、違えば起動しない（決定表 21 行目）。
   */
  private async begin(request: MutableRequest, approved: Plan | undefined): Promise<"頼んだ" | "頼まない" | "計画が変わった" | "計画を読めない"> {
    const { channel, threadTs, issue } = request;
    const where = `channel=${channel.id} ts=${request.ts}${threadTs === undefined ? "" : ` thread=${threadTs}`}`;
    const parallel = this.hooks.parallel;
    if (parallel?.applies(channel) === true && !TERMINAL_STATES.has(request.state) && !(await this.takeTurn(request, parallel))) {
      this.log(`対応を頼まない（依頼は ${request.state}）: ${where}`);
      return "頼まない";
    }
    if (request.state !== "課題に書いた") {
      // 返信を待つ間に終わりの状態に入った（bot が止まりはじめて打ち切った、など）。対応を頼まない。
      this.log(`対応を頼まない（依頼は既に ${request.state}）: ${where}`);
      return "頼まない";
    }
    if (approved !== undefined && threadTs !== undefined && issue !== undefined) {
      const now = await this.readPlan(channel.id, threadTs, channel.repo, issue);
      if ((request.state as RequestState) !== "課題に書いた") {
        this.log(`対応を頼まない（依頼は既に ${request.state}）: ${where}`);
        return "頼まない";
      }
      if (typeof now === "string") {
        // 課題を読めない: 失敗はスレッドにだけ返す（F8 の「エラー」）。課題に書いた後なので、同じ発言が届き直しても受け付け直さない。
        this.endWritten(request, "失敗した");
        this.log(`起動の直前に今の計画を読めない: ${where}（${now}）`);
        await this.reply(channel.id, threadTs, REPLIES.reportFailed);
        return "計画を読めない";
      }
      // 違うとは、別のコメントになった・承認した計画の中身が 1 文字でも変わった・課題の本文が変わった（F8 の入出力・決定表 21 行目）。
      if (now.url !== approved.url || now.body !== approved.body || now.issueBody !== approved.issueBody) {
        this.endWritten(request, "断った");
        this.log(`承認の後に計画が変わったので起動しない: ${where} approved=${approved.url} now=${now.url}`);
        await this.reply(channel.id, threadTs, REPLIES.planChanged(now.url));
        return "計画が変わった";
      }
      // 承認で Claude Code を起動しようとする: 作業の後に進める。起動できたか・止まり方・結果のコメントの有無では戻さない（F8 の状態遷移・Q-S-089）。
      this.reportThreads.startWork(channel.id, threadTs);
    }
    request.state = "対応中";
    try {
      await this.hooks.startWork(request);
    } catch (error) {
      this.log(`対応を頼む口が投げた: ${where}（${errorText(error)}）`);
    }
    return "頼んだ";
  }

  /** F9: 前の bot が止まったときに順番待ちだった依頼を、受け付けた順に列へ戻す。返した関数を呼ぶと、順番が来たものから始める。 */
  resume(saved: readonly WaitingRequest[]): () => void {
    const requests = saved.map((w): MutableRequest => ({ ...w, text: "", state: "順番待ち", createFailed: false }));
    for (const request of requests) {
      this.all.push(request);
      this.seen.set(`${request.channel.id.toLowerCase()}:${request.ts}`, request);
      this.hooks.parallel?.queue.enter(request);
    }
    return () => {
      for (const request of requests) {
        const approved = request.report?.kind === "承認" ? this.approvedPlan(request) : undefined;
        this.log(`順番待ちを再開した: channel=${request.channel.id} ts=${request.ts} issue=#${request.issue?.number ?? "?"}`);
        this.begin(request, approved).catch((error: unknown) => this.log(`順番待ちを再開できなかった: channel=${request.channel.id} ts=${request.ts}（${errorText(error)}）`));
      }
    };
  }

  /** 記録に残した承認した計画。別の計画に置き換わっていれば、中身の比べで必ず「計画が変わった」になる形で返す。 */
  private approvedPlan(request: MutableRequest): Plan {
    const url = request.report?.planUrl ?? "";
    const plan = this.reportThreads.find(request.channel.id, request.threadTs ?? "")?.approved;
    return plan?.url === url ? plan : { url, body: "" };
  }

  /** 列の順を保って、userId が正式メンバーかを確かめる（undefined なら順だけを待つ）。 */
  private async admit(userId: string | undefined): Promise<Membership> {
    const check = userId === undefined ? Promise.resolve<Membership>("正式メンバー") : this.checkMembership(userId);
    const turn = Promise.all([this.admission, check]);
    this.admission = turn;
    this.admissionsPending += 1;
    const [, membership] = await turn;
    this.admissionsPending -= 1;
    return membership;
  }

  private async checkMembership(userId: string): Promise<Membership> {
    try {
      return membershipOf(await this.deps.slack.userInfo(userId), userId, this.settings.teamId);
    } catch (error) {
      this.log(`users.info で確かめられなかった: user=${userId}（${errorText(error)}）`);
      return "確認できない";
    }
  }

  /**
   * スレッドに対応する課題（この bot が立てた課題だけ。F1 の「境界値」・Q-S-041）。await を挟まずに決める。
   * 同じ起動で届いたスレッドの親は、メモリの中の依頼で決める——課題を作り終えていない（`受け付けた`）・作れなかった・断った親のスレッドは、
   * 課題の無いスレッドである（F1-28）。同じ起動で届いていない親（bot を再起動した後）は、スレッドの記録から引く（F4 の「再起動」・F4-4）。
   */
  private threadIssue(channel: ChannelSetting, threadTs: string): { repo: string; issue: { number: number; url: string } } | undefined {
    const parent = this.seen.get(`${channel.id.toLowerCase()}:${threadTs}`);
    if (parent !== undefined) {
      if (parent === null || parent.issue === undefined || parent.threadTs !== undefined) return undefined;
      return { repo: parent.channel.repo, issue: parent.issue };
    }
    const recorded = this.hooks.threads?.find(channel.id, threadTs);
    if (recorded === undefined) return undefined;
    if (recorded.repo.toLowerCase() !== channel.repo.toLowerCase()) {
      // 課題を立てた後に channels.yml の作業のリポジトリを書き換えた（Q-D-051 の推奨 A）。
      this.log(`課題の無いスレッドとして扱う（記録の作業のリポジトリ ${recorded.repo} が今の設定 ${channel.repo} と違う）: channel=${channel.id} thread=${threadTs}`);
      return undefined;
    }
    return { repo: recorded.repo, issue: { number: recorded.issue.number, url: recorded.issue.url } };
  }

  /**
   * スレッドの親に依頼の記録があるか（同じ起動で受け付けた依頼か、スレッドの記録）。await を挟まずに決める。
   * 依頼でなかった発言の印（null）は記録に数えない。
   */
  private hasRequestRecord(channel: ChannelSetting, threadTs: string): boolean {
    const parent = this.seen.get(`${channel.id.toLowerCase()}:${threadTs}`);
    if (parent !== undefined && parent !== null) return true;
    return this.hooks.threads?.find(channel.id, threadTs) !== undefined;
  }

  /** 課題を立てたスレッドを記録に足す（再起動の後に F4 が引く）。書けなくても続ける。 */
  private async rememberThread(request: MutableRequest, issue: { number: number; url: string }): Promise<void> {
    if (this.hooks.threads === undefined) return;
    try {
      await this.hooks.threads.remember({ channel: request.channel.id, ts: request.ts, repo: request.channel.repo, issue });
    } catch (error) {
      this.log(`スレッドの記録に書けなかった: channel=${request.channel.id} ts=${request.ts}（${errorText(error)}）`);
    }
  }

  /**
   * F8: 依頼の記録の無いスレッドの中のメンション。報告スレッドなら課題に紐づけ、指示を acceptReportInstruction に渡す。
   * - 紐づいたスレッドは、紐づけた課題のリポジトリが今の設定と同じときだけ報告スレッドとし、親投稿を読み直さない（違えば課題の無いスレッド。F8 の「再起動」）。
   * - 紐づいていないスレッドは、親投稿を読み、親投稿が bot へのメンションでなく（Q-S-076）、本文にチャンネルの作業のリポジトリの課題へのリンクが
   *   ちょうど 1 つのときだけ報告スレッドとする（Q-R-044・Q-S-075）。親投稿を読む権限が無い（missing_scope）なら、失敗にせず課題の無いスレッドとする（Q-S-074）。
   * - 実行の方法が cloud のチャンネルでは紐づけず、課題に書かずに「報告スレッドを受けないチャンネル」を返す（Q-S-073・Q-R-028）。
   * - 課題がもう別のスレッド（ほかの報告スレッドか、bot が立てた課題のスレッド）にあれば、何もせず「別のスレッドで扱っている」を返す（決定表 23 行目）。
   * - 指示文が空なら課題に書かずに「依頼文が空」を返し、紐づけない。
   * - 紐づいていないスレッドの最初の指示は、親投稿を読む前（await の前）に、同じチャンネルの動いている依頼かを決め、
   *   動いている依頼が無ければ仮の依頼（`受け付けた`）を登録して同じチャンネルを塞ぐ——先に届いた指示が先に受け付けられる（Q-R-036・F8 の「入力の順が崩れる」）。
   *   報告スレッドでないと分かったら（読む権限が無い、親投稿が bot へのメンション、リンクが 0 個・2 個以上、cloud、別のスレッド、指示文が空）仮の依頼を外す。
   *   動いている依頼があったなら、報告スレッドと分かった後に、課題に書かず紐づけずに断る（紐づけは受け付けたときに記録する）。
   * - 紐づける前に今の計画（課題の本文とコメント）を読み、親投稿・課題を読めなければ紐づけずに `失敗した` にして、スレッドにだけ返す（F8 の「エラー」）。
   * - 読む間に bot が止まりはじめても、読み終えて受け付ける（課題に書く）。止める処理は課題に書くのを待ち、書けた指示を `打ち切った` にする
   *   ——続きの依頼を課題に書いている途中で止めたとき（F7-22）と同じ形（Q-D-108・#229）。仮の依頼は課題を持たないので、止める処理が読む間に打ち切ることは無い。
   * 紐づけ（同じ課題を先に紐づけたスレッドに決まる）は await を挟まずに決める。
   */
  /**
   * メンションの無い発言を報告スレッドの返信として見るか（決定表 25 行目）。スレッドの中・設定にある local のチャンネル・許可リストの人だけ。
   * 許可リストに "*" のある bot では、誰の返信もメンションが要る（決定表 26 行目）。
   * ほかは何も書かず、ログにも残さない（チャンネルの普段の発言ごとに行を足さない）。
   */
  private ordinaryReplyTarget(event: MentionEvent): boolean {
    if (event.threadTs === undefined || event.threadTs === event.ts || event.channel === undefined) return false;
    const channelId = event.channel.toLowerCase();
    const channel = this.settings.channels.find((c) => c.id.toLowerCase() === channelId);
    if (channel === undefined || channel.mode !== "local") return false;
    return !allowsEveryone(this.settings.allowedUsers) && decideAccess(this.settings, event.user ?? "") === "許可";
  }

  private async acceptReportThread(
    event: IncomingEvent,
    slackChannel: string,
    user: string,
    key: string,
    channel: ChannelSetting,
    threadTs: string,
  ): Promise<MentionOutcome> {
    const where = `channel=${slackChannel} thread=${threadTs} ts=${event.ts}`;
    const text = requestText(event.text ?? "", this.settings.botUserId);
    const bound = this.reportThreads.find(channel.id, threadTs);
    if (bound !== undefined) {
      if (bound.repo.toLowerCase() !== channel.repo.toLowerCase()) {
        this.log(`課題の無いスレッド（紐づけた課題の作業のリポジトリ ${bound.repo} が今の設定 ${channel.repo} と違う）: ${where}`);
        if (event.source === "threadReply") return "通常返信の対象外";
        await this.reply(slackChannel, threadTs, REPLIES.noIssueThread);
        return "課題の無いスレッド";
      }
      if (channel.mode !== "local") {
        this.log(`報告スレッドを受けないチャンネル（実行の方法が ${channel.mode}）: ${where} issue=#${bound.issue.number}`);
        await this.reply(slackChannel, threadTs, REPLIES.noReportChannel);
        return "報告スレッドを受けないチャンネル";
      }
      if (isBlank(text)) {
        this.log(`依頼文が空（報告スレッド）: ${where}`);
        await this.reply(slackChannel, threadTs, REPLIES.empty);
        return "依頼文が空";
      }
      return this.acceptReportInstruction(event, slackChannel, user, key, channel, bound, text);
    }

    const threadKey = `${channel.id.toLowerCase()}:${threadTs}`;
    if (event.source === "threadReply" && this.notReportThreads.has(threadKey)) {
      this.log(`メンションの無い返信なので何もしない（報告スレッドでないと分かっているスレッド）: ${where}`);
      return "通常返信の対象外";
    }
    // 紐づいていないスレッド: 動いている依頼かを決めて同じチャンネルを塞ぐ（await を挟まない）。
    // メンションの付いた指示は親投稿を読む前に塞ぐ。メンションの無い返信は雑談のことが多いので、
    // 親投稿から報告スレッドと分かってから塞ぐ（雑談の返信で、読む間に届いた依頼を断らない）。
    let blocked: { why: string; reply: string } | undefined;
    let slot: MutableRequest | undefined;
    const reserve = (): void => {
      const request: MutableRequest = {
        channel,
        ts: event.ts,
        user,
        text,
        state: "受け付けた",
        issue: undefined,
        createdNoticeDelivered: false,
        createFailed: false,
        threadTs,
        followUpCommentUrl: undefined,
      };
      blocked = this.enterOrRefuse(request);
      if (blocked !== undefined) return;
      slot = request;
      this.all.push(slot);
    };
    if (event.source !== "threadReply") reserve();
    const release = (): void => {
      if (slot === undefined) return;
      const i = this.all.indexOf(slot);
      if (i >= 0) this.all.splice(i, 1);
      this.hooks.parallel?.queue.leave(slot);
      slot = undefined;
    };
    const noIssue = async (why: string): Promise<MentionOutcome> => {
      release();
      this.log(`課題の無いスレッド（${why}）: ${where}`);
      if (event.source === "threadReply") return "通常返信の対象外";
      await this.reply(slackChannel, threadTs, REPLIES.noIssueThread);
      return "課題の無いスレッド";
    };
    const fail = async (why: string): Promise<MentionOutcome> => {
      const request: MutableRequest = slot ?? {
        channel,
        ts: event.ts,
        user,
        text,
        state: "失敗した",
        issue: undefined,
        createdNoticeDelivered: false,
        createFailed: true,
        threadTs,
      };
      if (slot === undefined) this.all.push(request);
      request.state = "失敗した";
      // 紐づける前の失敗なので、同じ発言が届き直したら受け付け直す（次の指示で読み直す。F8 の「エラー」）。
      request.createFailed = true;
      slot = undefined;
      this.seen.set(key, request);
      this.log(`報告スレッドの指示を受け付けられなかった（${why}）: ${where}`);
      await this.reply(slackChannel, threadTs, REPLIES.reportFailed);
      return "報告スレッドを読めなかった";
    };
    let parentText: string;
    try {
      parentText = (await this.deps.slack.readMessage(channel.id, threadTs)).text;
    } catch (error) {
      if (error instanceof SlackApiError && error.error === "missing_scope") {
        // 権限を足していないアプリでは報告スレッドでないとし、失敗にしない（Q-S-074）。
        return noIssue("親投稿を読む権限が無い（missing_scope）。報告スレッドを使うなら Slack のアプリに channels:history・groups:history を足す");
      }
      if (event.source === "threadReply") {
        release();
        this.log(`通常返信の親投稿を取得できない: ${where}（${errorText(error)}）`);
        this.seen.delete(key);
        return "通常返信の対象外";
      }
      return fail(`親投稿を読めない。${errorText(error)}`);
    }
    // 親投稿が bot へのメンションのスレッドは、その依頼が断られた・失敗した・まだ課題を作り終えていなくても、
    // 依頼文に課題のリンクがあっても報告スレッドにしない——親投稿だけで決まるので、起動し直しても同じ（Q-S-076・Issue #227）。
    if (mentionsBot(parentText, this.settings.botUserId)) {
      this.rememberNotReport(threadKey);
      return noIssue("親投稿が bot へのメンション（依頼のスレッド）");
    }
    const links = issueLinks(parentText, channel.repo);
    if (links.length !== 1) {
      this.rememberNotReport(threadKey);
      return noIssue(`親投稿の ${channel.repo} の課題へのリンクが ${links.length} 個`);
    }
    const n = links[0] as number;
    const target = { repo: channel.repo, issue: { number: n, url: issueUrl(channel.repo, n) } };

    if (channel.mode !== "local") {
      release();
      this.log(`報告スレッドを受けないチャンネル（実行の方法が ${channel.mode}）: ${where} issue=#${target.issue.number}`);
      await this.reply(slackChannel, threadTs, REPLIES.noReportChannel);
      return "報告スレッドを受けないチャンネル";
    }
    const other = this.otherThread(channel, threadTs, target.repo, target.issue.number);
    if (other !== undefined) {
      release();
      if (event.source === "threadReply") return this.quietElsewhere(where, target.issue.number);
      return this.replyElsewhere(slackChannel, threadTs, where, target.issue.number, other);
    }
    // メンションの無い返信は、報告スレッドと分かったここで同じチャンネルを塞ぐ（読む間に届いた依頼は断っていない）。
    if (event.source === "threadReply") reserve();
    if (isBlank(text)) {
      release();
      this.log(`依頼文が空（報告スレッド）: ${where}`);
      await this.reply(slackChannel, threadTs, REPLIES.empty);
      return "依頼文が空";
    }
    const parallel = this.hooks.parallel;
    const notStopped = slot !== undefined && parallel?.applies(channel) === true ? parallel.refusal(channel, target.issue.number) : undefined;
    if (notStopped !== undefined) {
      release();
      blocked = { why: "同じ課題に止まっていない実行がある", reply: notStopped };
    }
    if (blocked !== undefined || slot === undefined) {
      // 受け付けていないので紐づけない（紐づけは最初の指示を受け付けたときに記録する）。課題に書かない（決定表 20 行目）。
      const request: MutableRequest = {
        channel,
        ts: event.ts,
        user,
        text,
        state: "断った",
        issue: { number: target.issue.number, url: target.issue.url },
        createdNoticeDelivered: false,
        createFailed: false,
        threadTs,
      };
      this.all.push(request);
      this.seen.set(key, request);
      this.log(`断った（${blocked?.why ?? "受け付けられない"}。報告スレッドの最初の指示・紐づけない）: ${where}`);
      await this.reply(slackChannel, threadTs, blocked?.reply ?? REPLIES.refused);
      return "断った";
    }

    // 紐づける前に今の計画を読む（まだ計画のコメントは無いので課題の本文）。読めなければ紐づけない（F8 の「エラー」）。
    const plan = await this.readPlan(channel.id, threadTs, target.repo, target.issue);
    if (typeof plan === "string") return fail(`課題 ${target.repo}#${target.issue.number} を読めない。${plan}`);
    // 読む間に、ほかのスレッドが同じ課題に紐づいたかもしれない。紐づけの判定と記録は await を挟まない。
    const result = this.reportThreads.bind({ channel: channel.id, ts: threadTs, repo: target.repo, issue: target.issue });
    if (!result.bound) {
      release();
      if (event.source === "threadReply") return this.quietElsewhere(where, target.issue.number);
      return this.replyElsewhere(slackChannel, threadTs, where, target.issue.number, { channel: result.other.channel, ts: result.other.ts });
    }
    const binding = this.reportThreads.find(channel.id, threadTs);
    if (binding === undefined) return fail("紐づけを記録できない");
    this.log(`報告スレッドを課題に紐づけた: ${where} repo=${target.repo} issue=#${target.issue.number}`);
    return this.acceptReportInstruction(event, slackChannel, user, key, channel, binding, text, { request: slot, plan });
  }

  /**
   * F8: 紐づいた報告スレッドの指示（指示文は空でない）。承認の言葉だけなら作業の前でも後でも承認（今の計画を最初から頼む）、
   * ほかは作業の前なら計画の修正、作業の後なら続きの依頼（決定表 18・19・22 行目・Q-S-089）。
   * どれも F4 の続きの依頼と同じ状態を進み、同じチャンネルの動いている依頼に数える（Q-R-036）。
   */
  private async acceptReportInstruction(
    event: MentionEvent,
    slackChannel: string,
    user: string,
    key: string,
    channel: ChannelSetting,
    binding: ReportThread,
    text: string,
    /** 紐づけたばかりの最初の指示: 同じチャンネルを塞いだ仮の依頼と、紐づける前に読んだ今の計画。 */
    first?: FirstInstruction,
  ): Promise<MentionOutcome> {
    const parent = { repo: binding.repo, issue: { number: binding.issue.number, url: binding.issue.url } };
    if (isApproval(text)) return this.acceptFollowUp(event, slackChannel, user, key, channel, binding.ts, parent, "承認", first);
    if (binding.phase === "作業の後") {
      this.log(`報告スレッドの作業の後の、承認の言葉だけでない指示なので、続きの依頼として受ける: channel=${slackChannel} thread=${binding.ts} ts=${event.ts}`);
      return this.acceptFollowUp(event, slackChannel, user, key, channel, binding.ts, parent);
    }
    return this.acceptFollowUp(event, slackChannel, user, key, channel, binding.ts, parent, "計画の修正", first);
  }

  /**
   * F8: 結果のコメントを見つけたとき（F3 が `結果を返した` にしたとき）。計画の修正の依頼の結果のコメントが計画の目印を含めば、
   * 計画のコメントとして紐づけの記録に足す（今の計画になる）。質問のコメント（目印なし）は今の計画を変えない。
   */
  reportResult(request: AcceptedRequest, comment: { url: string; body: string }): void {
    if (request.report?.kind !== "計画の修正" || request.threadTs === undefined) return;
    const where = `channel=${request.channel.id} thread=${request.threadTs} ts=${request.ts} comment=${comment.url}`;
    if (!hasPlanMarker(comment.body)) {
      this.log(`計画の修正の結果に計画の目印が無いので、今の計画を変えない: ${where}`);
      return;
    }
    this.reportThreads.addPlan(request.channel.id, request.threadTs, comment.url);
    this.log(`計画のコメントを今の計画にした: ${where}`);
  }

  /**
   * F8: 今の計画を読む（計画の目印つきの最も新しい計画のコメント、無ければ課題の本文。Q-R-031）。
   * 計画のコメントは紐づけの記録に足したもののうち、課題にまだあるもの。課題の本文も添える（承認の後に課題の本文が変わったかを比べる）。
   * 読めなければ理由を返す。
   */
  private async readPlan(channelId: string, threadTs: string, repo: string, issue: { number: number; url: string }): Promise<Plan | string> {
    let result;
    try {
      result = await this.deps.github.gh(["issue", "view", String(issue.number), "--repo", repo, "--json", "body,comments"]);
    } catch (error) {
      return `gh を走らせられない（${errorText(error)}）`;
    }
    if (result.code !== 0) return `gh が ${result.code} で終わった（${oneLine(result.stderr)}）`;
    let parsed: { body?: unknown; comments?: unknown };
    try {
      parsed = JSON.parse(result.stdout) as { body?: unknown; comments?: unknown };
    } catch {
      return "gh の出力の形が違う";
    }
    if (typeof parsed !== "object" || parsed === null || typeof parsed.body !== "string" || !Array.isArray(parsed.comments)) return "gh の出力の形が違う";
    const comments = parsed.comments.filter(
      (c: unknown): c is { url: string; body: string } =>
        typeof c === "object" && c !== null && typeof (c as { url?: unknown }).url === "string" && typeof (c as { body?: unknown }).body === "string",
    );
    const plans = this.reportThreads.find(channelId, threadTs)?.plans ?? [];
    for (const url of [...plans].reverse()) {
      const c = comments.find((x) => x.url === url);
      if (c !== undefined) return { url, body: c.body, issueBody: parsed.body };
    }
    return { url: issue.url, body: parsed.body, issueBody: parsed.body };
  }

  /**
   * その課題を扱っている、このスレッドでないスレッド（ほかの報告スレッドか、bot が立てた課題のスレッド。Q-R-045）。await を挟まずに決める。
   */
  private otherThread(channel: ChannelSetting, threadTs: string, repo: string, n: number): { channel: string; ts: string } | undefined {
    const self = `${channel.id.toLowerCase()}:${threadTs}`;
    const isOther = (c: string, ts: string) => `${c.toLowerCase()}:${ts}` !== self;
    const report = this.reportThreads.findByIssue(repo, n);
    if (report !== undefined && isOther(report.channel, report.ts)) return { channel: report.channel, ts: report.ts };
    const want = repo.toLowerCase();
    const own = this.all.find((r) => r.threadTs === undefined && r.issue?.number === n && r.channel.repo.toLowerCase() === want);
    if (own !== undefined && isOther(own.channel.id, own.ts)) return { channel: own.channel.id, ts: own.ts };
    const recorded = this.hooks.threads?.findByIssue(repo, n);
    if (recorded !== undefined && isOther(recorded.channel, recorded.ts)) return { channel: recorded.channel, ts: recorded.ts };
    return undefined;
  }

  /** 何もせず「別のスレッドで扱っている」を返す（決定表 23 行目）。そのスレッドへのリンクを取れなければ、リンクを付けずに返す。 */
  /** 報告スレッドでないと分かったスレッドを覚える（多くなりすぎたら古いものから忘れる）。 */
  private rememberNotReport(threadKey: string): void {
    this.notReportThreads.add(threadKey);
    if (this.notReportThreads.size > NOT_REPORT_THREADS_MAX) {
      const oldest = this.notReportThreads.values().next().value;
      if (oldest !== undefined) this.notReportThreads.delete(oldest);
    }
  }

  /** メンションの無い返信で、課題が別のスレッドに紐づいていた: 何も書かない（決定表 25 行目）。 */
  private quietElsewhere(where: string, n: number): MentionOutcome {
    this.log(`メンションの無い返信なので何もしない（課題 #${n} は別のスレッドで扱っている）: ${where}`);
    return "通常返信の対象外";
  }

  private async replyElsewhere(slackChannel: string, threadTs: string, where: string, n: number, other: { channel: string; ts: string }): Promise<MentionOutcome> {
    let link: string | undefined;
    try {
      link = await this.deps.slack.permalink(other.channel, other.ts);
    } catch (error) {
      this.log(`別のスレッドへのリンクを取れない: channel=${other.channel} ts=${other.ts}（${errorText(error)}）`);
    }
    this.log(`別のスレッドで扱っている: ${where} issue=#${n} other=${other.channel}:${other.ts}`);
    await this.reply(slackChannel, threadTs, REPLIES.elsewhere(n, link));
    return "別のスレッドで扱っている";
  }

  /**
   * F4: 課題のあるスレッドの中のメンションを、続きの依頼として受け付ける。
   * 依頼文が空なら「依頼文が空」、同じチャンネルに動いている依頼があれば断り、無ければ課題にコメントを付けてスレッドに返し、対応を頼む。
   * 判定と登録（同じ発言の印・動いている依頼）は await を挟まずに済ませ、同時に届いた発言でも先に呼ばれたほうから順に決まる（F4-12）。
   * スレッドへの返信は、スレッドの親に返す。
   */
  private async acceptFollowUp(
    event: MentionEvent,
    slackChannel: string,
    user: string,
    key: string,
    channel: ChannelSetting,
    threadTs: string,
    parent: { repo: string; issue: { number: number; url: string } },
    /** F8: 報告スレッドの作業の前の指示なら、計画の修正か承認。 */
    report?: ReportWork["kind"],
    /** F8: 紐づけたばかりの最初の指示なら、受け付けを済ませた仮の依頼と、受け付けた時点の今の計画。 */
    first?: FirstInstruction,
  ): Promise<MentionOutcome> {
    const where = `channel=${slackChannel} thread=${threadTs} ts=${event.ts}${report === undefined ? "" : ` 報告スレッドの${report}`}`;
    const text = requestText(event.text ?? "", this.settings.botUserId);
    if (isBlank(text)) {
      this.log(`依頼文が空（続きの依頼）: ${where}`);
      await this.reply(slackChannel, threadTs, REPLIES.empty);
      return "依頼文が空";
    }

    if (first !== undefined) {
      // 最初の指示は、親投稿を読む前に動いている依頼の判定と登録を済ませている（acceptReportThread）。
      const request = first.request;
      request.issue = { number: parent.issue.number, url: parent.issue.url };
      this.seen.set(key, request);
      this.log(`続きの依頼を受け付けた: ${where} user=${user} repo=${parent.repo} issue=#${parent.issue.number}`);
      return this.writeFollowUp(request, slackChannel, channel, threadTs, parent, where, report, first.plan, true);
    }
    const request: MutableRequest = {
      channel,
      ts: event.ts,
      user,
      text,
      state: "受け付けた",
      issue: { number: parent.issue.number, url: parent.issue.url },
      createdNoticeDelivered: false,
      createFailed: false,
      threadTs,
      followUpCommentUrl: undefined,
    };
    const blocked = this.enterOrRefuse(request);
    if (blocked !== undefined) {
      request.state = "断った";
      this.all.push(request);
      this.seen.set(key, request);
      this.log(`断った（${blocked.why}。続きの依頼）: ${where}`);
      await this.reply(slackChannel, threadTs, blocked.reply);
      return "断った";
    }
    this.all.push(request);
    this.seen.set(key, request);
    this.log(`続きの依頼を受け付けた: ${where} user=${user} repo=${parent.repo} issue=#${parent.issue.number}`);

    let read: Plan | undefined;
    if (report !== undefined) {
      // 受け付けた時点の今の計画（計画の修正は直す元、承認は承認した計画）。読めなければ課題に書かず、スレッドにだけ返す（F8 の「エラー」）。
      const got = await this.readPlan(channel.id, threadTs, parent.repo, parent.issue);
      if (typeof got === "string") {
        request.state = "失敗した";
        request.createFailed = true;
        this.log(`今の計画を読めない: ${where}（${got}）`);
        await this.reply(slackChannel, threadTs, REPLIES.reportFailed);
        return "報告スレッドを読めなかった";
      }
      read = got;
    }
    return this.writeFollowUp(request, slackChannel, channel, threadTs, parent, where, report, read);
  }

  /**
   * 受け付けた続きの依頼（F8 の計画の修正・承認を含む）を課題に書き、スレッドに返し、対応を頼む。
   * plan は、報告スレッドの指示なら受け付けた時点の今の計画。
   * first は、報告スレッドを紐づけたばかりの最初の指示か——課題に書く前に失敗したら紐づけを外す（同じスレッドの次の指示で親投稿と課題を読み直す。F8-31）。
   */
  private async writeFollowUp(
    request: MutableRequest,
    slackChannel: string,
    channel: ChannelSetting,
    threadTs: string,
    parent: { repo: string; issue: { number: number; url: string } },
    where: string,
    report: ReportWork["kind"] | undefined,
    read: Plan | undefined,
    first = false,
  ): Promise<MentionOutcome> {
    let plan: Plan | undefined;
    if (report !== undefined && read !== undefined) {
      plan = read;
      request.report = { kind: report, planUrl: plan.url };
      if (report === "承認") this.reportThreads.approve(channel.id, threadTs, plan);
    }

    const commentUrl = await this.commentFollowUp(request, parent.repo, plan !== undefined && report === "承認" ? plan.url : undefined);
    if (commentUrl === undefined) {
      request.state = "失敗した";
      request.createFailed = true;
      if (first) {
        // 報告スレッドの最初の指示が課題に書く前に失敗した: 紐づけを外し、次の指示で親投稿と課題を読み直す（F8 の入出力・F8-31）。
        this.reportThreads.unbind(channel.id, threadTs);
        this.log(`報告スレッドの最初の指示を課題に書けなかったので、紐づけを外す: ${where}`);
      }
      // 課題には失敗の文を書かない（F4-13「課題にコメントが付かず」。Q-D-050 の推奨 A）。
      await this.reply(slackChannel, threadTs, REPLIES.followUpFailed(parent.issue.number, parent.issue.url));
      return "続きの依頼を書けなかった";
    }
    request.followUpCommentUrl = commentUrl;
    request.state = "課題に書いた";
    this.log(`続きの依頼を課題に書いた: ${where} repo=${parent.repo} issue=#${parent.issue.number} comment=${commentUrl}`);
    if (this.hooks.issueWritten !== undefined) {
      try {
        await this.hooks.issueWritten(request);
      } catch (error) {
        this.log(`課題に書いた口が投げた: ${where}（${errorText(error)}）`);
      }
    }
    const done: MentionOutcome = report === undefined ? "続きの依頼を書いた" : report === "承認" ? "承認を書いた" : "計画の修正を書いた";
    const notice =
      report === undefined
        ? REPLIES.followUpWritten(parent.issue.number, commentUrl, request.text)
        : report === "承認"
          ? REPLIES.approved(parent.issue.number, plan?.url ?? parent.issue.url)
          : REPLIES.planWritten(parent.issue.number, commentUrl);
    request.createdNoticeDelivered = await this.reply(slackChannel, threadTs, this.withWaiting(request, notice));
    const began = await this.begin(request, report === "承認" ? plan : undefined);
    return began === "計画が変わった" ? "計画が変わった" : began === "計画を読めない" ? "報告スレッドを読めなかった" : done;
  }

  /** 課題に書いた後の依頼を、受付が終わりの状態に進める（依頼の記録にも知らせる）。 */
  private endWritten(request: MutableRequest, state: RequestState): void {
    request.state = state;
    try {
      this.hooks.finished?.(request, state);
    } catch (error) {
      this.log(`終わりを知らせる口が投げた: channel=${request.channel.id} ts=${request.ts}（${errorText(error)}）`);
    }
  }

  /** 課題に続きの依頼のコメントを付ける。付けられなければ理由をログに残して undefined。本文の長さは bot で比べない（F1 の「境界の細部」と同じ）。 */
  private async commentFollowUp(request: MutableRequest, repo: string, approvedPlanUrl?: string): Promise<string | undefined> {
    const n = request.issue?.number ?? 0;
    const where = `channel=${request.channel.id} ts=${request.ts} repo=${repo} issue=#${n}`;
    const naming = this.requester(request.user);
    let link: string;
    try {
      link = await this.deps.slack.permalink(request.channel.id, request.ts);
    } catch (error) {
      this.log(`続きの依頼を課題に書けなかった（発言へのリンクを取れない）: ${where}（${errorText(error)}）`);
      return undefined;
    }
    const requester = naming === undefined ? undefined : await naming;
    let result;
    try {
      result = await this.deps.github.gh(["issue", "comment", String(n), "--repo", repo, "--body-file", "-"], {
        input: approvedPlanUrl === undefined ? followUpBody(request.text, link, requester) : approvalBody(request.text, approvedPlanUrl, link, requester),
      });
    } catch (error) {
      this.log(`続きの依頼を課題に書けなかった（gh を走らせられない）: ${where}（${errorText(error)}）`);
      return undefined;
    }
    if (result.code !== 0) {
      this.log(`続きの依頼を課題に書けなかった（gh が ${result.code} で終わった）: ${where}（${oneLine(result.stderr)}）`);
      return undefined;
    }
    const url = result.stdout.trim().split(/\r?\n/).pop() ?? "";
    if (!/^https:\/\/\S+\/issues\/\d+#issuecomment-\d+$/.test(url)) {
      this.log(`続きの依頼を課題に書けなかった（gh がコメントの URL を返さない）: ${where}（${oneLine(result.stdout)}）`);
      return undefined;
    }
    return url;
  }

  /** 課題に書く依頼者。書かない設定なら undefined（待たない）。 */
  private requester(userId: string): Promise<string> | undefined {
    return this.settings.recordRequester === true ? this.readRequester(userId) : undefined;
  }

  /** users.info から依頼者を作る。表示名を取れなければメンバー ID だけ。 */
  private async readRequester(userId: string): Promise<string> {
    try {
      return requesterText(userId, displayNameOf(await this.deps.slack.userInfo(userId)));
    } catch (error) {
      this.log(`依頼した人の表示名を取れないので、メンバー ID だけを書く: user=${userId}（${errorText(error)}）`);
      return requesterText(userId, undefined);
    }
  }

  /** 課題を立てる。立てられなければ理由をログに残して undefined。 */
  private async createIssue(request: MutableRequest): Promise<{ number: number; url: string } | undefined> {
    const where = `channel=${request.channel.id} ts=${request.ts} repo=${request.channel.repo}`;
    const naming = this.requester(request.user);
    let link: string;
    try {
      link = await this.deps.slack.permalink(request.channel.id, request.ts);
    } catch (error) {
      this.log(`課題を作れなかった（スレッドへのリンクを取れない）: ${where}（${errorText(error)}）`);
      return undefined;
    }
    const requester = naming === undefined ? undefined : await naming;
    let result;
    try {
      result = await this.deps.github.gh(
        ["issue", "create", "--repo", request.channel.repo, "--title", issueTitle(request.text), "--body-file", "-"],
        { input: issueBody(request.text, link, requester) },
      );
    } catch (error) {
      this.log(`課題を作れなかった（gh を走らせられない）: ${where}（${errorText(error)}）`);
      return undefined;
    }
    if (result.code !== 0) {
      this.log(`課題を作れなかった（gh が ${result.code} で終わった）: ${where}（${oneLine(result.stderr)}）`);
      return undefined;
    }
    const url = result.stdout.trim().split(/\r?\n/).pop() ?? "";
    const m = /^https:\/\/\S+\/issues\/(\d+)$/.exec(url);
    if (!m) {
      this.log(`課題を作れなかった（gh が課題の URL を返さない）: ${where}（${oneLine(result.stdout)}）`);
      return undefined;
    }
    return { number: Number(m[1]), url };
  }
}

function oneLine(s: string): string {
  return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}

function errorText(error: unknown): string {
  return oneLine(error instanceof Error ? error.message : String(error));
}

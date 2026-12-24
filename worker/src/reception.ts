// G1 依頼を受け付ける（クラウドの形。docs/v1/spec/cloud.md の「共通」と「G1 依頼を受け付ける」）。
// Slack のリクエストの署名と時刻を確かめ、bot へのメンションを決定表 1・2・12・8 行目で振り分け、3 秒以内に応答し、
// 課題を立てて作業を頼むコメントを付けるのは応答の後（after）に回す。依頼の状態は Durable Objects の保存（StateStorage）に残す。
// 見回り（Cron Triggers）は、応答の後の処理が途中で止まった `受け付けた`・`課題に書いた` の依頼と、作業の終わりの知らせが来ないまま
// 待つ時間を過ぎた `作業中` の依頼（G2）を失敗にする。GitHub の作業の終わりの知らせ（workflow_run）は G2 が受け、応答の後に処理する。
// 作業が成功で終わったら（G3）、課題のコメントを読み直しつつ結果のコメントを見つけ、リンクと最大 3 項目の要約（伏せた後）をスレッドに返し、届かなければ送り直す。
// 課題のあるスレッドへのメンション（G4）は続きの依頼として、同じ課題に動いている依頼が無ければ課題にコメントして作業を頼み、あれば断る。
// 作業が取り消しか時間切れで終わったら（G5）、依頼を `打ち切った` にし、スレッドと課題に「打ち切った」を 1 回ずつ書く（送り直さない）。
// 外の世界は口（deps.ts の WorkerDeps）だけを通して呼ぶ。
import { decideAccess, membershipOf, type Membership } from "./access.js";
import { ApprovalDesk, isMalformedApproval, type Operation, parseApproval, type Proposal, readProposal } from "./approval.js";
import type { ScheduledTick, WorkerDeps } from "./deps.js";
import { errorText, redact, type Logger } from "./log.js";
import { codePoints, RESULT_REPLY_LIMIT, resultHeadline, resultReplyText, summaryLines } from "./result.js";
import { type CreatedComment, isRoutineResult, readCreatedComment } from "./routine-result.js";
import { APPROVAL_REPLIES, approvedText, proposalReply, routineFailedText, routineMarker } from "./routine-text.js";
import { RoutineLauncher, type RoutineRequest, routineText } from "./routine.js";
import type { ChannelSetting, SettingsResult } from "./settings.js";
import { displayNameOf, requesterText } from "./requester.js";
import { cutReply, cutText, failedReply, failedText, followUpBody, isBlank, issueBody, issueTitle, neutralizeClaude, REPLIES, requestText, resultMarker, workComment } from "./text.js";
import { findResultComment, parseWorkRunName, readIssueComments, readWorkflowRun, workOutcome, type IssueCommentLike, type WorkflowRunCompleted } from "./workflow.js";

/** 依頼の状態（共通「依頼の状態」）。 */
export type CloudRequestState = "受け付けた" | "課題に書いた" | "作業中" | "結果を返した" | "打ち切った" | "失敗した" | "断った";

export const TERMINAL_STATES: ReadonlySet<CloudRequestState> = new Set<CloudRequestState>(["結果を返した", "打ち切った", "失敗した", "断った"]);

/** 受け付けた依頼の記録（発言 1 件）。 */
export interface RequestRecord {
  readonly kind: "request";
  /** Slack が送ったチャンネルの ID。 */
  channel: string;
  /** 依頼の発言の時刻。 */
  ts: string;
  /** 返信を返すスレッドの親の時刻（スレッドの外の依頼は ts と同じ。続きの依頼（G4）はスレッドの親の時刻で、ts と違う）。 */
  threadTs: string;
  user: string;
  repo: string;
  /** 課題に書く依頼文（メンションを除き、エスケープを戻し、@claude を変えた後）。 */
  text: string;
  state: CloudRequestState;
  /** 受付がイベントを受けた時刻（エポックからのミリ秒。見回りの始まり）。 */
  acceptedAt: number;
  /** 課題（続きの依頼は、スレッドの親の依頼が立てた課題。受け付けた時から持つ）。 */
  issue?: { number: number; url: string };
  /** 続きの依頼（G4）なら、課題に付けた続きの依頼のコメントへのリンク（付けた後）。 */
  followUpCommentUrl?: string;
  /** 「課題 #N を作りました」（続きの依頼なら「課題 #N に続きの依頼を書きました」）がスレッドに届いたか。届いていなければ結果の返信に課題へのリンクを添える（G3・G4-14）。 */
  createdNoticeDelivered: boolean;
  /** `作業中` に進めた時刻（G2 の見回りの始まりの代わり）。 */
  workingAt?: number;
  /** 作業を頼むコメントに GitHub が成功を返した時刻（G2 の待つ時間の始まり）。 */
  commentedAt?: number;
  /** 作業を頼むコメントの ID（作業の終わりの知らせの run-name から依頼を引く。G2）。 */
  workCommentId?: number;
  /** 課題を作れずに（続きの依頼なら、続きの依頼のコメントを付けられずに）`失敗した` で終わった（同じ発言がもう一度届いたら受け付け直す）。 */
  createFailed: boolean;
  /**
   * 同じ発言を受け付けた回（1 から。受け付け直すたびに 1 つ増やす。この版より前の記録には無く、1 と読む）。
   * 応答の後の処理は、自分の回の記録だけを書き換える（受け付け直した後に前の回の処理が戻っても、新しい回の依頼を変えない）。
   */
  attempt?: number;
  /** 結果のコメントの印。 */
  marker: string;
  /** Routines で起動する依頼なら、使う Routine（G6）。 */
  routine?: "reference" | "write";
  /** 起動の要求を Routine に送り始めた（断られたら消す）。 */
  routineRequested?: boolean;
  /** 承認された操作（書き込み用だけ）。 */
  operations?: Operation[];
}

/** 依頼にならなかった発言（反応しない・空・課題の無いスレッド）の印。送り直しに何も書かないために覚える。 */
export interface SeenRecord {
  readonly kind: "seen";
  reason: string;
}

export type MessageRecord = RequestRecord | SeenRecord;

/** 発言の記録の鍵（チャンネルの ID の小文字と発言の時刻）。 */
export function messageKey(channel: string, ts: string): string {
  return `msg:${channel.toLowerCase()}:${ts}`;
}

export const MESSAGE_PREFIX = "msg:";

/** 続きの依頼（G4）の記録か（スレッドの中の発言）。 */
export function isFollowUp(record: Pick<RequestRecord, "ts" | "threadTs">): boolean {
  return record.threadTs !== record.ts;
}

/**
 * 依頼を課題に書いたか（`課題に書いた` に進む段を済ませたか）。新しい依頼は課題を立てたこと、続きの依頼は続きの依頼のコメントを付けたこと。
 * 書いていない依頼は、失敗の文を課題に書かず（G4-18・Q-D-050）、同じ発言がもう一度届いたら受け付け直す（G1・G4 の「エラー」）。
 */
export function writtenOnIssue(record: Pick<RequestRecord, "ts" | "threadTs" | "issue" | "followUpCommentUrl">): boolean {
  return isFollowUp(record) ? record.followUpCommentUrl !== undefined : record.issue !== undefined;
}

/** 記録の受け付けた回（無ければ 1）。 */
export function attemptOf(record: Pick<RequestRecord, "attempt">): number {
  return record.attempt ?? 1;
}

/** 署名の時刻の差の上限（秒）。G1 の「境界の細部」。 */
export const SIGNATURE_MAX_AGE_SECONDS = 300;
/** Slack への応答の時間の上限（ミリ秒）。G1 の「測る値」。 */
export const SLACK_RESPONSE_LIMIT_MS = 3000;
/** GitHub の知らせへの応答の時間の上限（ミリ秒）。共通「連携」（G2・G3・G5 の知らせに共通）。 */
export const GITHUB_RESPONSE_LIMIT_MS = 10_000;
/** `受け付けた`・`課題に書いた` のまま待つ時間（秒）。共通「依頼の状態」・G2 の「測る値」。 */
export const STUCK_LIMIT_SECONDS = 3600;

/**
 * 署名の時刻が新しいか。差は受付の時計の時刻（ミリ秒まで）から X-Slack-Request-Timestamp（秒の整数）を引いた値の大きさで、
 * 300 秒ちょうどまでを受け付け、秒未満を切り捨てずに超えたら受け付けない（未来の時刻も差の大きさで見る）。
 */
export function slackTimestampFresh(header: string | null, nowMs: number): boolean {
  if (header === null || !/^\d{1,12}$/.test(header)) return false;
  return Math.abs(nowMs - Number(header) * 1000) <= SIGNATURE_MAX_AGE_SECONDS * 1000;
}

/** Slack への応答の時間の合否。ミリ秒未満を切り捨て、3000 ミリ秒ちょうどを合格に含める。 */
export function slackResponseOnTime(elapsedMs: number): boolean {
  return Math.floor(elapsedMs) <= SLACK_RESPONSE_LIMIT_MS;
}

/** GitHub の知らせへの応答の時間の合否（共通「連携」の境界の細部）。ミリ秒未満を切り捨て、10000 ミリ秒ちょうどを合格に含める。 */
export function githubResponseOnTime(elapsedMs: number): boolean {
  return Math.floor(elapsedMs) <= GITHUB_RESPONSE_LIMIT_MS;
}

/** 見回りで止まったとみなすか。経過時間の秒未満を切り捨て、3600 秒ちょうどは過ぎていないとする。 */
export function stuckTooLong(acceptedAt: number, nowMs: number): boolean {
  return Math.floor((nowMs - acceptedAt) / 1000) > STUCK_LIMIT_SECONDS;
}

/**
 * 見回りが待つ時間を数え始める時刻（G2 の「測る値」）。`受け付けた`・`課題に書いた` は受付がイベントを受けた時刻、
 * `作業中` は作業を頼むコメントに GitHub が成功を返した時刻で、それが残っていなければ `作業中` に進めた時刻。ほかの状態は見回らない。
 */
export function patrolStart(r: Pick<RequestRecord, "state" | "acceptedAt" | "workingAt" | "commentedAt">): number | undefined {
  if (r.state === "受け付けた" || r.state === "課題に書いた") return r.acceptedAt;
  if (r.state === "作業中") return r.commentedAt ?? r.workingAt ?? r.acceptedAt;
  return undefined;
}

/** 見回りが `失敗した` にするか。 */
function patrolDue(r: RequestRecord, nowMs: number): boolean {
  const start = patrolStart(r);
  return start !== undefined && stuckTooLong(start, nowMs);
}

/** 課題のコメントを読むとき、1 回で読む数と、読むページの上限。 */
const COMMENTS_PER_PAGE = 100;
const COMMENT_PAGES_LIMIT = 30;

// G3 の内部の値（仕様の穴ではない。計画ファイルの「内部の値」）。
/** 受付が知らせへの応答の後に処理を続けられる長さ（ミリ秒。cloud.md の設計メモの 30 秒）。成功の知らせの処理はこれを予算にする。 */
export const AFTER_BUDGET_MS = 30_000;
/** 課題のコメントの読み直しを諦めるまでの長さ（ミリ秒。予算のうち、スレッドへの返信の 1 回の送信の長さ（REPLY_TIMEOUT_MS）を残す）。 */
export const READ_BUDGET_MS = 20_000;
/** 課題のコメントの 1 回の読み出しを打ち切るまでの長さ（ミリ秒。G3-8 の 15 秒の読み出しは通す）。 */
export const READ_TIMEOUT_MS = 16_000;
/** 課題のコメントを読み直すまでの間（ミリ秒）。 */
export const READ_RETRY_INTERVAL_MS = 1_000;
/** スレッドへの結果の返信を送り直すまでの間（ミリ秒）。 */
export const REPLY_RETRY_INTERVAL_MS = 2_000;
/** スレッドへの結果の返信の 1 回の送信を打ち切るまでの長さ（ミリ秒）。 */
export const REPLY_TIMEOUT_MS = 10_000;
/** 正式メンバーかの確認（users.info）を諦めるまでの長さ（ミリ秒。Slack への応答の上限 3 秒に収める）。 */
export const MEMBERSHIP_TIMEOUT_MS = 2_000;

/**
 * 結果の返信の 1 行目（G3・request.md の F3）。「課題 #N を作りました」が届かなかった依頼なら課題へのリンクを添える（G1 の「呼ぶ側の分岐」・G3 の「エラー」）。
 */
export function resultHeadlineFor(commentUrl: string, record: Pick<RequestRecord, "issue" | "createdNoticeDelivered">): string {
  return resultHeadline(commentUrl, record.createdNoticeDelivered ? undefined : record.issue);
}

/** 期限で打ち切った印。 */
const TIMED_OUT: unique symbol = Symbol("timed out");

/** Slack への 1 回の送信の結果。refused は Slack が通信の失敗・混雑でない理由で断った（F3 の「エラー」・Q-S-053）。 */
type ReplyOutcome = "delivered" | "refused" | "unreachable";

/** handle の結果。after は応答を返した後に走らせる処理（Durable Object が ctx.waitUntil に渡す）。 */
export interface Handled {
  response: Response;
  after?: (() => Promise<void>) | undefined;
  /** 受けてから応答までの時間（ミリ秒）。 */
  elapsedMs: number;
}

function empty(status: number): Response {
  return new Response(null, { status });
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** 受付（G1）。Durable Object に 1 つ作る。 */
export class Receptionist {
  /** 発言の判定と記録の書き込みを 1 件ずつ決める順番待ち（同時に届いた同じ発言でも、課題は 1 件）。 */
  private chain: Promise<unknown> = Promise.resolve();

  /** 結果の要約で伏せる値（受付の秘密。原則 P-1・G3 の入出力）。 */
  private readonly secrets: readonly string[];
  private readonly launcher: RoutineLauncher;
  private readonly approvals: ApprovalDesk;

  constructor(
    private readonly deps: WorkerDeps,
    private readonly settings: SettingsResult,
    private readonly logger: Logger,
    options: { secrets?: readonly string[] } = {},
  ) {
    this.secrets = options.secrets ?? [];
    this.launcher = new RoutineLauncher(deps.storage, deps.clock);
    this.approvals = new ApprovalDesk(deps.storage, deps.clock);
  }

  private log(line: string): void {
    this.logger.log(`受付: ${line}`);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** 受付の URL に届いたリクエスト 1 件。GitHub の知らせ（X-GitHub-Event がある）か Slack のリクエストかを見出しで分ける。 */
  async handle(request: Request): Promise<Handled> {
    const start = this.deps.clock.now().getTime();
    let result: { response: Response; after?: (() => Promise<void>) | undefined };
    const fromGitHub = request.headers.has("X-GitHub-Event");
    try {
      const body = await request.text();
      result = fromGitHub ? await this.handleGitHub(request, body) : await this.handleSlack(request, body);
    } catch (error) {
      this.log(`リクエストを扱えなかった（${errorText(error)}）`);
      result = { response: empty(500) };
    }
    const elapsedMs = this.deps.clock.now().getTime() - start;
    // GitHub の知らせは 10000 ミリ秒（共通「連携」）、Slack のリクエストは 3000 ミリ秒（G1 の「測る値」）で測る。
    const onTime = fromGitHub ? githubResponseOnTime(elapsedMs) : slackResponseOnTime(elapsedMs);
    if (!onTime) this.log(`応答に ${elapsedMs} ミリ秒かかった（上限 ${fromGitHub ? GITHUB_RESPONSE_LIMIT_MS : SLACK_RESPONSE_LIMIT_MS} ミリ秒）`);
    return { ...result, elapsedMs };
  }

  private async handleGitHub(request: Request, body: string): Promise<{ response: Response; after?: (() => Promise<void>) | undefined }> {
    const ok = await this.deps.verifyGitHub.verify({ signature: request.headers.get("X-Hub-Signature-256"), body });
    if (!ok) {
      this.log("GitHub の知らせを受け付けない（署名が無いか誤り）");
      return { response: empty(401) };
    }
    const event = request.headers.get("X-GitHub-Event") ?? "";
    if (event === "issue_comment") {
      const comment = readCreatedComment(parseJson(body));
      return { response: empty(200), after: comment === undefined ? undefined : () => this.routineCommented(comment) };
    }
    if (event !== "workflow_run") {
      // ping など扱わない種類の知らせには成功を返し、何もしない（共通「連携」）。
      this.log(`GitHub の知らせ（${event}）には何もしない`);
      return { response: empty(200) };
    }
    const run = readWorkflowRun(parseJson(body));
    if (run === "not-completed") return { response: empty(200) };
    if (run === undefined) {
      this.log("作業の終わりの知らせの形が読めないので何もしない（どの依頼の作業か引けない）");
      return { response: empty(200) };
    }
    // 知らせへの応答は 10 秒以内に返し、依頼を引いて課題のコメントを読むのは応答の後に回す（共通「連携」）。
    return { response: empty(200), after: () => this.workflowRunCompleted(run) };
  }

  private async handleSlack(request: Request, body: string): Promise<{ response: Response; after?: (() => Promise<void>) | undefined }> {
    const timestamp = request.headers.get("X-Slack-Request-Timestamp");
    const ok = await this.deps.verifySlack.verify({ timestamp, signature: request.headers.get("X-Slack-Signature"), body });
    if (!ok) {
      this.log("Slack のリクエストを受け付けない（署名が無いか誤り）");
      return { response: empty(401) };
    }
    if (!slackTimestampFresh(timestamp, this.deps.clock.now().getTime())) {
      this.log(`Slack のリクエストを受け付けない（署名の時刻が受付の時計と ${SIGNATURE_MAX_AGE_SECONDS} 秒を超えて違う）: timestamp=${timestamp ?? "?"}`);
      return { response: empty(401) };
    }
    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(body);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("オブジェクトでない");
      payload = parsed as Record<string, unknown>;
    } catch {
      this.log("Slack のリクエストの本文が JSON のオブジェクトでないので何もしない");
      return { response: empty(200) };
    }
    if (payload["type"] === "url_verification") {
      return { response: new Response(String(payload["challenge"] ?? ""), { status: 200, headers: { "Content-Type": "text/plain" } }) };
    }
    const event = payload["event"] as Record<string, unknown> | undefined;
    if (payload["type"] !== "event_callback" || typeof event !== "object" || event === null || event["type"] !== "app_mention") {
      this.log(`扱わない種類のイベントには何もしない: ${String(payload["type"])}/${String(event?.["type"] ?? "")}`);
      return { response: empty(200) };
    }
    // 確認はすぐに始め、判定は届いた順の順番待ちの中で行う。
    const membership = this.checkMembership(payload, event);
    const after = await this.serial(async () => this.acceptMention(payload, event, await membership));
    return { response: empty(200), after };
  }

  private botUserId(payload: Record<string, unknown>): string | undefined {
    const auths = payload["authorizations"];
    if (Array.isArray(auths)) {
      const id = str((auths[0] as Record<string, unknown> | undefined)?.["user_id"]);
      if (id !== undefined) return id;
    }
    const authed = payload["authed_users"];
    return Array.isArray(authed) ? str(authed[0]) : undefined;
  }

  /** 許可リストの "*" に当たる人なら、正式メンバーかを users.info で確かめる。確かめの要らない発言は undefined。 */
  private async checkMembership(payload: Record<string, unknown>, event: Record<string, unknown>): Promise<Membership | undefined> {
    const user = str(event["user"]);
    const channel = str(event["channel"])?.toLowerCase();
    if (!this.settings.ok || user === undefined) return undefined;
    const settings = this.settings.settings;
    if (!settings.channels.some((c) => c.id.toLowerCase() === channel) || decideAccess(settings, user) !== "正式メンバーかを確かめる") return undefined;
    const auths = payload["authorizations"];
    const teamId = Array.isArray(auths) ? str((auths[0] as Record<string, unknown> | undefined)?.["team_id"]) : undefined;
    try {
      const res = await this.withTimeout(MEMBERSHIP_TIMEOUT_MS, this.deps.slack.call("users.info", { user }));
      if (res !== TIMED_OUT && res.status === 200 && res.body["ok"] === true) return membershipOf(res.body["user"], user, teamId);
      this.log(`users.info で確かめられなかった: user=${user}（${res === TIMED_OUT ? "時間切れ" : `${res.status} ${String(res.body["error"] ?? "")}`}）`);
    } catch (error) {
      this.log(`users.info で確かめられなかった: user=${user}（${errorText(error)}）`);
    }
    return "確認できない";
  }

  /** メンション 1 件の判定と記録。応答の後にする処理を返す。判定は保存の操作だけで済ませる（順番待ちの中で呼ぶ）。 */
  private async acceptMention(payload: Record<string, unknown>, event: Record<string, unknown>, membership: Membership | undefined): Promise<(() => Promise<void>) | undefined> {
    const channel = str(event["channel"]);
    const user = str(event["user"]);
    const ts = str(event["ts"]);
    const threadTs = str(event["thread_ts"]);
    if (channel === undefined || user === undefined || ts === undefined || !/^\d+(\.\d+)?$/.test(ts)) {
      this.log(`反応しない（チャンネルの ID か発言した人か時刻が取れない）: channel=${channel ?? "?"} user=${user ?? "?"} ts=${ts ?? "?"}`);
      return undefined;
    }
    const where = `channel=${channel} user=${user} ts=${ts}`;
    const key = messageKey(channel, ts);
    const storage = this.deps.storage;
    const previous = await storage.get<MessageRecord>(key);
    // 課題を作れずに `失敗した` で終わった発言は、前の回の応答の後の処理がまだ戻っていなくても受け付け直す（G1「エラー」・#119）。
    // 前の回の処理は自分の回でない記録を書き換えず、後から課題が立ったらその課題に失敗の文だけを書く（Q-D-101）。
    if (previous !== undefined && !(previous.kind === "request" && previous.createFailed)) {
      this.log(`同じ発言なので何も書かない: ${where}`);
      return undefined;
    }
    const seen = async (reason: string): Promise<void> => {
      await storage.put<MessageRecord>(key, { kind: "seen", reason });
    };

    if (!this.settings.ok) {
      await seen("設定が読めない");
      this.log(`反応しない（設定が読めない: ${this.settings.reason}）: ${where}`);
      return undefined;
    }
    const settings = this.settings.settings;
    const setting: ChannelSetting | undefined = settings.channels.find((c) => c.id.toLowerCase() === channel.toLowerCase());
    if (setting === undefined) {
      await seen("チャンネルが設定に無い");
      this.log(`反応しない（チャンネルが設定に無い）: ${where}`);
      return undefined;
    }
    const access = decideAccess(settings, user);
    if (access === "拒否リストにある" || access === "許可リストに無い") {
      await seen(access);
      this.log(`反応しない（${access}）: ${where}`);
      return undefined;
    }
    if (access === "正式メンバーかを確かめる" && membership !== "正式メンバー") {
      if (membership === "正式メンバーでない") {
        await seen("正式メンバーでない");
        this.log(`反応しない（許可リストが "*" で、正式メンバーでない）: ${where}`);
        return undefined;
      }
      await seen("正式メンバーか確認できない");
      this.log(`作業を始めない（正式メンバーか確認できない）: ${where}`);
      return () => this.reply(channel, threadTs ?? ts, REPLIES.memberUnknown).then(() => undefined);
    }

    if (threadTs !== undefined && threadTs !== ts) {
      const parent = await storage.get<MessageRecord>(messageKey(channel, threadTs));
      if (parent !== undefined && parent.kind === "request" && parent.issue !== undefined && parent.threadTs === parent.ts) {
        // 課題のあるスレッドへのメンションは続きの依頼（G4）。
        return this.acceptFollowUp(payload, event, { channel, user, ts, threadTs, key, where, previous }, setting, parent, parent.issue);
      }
      // この受付が立てた課題が無い（PC の形の課題・課題を作り終えていない親を含む）。本文が空でもこちらを返す（G1-31）。
      await seen("課題の無いスレッド");
      this.log(`課題の無いスレッド: ${where} thread=${threadTs}`);
      return () => this.reply(channel, threadTs, REPLIES.noIssueThread).then(() => undefined);
    }

    const botUserId = this.botUserId(payload);
    const text = requestText(str(event["text"]) ?? "", botUserId ?? "");
    if (isBlank(text)) {
      await seen("依頼文が空");
      this.log(`依頼文が空: ${where}`);
      return () => this.reply(channel, ts, REPLIES.empty).then(() => undefined);
    }

    const record: RequestRecord = {
      kind: "request",
      channel,
      ts,
      threadTs: ts,
      user,
      repo: setting.repo,
      text,
      state: "受け付けた",
      acceptedAt: this.deps.clock.now().getTime(),
      createdNoticeDelivered: false,
      createFailed: false,
      attempt: previous !== undefined && previous.kind === "request" ? attemptOf(previous) + 1 : 1,
      ...workFields(setting, channel, ts),
    };
    await storage.put<MessageRecord>(key, record);
    this.log(`受け付けた: ${where} repo=${setting.repo}${previous !== undefined ? "（前に課題を作れなかった発言を受け付け直す）" : ""}`);
    return () => this.proceed(key);
  }

  /**
   * 続きの依頼（G4）の判定と記録（順番待ちの中で呼ぶ）。課題のリポジトリが今の設定の作業のリポジトリと違えば「課題の無いスレッド」、
   * 依頼文が空なら「依頼文が空」を返す。同じ課題に動いている依頼があれば `断った` で終えて「断った」を 1 回返し、無ければ `受け付けた` を残して
   * 応答の後に課題にコメントする。判定と記録の書き込みは同じ順番待ちの中で済ませ、続けて届いた続きの依頼は先に届いたほうから決まる（G4-3・G4-13）。
   */
  private async acceptFollowUp(
    payload: Record<string, unknown>,
    event: Record<string, unknown>,
    m: { channel: string; user: string; ts: string; threadTs: string; key: string; where: string; previous: MessageRecord | undefined },
    setting: ChannelSetting,
    parent: RequestRecord,
    issue: { number: number; url: string },
  ): Promise<(() => Promise<void>) | undefined> {
    const storage = this.deps.storage;
    const where = `${m.where} thread=${m.threadTs} issue=#${issue.number}`;
    if (parent.repo.toLowerCase() !== setting.repo.toLowerCase()) {
      // 課題を立てた後に channels.yml の作業のリポジトリを書き換えて deploy し直した（Q-D-051。request.md の F4 と同じ）。
      await storage.put<MessageRecord>(m.key, { kind: "seen", reason: "課題の無いスレッド" });
      this.log(`課題の無いスレッドとして扱う（スレッドの課題のリポジトリ ${parent.repo} が今の設定 ${setting.repo} と違う）: ${where}`);
      return () => this.reply(m.channel, m.threadTs, REPLIES.noIssueThread).then(() => undefined);
    }
    const text = requestText(str(event["text"]) ?? "", this.botUserId(payload) ?? "");
    if (isBlank(text)) {
      await storage.put<MessageRecord>(m.key, { kind: "seen", reason: "依頼文が空" });
      this.log(`依頼文が空（続きの依頼）: ${where}`);
      return () => this.reply(m.channel, m.threadTs, REPLIES.empty).then(() => undefined);
    }
    const active = await this.activeRequestFor(parent.repo, issue.number);
    if (active === undefined && setting.routineApprovers !== undefined && isMalformedApproval(text)) {
      await storage.put<MessageRecord>(m.key, { kind: "seen", reason: "番号の形が違う承認" });
      return () => this.reply(m.channel, m.threadTs, APPROVAL_REPLIES.withoutCode).then(() => undefined);
    }
    const code = setting.routineApprovers === undefined ? undefined : parseApproval(text);
    let operations: Operation[] | undefined;
    if (active === undefined && code !== undefined) {
      const approval = await this.approvals.approve(threadKey(m), m.user, code, setting.routineApprovers ?? []);
      if (approval.kind !== "approved") {
        await storage.put<MessageRecord>(m.key, { kind: "seen", reason: "承認できない番号" });
        this.log(`承認を受け付けない（${approval.kind}）: ${where}`);
        const text = approval.kind === "not-approver" ? APPROVAL_REPLIES.notApprover : APPROVAL_REPLIES.notCurrent;
        return () => this.reply(m.channel, m.threadTs, text).then(() => undefined);
      }
      operations = approval.operations;
    } else if (active === undefined && setting.routineApprovers !== undefined) await this.approvals.withdraw(threadKey(m));
    const record: RequestRecord = {
      kind: "request",
      channel: m.channel,
      ts: m.ts,
      threadTs: m.threadTs,
      user: m.user,
      repo: parent.repo,
      text: operations === undefined ? text : neutralizeClaude(approvedText(operations)),
      state: active === undefined ? "受け付けた" : "断った",
      acceptedAt: this.deps.clock.now().getTime(),
      issue: { number: issue.number, url: issue.url },
      createdNoticeDelivered: false,
      createFailed: false,
      attempt: m.previous !== undefined && m.previous.kind === "request" ? attemptOf(m.previous) + 1 : 1,
      ...workFields(setting, m.channel, m.ts, operations),
    };
    await storage.put<MessageRecord>(m.key, record);
    if (active !== undefined) {
      // 課題にコメントを付けず、順番待ちに入れない。送り直された同じ発言には何も書かない（共通「依頼の状態」・Q-S-058・Q-S-063）。
      this.log(`断った（同じ課題に動いている依頼がある: ts=${active.ts} ${active.state}）: ${where}`);
      return () => this.reply(m.channel, m.threadTs, REPLIES.refused).then(() => undefined);
    }
    this.log(`続きの依頼を受け付けた: ${where} repo=${parent.repo}${m.previous !== undefined ? "（前に続きの依頼のコメントを付けられなかった発言を受け付け直す）" : ""}`);
    return () => this.proceedFollowUp(m.key);
  }

  /**
   * 記録を読み、終わりの状態でなければ fn で書き換えて保存する。書き換えたら新しい記録を返す。
   * attempt を渡したら、その回の記録のときだけ書き換える（応答の後の処理が、受け付け直した後の回の依頼を変えない）。
   */
  private update(key: string, fn: (r: RequestRecord) => boolean, attempt?: number): Promise<RequestRecord | undefined> {
    return this.serial(async () => {
      const r = await this.deps.storage.get<MessageRecord>(key);
      if (r === undefined || r.kind !== "request" || TERMINAL_STATES.has(r.state)) return undefined;
      if (attempt !== undefined && attemptOf(r) !== attempt) return undefined;
      if (!fn(r)) return undefined;
      await this.deps.storage.put<MessageRecord>(key, r);
      return r;
    });
  }

  /**
   * 立った課題を記録に当てる（順番待ちの中で 1 回で決める）。
   * - written: 自分の回の `受け付けた` の依頼に課題を記録し、`課題に書いた` に進めた。
   * - adopted: 課題を立てている間に見回りが自分の回の依頼を課題の無いまま `失敗した` にしていた。立った課題を記録に残す（終わりの状態は変えない。同じ発言が届いても課題を立て直さない）。
   * - superseded: 記録が自分の回でない（受け付け直した）か、記録に課題が既にある。立った課題は記録しない（Q-D-101）。
   */
  private settleIssue(key: string, attempt: number, issue: { number: number; url: string }): Promise<{ kind: "written" | "adopted"; record: RequestRecord } | { kind: "superseded" }> {
    return this.serial(async () => {
      const r = await this.deps.storage.get<MessageRecord>(key);
      if (r === undefined || r.kind !== "request" || attemptOf(r) !== attempt || r.issue !== undefined) return { kind: "superseded" as const };
      if (r.state === "受け付けた") {
        r.issue = issue;
        r.state = "課題に書いた";
        await this.deps.storage.put<MessageRecord>(key, r);
        return { kind: "written" as const, record: r };
      }
      if (r.state !== "失敗した") return { kind: "superseded" as const };
      r.issue = issue;
      r.createFailed = false;
      await this.deps.storage.put<MessageRecord>(key, r);
      return { kind: "adopted" as const, record: r };
    });
  }

  /** 記録がまだ自分の回の `受け付けた` か（課題を立てる直前に確かめる。見回りが失敗にした・受け付け直した後なら立てない）。 */
  private async stillMine(key: string, attempt: number): Promise<boolean> {
    const r = await this.deps.storage.get<MessageRecord>(key);
    return r !== undefined && r.kind === "request" && attemptOf(r) === attempt && r.state === "受け付けた";
  }

  /** スレッドに返す。届かなければログに残して false（送り直さない）。 */
  private async reply(channel: string, threadTs: string, text: string): Promise<boolean> {
    try {
      const res = await this.deps.slack.call("chat.postMessage", { channel, thread_ts: threadTs, text });
      if (res.status === 200 && res.body["ok"] === true) return true;
      this.log(`スレッドに返せなかった: channel=${channel} thread=${threadTs}（${res.status} ${String(res.body["error"] ?? "")}）`);
    } catch (error) {
      this.log(`スレッドに返せなかった: channel=${channel} thread=${threadTs}（${errorText(error)}）`);
    }
    return false;
  }

  /** 発言へのリンク。取れなければ理由をログに残して undefined。 */
  private async permalink(r: RequestRecord, what = "課題を作れなかった"): Promise<string | undefined> {
    try {
      const res = await this.deps.slack.call("chat.getPermalink", { channel: r.channel, message_ts: r.ts });
      const link = res.body["permalink"];
      if (res.status === 200 && res.body["ok"] === true && typeof link === "string" && /^https:\/\//.test(link)) return link;
      this.log(`${what}（発言へのリンクを取れない: ${res.status} ${String(res.body["error"] ?? "")}）: channel=${r.channel} ts=${r.ts}`);
    } catch (error) {
      this.log(`${what}（発言へのリンクを取れない: ${errorText(error)}）: channel=${r.channel} ts=${r.ts}`);
    }
    return undefined;
  }

  /** 課題に書く依頼者。書かない設定なら undefined（待たない）。 */
  private requester(user: string): Promise<string> | undefined {
    return this.settings.ok && this.settings.settings.recordRequester ? this.readRequester(user) : undefined;
  }

  /** users.info から依頼者を作る。表示名を取れなければメンバー ID だけ。 */
  private async readRequester(user: string): Promise<string> {
    let why = "時間切れ";
    try {
      const res = await this.withTimeout(MEMBERSHIP_TIMEOUT_MS, this.deps.slack.call("users.info", { user }));
      if (res !== TIMED_OUT) {
        if (res.status === 200 && res.body["ok"] === true) return requesterText(user, displayNameOf(res.body["user"]));
        why = `${res.status} ${String(res.body["error"] ?? "")}`;
      }
    } catch (error) {
      why = errorText(error);
    }
    this.log(`依頼した人の表示名を取れないので、メンバー ID だけを書く: user=${user}（${why}）`);
    return requesterText(user, undefined);
  }

  /** 課題を立てる。立てる直前に記録が自分の回の `受け付けた` でなくなっていたら、立てずに "stale" を返す。 */
  private async createIssue(key: string, r: RequestRecord): Promise<{ number: number; url: string } | undefined | "stale"> {
    const where = `channel=${r.channel} ts=${r.ts} repo=${r.repo}`;
    const naming = this.requester(r.user);
    const link = await this.permalink(r);
    if (link === undefined) return undefined;
    const requester = naming === undefined ? undefined : await naming;
    if (!(await this.stillMine(key, attemptOf(r)))) return "stale";
    try {
      const res = await this.deps.github.request("POST", `/repos/${r.repo}/issues`, { title: issueTitle(r.text), body: issueBody(r.text, link, requester) });
      const body = res.body as Record<string, unknown> | null;
      const number = body?.["number"];
      const url = body?.["html_url"];
      if (res.status === 201 && typeof number === "number" && Number.isInteger(number) && typeof url === "string") return { number, url };
      this.log(`課題を作れなかった（GitHub が ${res.status} を返した: ${githubMessage(res.body)}）: ${where}`);
    } catch (error) {
      this.log(`課題を作れなかった（${errorText(error)}）: ${where}`);
    }
    return undefined;
  }

  /** 課題にコメントを付ける。付けたらコメントの ID（応答に無ければ null）、付けられなければ false。 */
  private async commentOnIssue(r: RequestRecord, issueNumber: number, body: string, what: string): Promise<number | null | false> {
    try {
      const res = await this.deps.github.request("POST", `/repos/${r.repo}/issues/${issueNumber}/comments`, { body });
      if (res.status === 201) {
        const id = (res.body as Record<string, unknown> | null)?.["id"];
        return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
      }
      this.log(`${what}を課題に付けられなかった（GitHub が ${res.status} を返した: ${githubMessage(res.body)}）: channel=${r.channel} ts=${r.ts} repo=${r.repo} issue=#${issueNumber}`);
    } catch (error) {
      this.log(`${what}を課題に付けられなかった（${errorText(error)}）: channel=${r.channel} ts=${r.ts} repo=${r.repo} issue=#${issueNumber}`);
    }
    return false;
  }

  /**
   * 失敗した依頼をスレッドに 1 回返し、課題に書いた依頼なら課題にも同じ文（リンク無し）を書く
   * （続きの依頼のコメントを付けられなかった続きの依頼は、課題に書かない。G4-18・Q-D-050）。
   * deadline を渡したら（G3 の応答の後の処理）、どちらの呼び出しもその時刻までで打ち切る（応答の後に処理を続けられる長さを越えない）。
   */
  private async reportFailure(r: RequestRecord, deadline?: number): Promise<void> {
    const issue = r.issue;
    const onIssue = issue !== undefined && writtenOnIssue(r) ? { number: issue.number, text: failureText(r, issue) } : undefined;
    await this.writeEnd(r, "失敗の文", issue !== undefined && r.routine !== undefined ? `${failureText(r, issue)} <${issue.url}>` : failedReply(issue), onIssue, deadline);
  }

  /**
   * 終わった依頼の文をスレッドに 1 回返し（届かなくても送り直さない）、課題があれば課題にも 1 回書く（どちらかが失敗しても、もう片方は書く）。
   * deadline を渡したら（応答の後の処理）、どちらの呼び出しもその時刻までで打ち切る（応答の後に処理を続けられる長さを越えない）。
   * together が真なら、スレッドと課題に同時に書く（片方が応えないまま期限を使い切っても、もう片方を書く。G5 の「エラー」）。
   */
  private async writeEnd(
    r: RequestRecord,
    what: string,
    threadText: string,
    onIssue: { number: number; text: string } | undefined,
    deadline?: number,
    together = false,
  ): Promise<void> {
    const bounded = async <T>(label: string, p: () => Promise<T>): Promise<void> => {
      if (deadline === undefined) {
        await p();
        return;
      }
      const remaining = deadline - this.deps.clock.now().getTime();
      const res = remaining > 0 ? await this.withTimeout(remaining, p()) : TIMED_OUT;
      if (res === TIMED_OUT) this.log(`${label}を書き終える前に、応答の後の処理の予算を過ぎた: channel=${r.channel} ts=${r.ts}`);
    };
    const toThread = () => bounded(`${what}（スレッド）`, () => this.reply(r.channel, r.threadTs, threadText));
    const toIssue = () => (onIssue === undefined ? Promise.resolve() : bounded(`${what}（課題）`, () => this.commentOnIssue(r, onIssue.number, onIssue.text, what)));
    if (together) {
      await Promise.all([toThread(), toIssue()]);
      return;
    }
    await toThread();
    await toIssue();
  }

  /** 応答の後の処理: 課題を立て、「課題を作りました」を返し、作業を頼むコメントを付ける。受け付けた回の記録だけを書き換える。 */
  async proceed(key: string): Promise<void> {
    const first = await this.deps.storage.get<MessageRecord>(key);
    if (first === undefined || first.kind !== "request" || first.state !== "受け付けた") return;
    const attempt = attemptOf(first);
    const where = `channel=${first.channel} ts=${first.ts}`;
    const issue = await this.createIssue(key, first);
    if (issue === "stale") {
      this.log(`課題を立てない（見回りが失敗にしたか、同じ発言を受け付け直した後）: ${where}`);
      return;
    }
    if (issue === undefined) {
      // 失敗が決まった時点で記録は `createFailed` になり、失敗の返信を送っている最中に届いた送り直しも受け付け直す（F1）。
      const failed = await this.update(
        key,
        (r) => {
          if (r.state !== "受け付けた") return false;
          r.state = "失敗した";
          r.createFailed = true;
          return true;
        },
        attempt,
      );
      if (failed !== undefined) await this.reportFailure(failed);
      return;
    }
    const settled = await this.settleIssue(key, attempt, issue);
    if (settled.kind !== "written") {
      // 課題を立てている間に見回りが `失敗した` にした（adopted）か、同じ発言を受け付け直した後（superseded）。失敗の文はスレッドに 1 回返してあるので
      // スレッドには書かず、立った課題に失敗の文を書く（作業は頼まない）。superseded の課題は記録しない（記録の課題は 1 件。Q-D-101）。
      this.log(
        settled.kind === "adopted"
          ? `課題 #${issue.number} を立てたが、依頼は既に終わっていた（課題に失敗の文を書く）: ${where}`
          : `課題 #${issue.number} を立てたが、同じ発言は受け付け直した後だった（記録せず、課題に失敗の文を書く）: ${where}`,
      );
      const target = settled.kind === "adopted" ? settled.record : first;
      await this.commentOnIssue(target, issue.number, failureText(target, issue), "失敗の文");
      return;
    }
    const written = settled.record;
    this.log(`課題を立てた: channel=${written.channel} ts=${written.ts} repo=${written.repo} issue=#${issue.number}`);
    await this.requestWork(key, attempt, written, issue, REPLIES.created(issue.number, issue.url));
  }

  /**
   * `課題に書いた` の依頼（新しい依頼・続きの依頼）について、スレッドに notice を 1 回返し（届かなくても送り直さない）、`作業中` に進めて
   * 作業を頼むコメントを付ける。付けられなければ `失敗した` にして、スレッドと課題に失敗の文を書く。受け付けた回の記録だけを書き換える。
   */
  private async requestWork(key: string, attempt: number, written: RequestRecord, issue: { number: number; url: string }, notice: string): Promise<void> {
    const delivered = await this.reply(written.channel, written.threadTs, notice);
    const working = await this.update(
      key,
      (r) => {
        if (r.state !== "課題に書いた") return false;
        r.createdNoticeDelivered = delivered;
        r.state = "作業中";
        r.workingAt = this.deps.clock.now().getTime();
        return true;
      },
      attempt,
    );
    if (working === undefined) return;
    if (working.routine !== undefined) {
      await this.startRoutine(key, attempt, working, issue.number);
      return;
    }
    const commented = await this.commentOnIssue(working, issue.number, workComment(issue.number, working.marker, working.followUpCommentUrl), "作業を頼むコメント");
    if (commented !== false) {
      await this.update(
        key,
        (r) => {
          r.commentedAt = this.deps.clock.now().getTime();
          if (commented !== null) r.workCommentId = commented;
          return true;
        },
        attempt,
      );
      this.log(`作業を頼んだ: channel=${working.channel} ts=${working.ts} issue=#${issue.number}`);
      return;
    }
    const failed = await this.update(
      key,
      (r) => {
        if (r.state !== "作業中") return false;
        r.state = "失敗した";
        return true;
      },
      attempt,
    );
    if (failed !== undefined) await this.reportFailure(failed);
  }

  /** 作業を Routine で起動する（G6）。起動したか分からなければ `作業中` のまま、結果のコメントか見回りを待つ。 */
  private async startRoutine(key: string, attempt: number, working: RequestRecord, issue: number): Promise<void> {
    const where = `channel=${working.channel} ts=${working.ts} issue=#${issue}`;
    const common = { marker: working.marker, repo: working.repo, issue };
    const request: RoutineRequest = working.operations === undefined ? { ...common, mode: "reference", request: working.text } : { ...common, mode: "write", operations: working.operations };
    const api = this.deps.routines?.[request.mode];
    const requested = await this.update(key, (r) => (r.routineRequested = true), attempt);
    if (requested === undefined) return;
    const result = api === undefined ? ({ kind: "not-configured" } as const) : await this.launcher.launch(api, `${key}#${attempt}`, routineText(request));
    if (result.kind === "started") {
      this.log(`Routine（${request.mode}）を起動した: ${where} session=${result.sessionUrl}`);
      return;
    }
    if (result.kind === "unknown" || result.kind === "already-requested") {
      this.log(`Routine（${request.mode}）を起動したか分からないので、送り直さずに結果を待つ（${result.kind === "unknown" ? result.reason : result.kind}）: ${where}`);
      return;
    }
    const detail = result.kind === "rejected" ? `状態 ${result.status}、Retry-After ${result.retryAfterSeconds ?? "なし"}` : result.kind;
    this.log(`Routine（${request.mode}）を起動できなかった（${detail}）: ${where}`);
    const failed = await this.update(
      key,
      (r) => {
        r.state = "失敗した";
        r.routineRequested = false;
        return true;
      },
      attempt,
    );
    if (failed !== undefined) await this.reportFailure(failed);
  }

  /** 課題の新しいコメントの知らせ（G6）。待っている依頼の印を含むものを、その依頼の結果にする。 */
  private async routineCommented(comment: CreatedComment): Promise<void> {
    const startedAt = this.deps.clock.now().getTime();
    const all = await this.deps.storage.list<MessageRecord>({ prefix: MESSAGE_PREFIX });
    for (const [key, record] of all) {
      if (record.kind !== "request" || record.routine === undefined || record.state !== "作業中" || record.issue === undefined) continue;
      if (!isRoutineResult(comment, { repo: record.repo, issue: record.issue.number, marker: record.marker })) continue;
      await this.returnRoutineResult(key, comment, startedAt);
      return;
    }
  }

  /** 結果をスレッドに返し、参照用の結果に登録案があれば、続けて全文と承認の番号を返す。 */
  private async returnRoutineResult(key: string, comment: IssueCommentLike, startedAt: number): Promise<void> {
    const done = await this.update(key, (r) => {
      if (r.state !== "作業中") return false;
      r.state = "結果を返した";
      return true;
    });
    if (done === undefined) return;
    const what = `channel=${done.channel} ts=${done.ts} result=${comment.url} login=${comment.login}`;
    await this.replyResult(done, comment, startedAt, what);
    if (done.routine !== "reference") return;
    const proposal = readProposal(comment.body);
    if (proposal.kind === "none") {
      await this.approvals.withdraw(threadKey(done));
      return;
    }
    const text = await this.offerProposal(done, proposal);
    await this.deliverResult(done, text, text, startedAt + AFTER_BUDGET_MS, `登録案 ${what}`);
  }

  /** 登録案について返す文。承認できない案なら、前の案も無効にする。 */
  private async offerProposal(done: RequestRecord, proposal: Exclude<Proposal, { kind: "none" }>): Promise<string> {
    const channel = this.settings.ok ? this.settings.settings.channels.find((c) => c.id.toLowerCase() === done.channel.toLowerCase()) : undefined;
    const json = JSON.stringify(proposal);
    const hasApprovers = (channel?.routineApprovers ?? []).length > 0;
    if (hasApprovers && proposal.kind === "proposal" && redact(json, this.secrets) === json) {
      return proposalReply(proposal.operations, await this.approvals.propose(threadKey(done), proposal.operations));
    }
    await this.approvals.withdraw(threadKey(done));
    return hasApprovers ? APPROVAL_REPLIES.invalidProposal : APPROVAL_REPLIES.noApprovers;
  }

  /** 結果のコメントの知らせが届かないまま待つ時間を過ぎた依頼について、課題のコメントを読む。結果があれば返して true。 */
  private async recoverRoutineResult(key: string, record: RequestRecord): Promise<boolean> {
    if (record.issue === undefined) return false;
    const startedAt = this.deps.clock.now().getTime();
    const found = (await this.readComments(record, record.issue.number, startedAt + READ_BUDGET_MS))?.find((c) => c.body.includes(record.marker));
    if (found === undefined) return false;
    await this.returnRoutineResult(key, found, startedAt);
    return true;
  }

  /** 課題に続きの依頼のコメントを付ける。付けたらコメントへのリンク、付けられなければ理由をログに残して undefined。本文の長さは受付で比べない（GitHub が断れば失敗）。 */
  private async commentFollowUp(r: RequestRecord, issueNumber: number, link: string, requester: string | undefined): Promise<string | undefined> {
    const where = `channel=${r.channel} ts=${r.ts} repo=${r.repo} issue=#${issueNumber}`;
    try {
      const res = await this.deps.github.request("POST", `/repos/${r.repo}/issues/${issueNumber}/comments`, { body: followUpBody(r.text, link, requester) });
      const url = (res.body as Record<string, unknown> | null)?.["html_url"];
      if (res.status === 201 && typeof url === "string" && /^https:\/\//.test(url)) return url;
      this.log(
        res.status === 201
          ? `続きの依頼を課題に書けなかった（GitHub がコメントのリンクを返さない）: ${where}`
          : `続きの依頼を課題に書けなかった（GitHub が ${res.status} を返した: ${githubMessage(res.body)}）: ${where}`,
      );
    } catch (error) {
      this.log(`続きの依頼を課題に書けなかった（${errorText(error)}）: ${where}`);
    }
    return undefined;
  }

  /**
   * 付けた続きの依頼のコメントを記録に当てる（順番待ちの中で 1 回で決める）。G1 の settleIssue と同じ分け方:
   * written は自分の回の `受け付けた` を `課題に書いた` に進めた、adopted は付けている間に見回りが自分の回を `失敗した` にしていた（コメントを記録に残し、受け付け直さない）、
   * superseded は自分の回でない（受け付け直した後）。
   */
  private settleFollowUp(key: string, attempt: number, url: string): Promise<{ kind: "written" | "adopted"; record: RequestRecord } | { kind: "superseded" }> {
    return this.serial(async () => {
      const r = await this.deps.storage.get<MessageRecord>(key);
      if (r === undefined || r.kind !== "request" || attemptOf(r) !== attempt || r.followUpCommentUrl !== undefined) return { kind: "superseded" as const };
      if (r.state === "受け付けた") {
        r.followUpCommentUrl = url;
        r.state = "課題に書いた";
        await this.deps.storage.put<MessageRecord>(key, r);
        return { kind: "written" as const, record: r };
      }
      if (r.state !== "失敗した") return { kind: "superseded" as const };
      r.followUpCommentUrl = url;
      r.createFailed = false;
      await this.deps.storage.put<MessageRecord>(key, r);
      return { kind: "adopted" as const, record: r };
    });
  }

  /**
   * 続きの依頼の応答の後の処理（G4）: 課題に続きの依頼のコメントを付け、「課題 #N に続きの依頼を書きました」を返し、作業を頼むコメントを付ける。
   * コメントを付けられなければ `失敗した` にして、失敗の文をスレッドにだけ返す（課題には書かない。G4-18・Q-D-050）。受け付けた回の記録だけを書き換える。
   */
  async proceedFollowUp(key: string): Promise<void> {
    const first = await this.deps.storage.get<MessageRecord>(key);
    if (first === undefined || first.kind !== "request" || first.state !== "受け付けた" || first.issue === undefined) return;
    const attempt = attemptOf(first);
    const issue = first.issue;
    const where = `channel=${first.channel} ts=${first.ts} issue=#${issue.number}`;
    const naming = this.requester(first.user);
    const link = await this.permalink(first, "続きの依頼を課題に書けなかった");
    const requester = naming === undefined ? undefined : await naming;
    if (link !== undefined && !(await this.stillMine(key, attempt))) {
      this.log(`続きの依頼を課題に書かない（見回りが失敗にしたか、同じ発言を受け付け直した後）: ${where}`);
      return;
    }
    const url = link === undefined ? undefined : await this.commentFollowUp(first, issue.number, link, requester);
    if (url === undefined) {
      const failed = await this.update(
        key,
        (r) => {
          if (r.state !== "受け付けた") return false;
          r.state = "失敗した";
          r.createFailed = true;
          return true;
        },
        attempt,
      );
      if (failed !== undefined) await this.reportFailure(failed);
      return;
    }
    const settled = await this.settleFollowUp(key, attempt, url);
    if (settled.kind !== "written") {
      // 付けている間に見回りが `失敗した` にした（adopted）か、同じ発言を受け付け直した後（superseded）。失敗の文はスレッドに返してあるので
      // スレッドには書かず、作業も頼まない。続きの依頼のコメントは課題に残るので、課題に失敗の文を書く（G1 の課題を立てた後と同じ）。
      this.log(
        settled.kind === "adopted"
          ? `続きの依頼を課題に書いたが、依頼は既に終わっていた（課題に失敗の文を書く）: ${where}`
          : `続きの依頼を課題に書いたが、同じ発言は受け付け直した後だった（記録せず、課題に失敗の文を書く）: ${where}`,
      );
      const target = settled.kind === "adopted" ? settled.record : first;
      await this.commentOnIssue(target, issue.number, failureText(target, issue), "失敗の文");
      return;
    }
    this.log(`続きの依頼を課題に書いた: ${where} comment=${url}`);
    await this.requestWork(key, attempt, settled.record, issue, REPLIES.followUpWritten(issue.number, url, first.text));
  }

  /**
   * 見回り（Cron Triggers）。待つ時間を過ぎた依頼を `失敗した` にして返す——`受け付けた`・`課題に書いた` のまま止まった依頼（共通「依頼の状態」）と、
   * 作業の終わりの知らせが来ない `作業中` の依頼（G2 の「エラー」）。
   */
  async patrol(tick: ScheduledTick): Promise<void> {
    const now = this.deps.clock.now().getTime();
    const all = await this.deps.storage.list<MessageRecord>({ prefix: MESSAGE_PREFIX });
    let failedCount = 0;
    for (const [key, record] of all) {
      if (record.kind !== "request" || !patrolDue(record, now)) continue;
      const working = record.state === "作業中";
      if (working && record.routine !== undefined && (await this.recoverRoutineResult(key, record))) continue;
      const failed = await this.update(key, (r) => {
        if (!patrolDue(r, now)) return false;
        if (r.state !== "作業中") r.createFailed = !writtenOnIssue(r);
        r.state = "失敗した";
        return true;
      });
      if (failed === undefined) continue;
      failedCount++;
      this.log(
        `見回り: ${working ? "作業の終わりを確かめられなかった" : "応答の後の処理が止まった"}依頼を失敗にした: channel=${failed.channel} ts=${failed.ts}${failed.issue ? ` issue=#${failed.issue.number}` : ""}`,
      );
      await this.reportFailure(failed);
    }
    this.log(`見回り（${tick.cron}）: 失敗にした依頼 ${failedCount} 件`);
  }

  /**
   * その課題で動いている依頼（終わりの状態でない依頼）。無ければ undefined。
   * 続きの依頼を断るか（G4・決定表 9・10 行目）はこれで決める。
   */
  async activeRequestFor(repo: string, issueNumber: number): Promise<RequestRecord | undefined> {
    const all = await this.deps.storage.list<MessageRecord>({ prefix: MESSAGE_PREFIX });
    for (const record of all.values()) {
      if (record.kind !== "request" || TERMINAL_STATES.has(record.state)) continue;
      if (record.issue?.number === issueNumber && record.repo.toLowerCase() === repo.toLowerCase()) return record;
    }
    return undefined;
  }

  /** 作業の終わりの知らせ（G2）。run-name から依頼を引き、終わり方で分ける。応答の後に呼ぶ。 */
  async workflowRunCompleted(run: WorkflowRunCompleted): Promise<void> {
    // 応答の後に処理を続けられる長さ（G3 の読み直しと送り直しの予算）は、ここ（応答の直後）から数える。
    const startedAt = this.deps.clock.now().getTime();
    const where = `repo=${run.repo} run=${run.runId ?? "?"}`;
    const ref = parseWorkRunName(run.displayTitle);
    if (ref === undefined) {
      this.log(`作業の終わりの知らせから依頼を引けないので何もしない（run-name が雛形の形でない）: ${where}`);
      return;
    }
    const all = await this.deps.storage.list<MessageRecord>({ prefix: MESSAGE_PREFIX });
    let found: [string, RequestRecord] | undefined;
    let sameIssue = false;
    for (const [key, record] of all) {
      if (record.kind !== "request" || record.issue?.number !== ref.issue || record.repo.toLowerCase() !== run.repo.toLowerCase()) continue;
      sameIssue = true;
      if (record.workCommentId === ref.commentId) {
        found = [key, record];
        break;
      }
    }
    const what = `${where} issue=#${ref.issue} comment=${ref.commentId} conclusion=${run.conclusion}`;
    if (found === undefined) {
      this.log(
        sameIssue
          ? `作業を頼むコメントで起動した実行でないので何もしない: ${what}`
          : `作業の終わりの知らせから依頼を引けないので何もしない（受付の記録に無い課題）: ${what}`,
      );
      return;
    }
    const [key, record] = found;
    if (record.state !== "作業中") {
      this.log(`依頼は既に「${record.state}」なので作業の終わりの知らせには何もしない: ${what}`);
      return;
    }
    const outcome = workOutcome(run.conclusion);
    if (outcome === "cut") {
      await this.cutWork(key, record, what, startedAt + AFTER_BUDGET_MS);
      return;
    }
    if (outcome === "failure") {
      await this.failWork(key, record, `作業が失敗で終わった: ${what}`, startedAt + AFTER_BUDGET_MS);
      return;
    }
    await this.returnResult(key, record, what, startedAt);
  }

  /** `作業中` の依頼を `失敗した` にし、書き換えた側だけがスレッドと課題に書く。 */
  private async failWork(key: string, record: RequestRecord, reason: string, deadline?: number): Promise<void> {
    const failed = await this.update(key, (r) => {
      if (r.state !== "作業中" || r.workCommentId !== record.workCommentId) return false;
      r.state = "失敗した";
      return true;
    });
    if (failed === undefined) return;
    this.log(reason);
    await this.reportFailure(failed, deadline);
  }

  /**
   * 打ち切り（G5）: 作業が取り消しか時間切れで終わった `作業中` の依頼を `打ち切った` にし、書き換えた側だけが
   * スレッドに「打ち切った」とリンクを 1 回返し、課題にリンクを除いた同じ文を 1 回書く。取り消しと時間切れは見分けない（Q-S-021）。
   * 返信が届かなくても送り直さず（Q-S-066）、課題に書けなくてもスレッドには書き、どちらもログに残す（G5 の「エラー」）。
   */
  private async cutWork(key: string, record: RequestRecord, what: string, deadline: number): Promise<void> {
    const cut = await this.update(key, (r) => {
      if (r.state !== "作業中" || r.workCommentId !== record.workCommentId) return false;
      r.state = "打ち切った";
      return true;
    });
    if (cut === undefined) return;
    const issue = cut.issue;
    // 打ち切った理由（取り消しか時間切れか）はログに残す（request.md の「返す文」）。
    this.log(`作業が取り消しか時間切れで終わったので打ち切った: ${what}`);
    if (issue === undefined) return; // `作業中` の依頼は課題を持つ（作業を頼むコメントの ID で引いた依頼）。
    await this.writeEnd(cut, "打ち切り", cutReply(issue), { number: issue.number, text: cutText(issue.number) }, deadline, true);
  }

  /** p を ms ミリ秒まで待つ。決着しなければ TIMED_OUT（p は捨てる）。 */
  private async withTimeout<T>(ms: number, p: Promise<T>): Promise<T | typeof TIMED_OUT> {
    void p.catch(() => undefined); // 期限の後に p が投げても、決着していない例外にしない。
    const stop = new AbortController();
    try {
      return await Promise.race([p, this.deps.clock.sleep(Math.max(0, ms), stop.signal).then((): typeof TIMED_OUT => TIMED_OUT)]);
    } finally {
      stop.abort();
    }
  }

  /** 課題のコメントを全部読む（1 回）。1 回の呼び出しは期限（readDeadline と READ_TIMEOUT_MS の早いほう）で打ち切る。読めなければ undefined。 */
  private async readComments(r: RequestRecord, issueNumber: number, readDeadline: number): Promise<IssueCommentLike[] | undefined> {
    const out: IssueCommentLike[] = [];
    for (let page = 1; page <= COMMENT_PAGES_LIMIT; page++) {
      let res;
      try {
        const timeout = Math.min(READ_TIMEOUT_MS, readDeadline - this.deps.clock.now().getTime());
        res = await this.withTimeout(timeout, this.deps.github.request("GET", `/repos/${r.repo}/issues/${issueNumber}/comments?per_page=${COMMENTS_PER_PAGE}&page=${page}`));
      } catch (error) {
        this.log(`課題のコメントを読めなかった（${errorText(error)}）: repo=${r.repo} issue=#${issueNumber}`);
        return undefined;
      }
      if (res === TIMED_OUT) {
        this.log(`課題のコメントを読めなかった（GitHub が応えない）: repo=${r.repo} issue=#${issueNumber}`);
        return undefined;
      }
      const comments = res.status === 200 ? readIssueComments(res.body) : undefined;
      if (comments === undefined) {
        this.log(`課題のコメントを読めなかった（GitHub が ${res.status} を返した: ${githubMessage(res.body)}）: repo=${r.repo} issue=#${issueNumber}`);
        return undefined;
      }
      out.push(...comments);
      if (!Array.isArray(res.body) || res.body.length < COMMENTS_PER_PAGE) return out;
    }
    return out;
  }

  /**
   * 成功の知らせ（G3）: 知らせを受けた時点の課題のコメントを読み（読めなければ予算の中で読み直す）、その依頼の結果のコメントがあれば
   * `結果を返した` にしてリンクと最大 3 項目の要約を返し、無ければ失敗にする（G2 の「エラー」・Q-S-020）。読めないまま諦めたら状態を変えない
   * （待つ時間を過ぎた見回りが失敗にする。G3 の「呼ぶ側の分岐」）。
   */
  private async returnResult(key: string, record: RequestRecord, what: string, startedAt: number): Promise<void> {
    const issue = record.issue;
    if (issue === undefined) return;
    const readDeadline = startedAt + READ_BUDGET_MS;
    let comments: IssueCommentLike[] | undefined;
    for (;;) {
      comments = await this.readComments(record, issue.number, readDeadline);
      if (comments !== undefined) break;
      if (this.deps.clock.now().getTime() + READ_RETRY_INTERVAL_MS >= readDeadline) {
        this.log(`作業が成功で終わったが、課題のコメントを読めないまま読み直しを諦めた（待つ時間を過ぎたら見回りが失敗にする）: ${what}`);
        return;
      }
      await this.deps.clock.sleep(READ_RETRY_INTERVAL_MS);
    }
    const result = findResultComment(comments, record.marker, record.workCommentId);
    if (result === undefined) {
      await this.failWork(key, record, `作業が成功で終わったが、その依頼の結果のコメントが無い: ${what}`, startedAt + AFTER_BUDGET_MS);
      return;
    }
    const done = await this.update(key, (r) => {
      if (r.state !== "作業中" || r.workCommentId !== record.workCommentId) return false;
      r.state = "結果を返した";
      return true;
    });
    if (done === undefined) return;
    await this.replyResult(done, result, startedAt, `${what} result=${result.url}`);
  }

  private async replyResult(done: RequestRecord, result: IssueCommentLike, startedAt: number, what: string): Promise<void> {
    this.log(`結果を返す: ${what}`);
    // 返す文（F3 の入出力・エラー・境界の細部）: 1 行目はリンク（GitHub が返した URL だけなので伏せない）、要約は伏せてから逃がす。
    // 全文（伏せた後）が上限を超えるなら、初めから要約を付けずにリンクだけを返す。
    const headline = resultHeadlineFor(result.url, done);
    const summary = summaryLines(result.body).map((line) => redact(line, this.secrets));
    const linkOnly = resultReplyText(headline, []);
    let text = linkOnly;
    if (summary.length > 0) {
      const full = resultReplyText(headline, summary);
      if (codePoints(full) <= RESULT_REPLY_LIMIT) text = full;
      else this.log(`要約つきの返信が上限（${RESULT_REPLY_LIMIT} 字）を超えるので、リンクだけを返す（${codePoints(full)} 字）: ${what}`);
    }
    await this.deliverResult(done, text, linkOnly, startedAt + AFTER_BUDGET_MS, what);
  }

  /**
   * 結果の返信を送る。Slack が要約つきの返信を通信の失敗・混雑でない理由で断れば、リンクだけで送り直す。
   * 届かなければ時間をおいて送り直し、予算を過ぎたら諦めてログに残す（G3 の「エラー」。依頼の状態は `結果を返した` のまま）。
   */
  private async deliverResult(r: RequestRecord, first: string, linkOnly: string, replyDeadline: number, what: string): Promise<void> {
    let text = first;
    for (;;) {
      const outcome = await this.postResult(r, text, replyDeadline);
      if (outcome === "delivered") {
        this.log(`スレッドに結果を返した: ${what}`);
        return;
      }
      if (outcome === "refused" && text !== linkOnly) {
        this.log(`Slack が要約つきの返信を断ったので、リンクだけで送り直す: ${what}`);
        text = linkOnly;
        continue;
      }
      if (this.deps.clock.now().getTime() + REPLY_RETRY_INTERVAL_MS >= replyDeadline) {
        this.log(`スレッドに結果を返せないまま、送り直しを諦めた（課題の結果のコメントは残る）: ${what}`);
        return;
      }
      await this.deps.clock.sleep(REPLY_RETRY_INTERVAL_MS);
    }
  }

  /** 結果の返信を 1 回送る（Markdown として渡す。F3 の入出力・Q-S-048）。 */
  private async postResult(r: RequestRecord, text: string, replyDeadline: number): Promise<ReplyOutcome> {
    const where = `channel=${r.channel} thread=${r.threadTs}`;
    try {
      // 1 回の送信も予算の残りで打ち切る（予算を越えて処理を続けない）。読み直しは予算の残りに 1 回の送信の長さを残して諦めるので、最初の 1 回は REPLY_TIMEOUT_MS まで待てる。
      const timeout = Math.min(REPLY_TIMEOUT_MS, Math.max(1, replyDeadline - this.deps.clock.now().getTime()));
      const res = await this.withTimeout(timeout, this.deps.slack.call("chat.postMessage", { channel: r.channel, thread_ts: r.threadTs, markdown_text: text }));
      if (res === TIMED_OUT) {
        this.log(`スレッドに結果を返せなかった（Slack が応えない）: ${where}`);
        return "unreachable";
      }
      if (res.status === 200 && res.body["ok"] === true) return "delivered";
      this.log(`スレッドに結果を返せなかった: ${where}（${res.status} ${String(res.body["error"] ?? "")}）`);
      // 通信の失敗・混雑は、応答が届かないこと（例外・期限切れ。JSON の読めない応答は口が投げる）と、混雑を理由に断ること（429）だけ。
      // Slack が応答を返して断ったほかの理由は、状態が 5xx でも「通信の失敗・混雑でない理由」（F3 の「エラー」・F3-25 の internal_error・service_unavailable）。
      return res.status === 429 ? "unreachable" : "refused";
    } catch (error) {
      this.log(`スレッドに結果を返せなかった: ${where}（${errorText(error)}）`);
      return "unreachable";
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function threadKey(r: { channel: string; threadTs: string }): string {
  return `${r.channel.toLowerCase()}:${r.threadTs}`;
}

/** 依頼の記録のうち、作業の起動のしかたで変わる欄。 */
function workFields(setting: ChannelSetting, channel: string, ts: string, operations?: Operation[]): Pick<RequestRecord, "marker" | "routine" | "operations"> {
  if (setting.routineApprovers === undefined) return { marker: resultMarker(channel, ts) };
  const marker = routineMarker(channel, ts);
  return operations === undefined ? { marker, routine: "reference" } : { marker, routine: "write", operations };
}

function failureText(r: RequestRecord, issue: { number: number }): string {
  return r.routine === undefined ? failedText(issue) : routineFailedText(issue.number, r);
}

function githubMessage(body: unknown): string {
  if (typeof body === "object" && body !== null && typeof (body as Record<string, unknown>)["message"] === "string") {
    return (body as Record<string, string>)["message"]!;
  }
  return typeof body === "string" ? body.slice(0, 200) : "";
}

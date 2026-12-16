// G2 GitHub Actions に作業を頼む（クラウドの形。docs/v1/spec/cloud.md の「G2」と「共通」の「結果のコメントの印」）。
// 作業の終わりの知らせ（workflow_run の completed）の読み方と、どの依頼の作業かの引き方、結果のコメントの見分け方。
// 外の世界には触らない（読むだけの関数）。

import { SUMMARY_HEADING } from "./text.js";

/**
 * workflow の雛形（D1・#109）が書く `run-name`。作業の終わりの知らせ（`workflow_run.display_title`）から、
 * どの課題のどの作業を頼むコメントで起動した実行かを引けるようにする（cli.md の D1・cloud.md の設計メモ）。
 * 作業を頼むコメントの ID で引くので、受付が課題に付けたほかのコメントで作られた実行は、どの依頼にも当たらない（G2-7）。
 * 雛形はこの文字列をそのまま写す。
 */
export const WORK_RUN_NAME = "slackbot: issue #${{ github.event.issue.number }} comment ${{ github.event.comment.id }}";

/** 雛形の実行を起こすイベント（D1。作業を頼むコメント）。 */
export const WORK_RUN_EVENT = "issue_comment";

/**
 * 雛形の workflow のファイルの置き場所（D1・#109 はこの場所に置く）。作業のリポジトリのほかの workflow が issue_comment で動き、
 * その display_title（run-name の無い workflow では課題の題になりうる）が雛形の形でも、依頼に当てない。
 */
export const WORK_WORKFLOW_PATH = ".github/workflows/slackbot.yml";

const RUN_NAME_PATTERN = /^slackbot: issue #([1-9]\d{0,15}) comment ([1-9]\d{0,19})$/;

/** run-name を評価した値から、課題の番号と作業を頼むコメントの ID を読む。形に合わなければ undefined。 */
export function parseWorkRunName(displayTitle: string): { issue: number; commentId: number } | undefined {
  const m = RUN_NAME_PATTERN.exec(displayTitle);
  if (m === null) return undefined;
  const issue = Number(m[1]);
  const commentId = Number(m[2]);
  if (!Number.isSafeInteger(issue) || !Number.isSafeInteger(commentId)) return undefined;
  return { issue, commentId };
}

/** 作業の終わりの知らせ（workflow_run の completed）から読む値。 */
export interface WorkflowRunCompleted {
  /** 作業のリポジトリ（owner/name）。 */
  repo: string;
  /** 実行の ID（ログに残す）。 */
  runId: number | undefined;
  /** run-name を評価した値。 */
  displayTitle: string;
  /** 終わり方（success・failure・cancelled・timed_out など）。 */
  conclusion: string;
}

/**
 * workflow_run の知らせの本文を読む。action が completed でなければ "not-completed"、形が違えば undefined。
 * 値は GitHub の資料の workflow_run の知らせの形（action・workflow_run.display_title・workflow_run.conclusion・repository.full_name）。
 */
export function readWorkflowRun(payload: unknown): WorkflowRunCompleted | "not-completed" | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  const p = payload as Record<string, unknown>;
  if (p["action"] !== "completed") return "not-completed";
  const run = p["workflow_run"];
  const repository = p["repository"];
  if (typeof run !== "object" || run === null || typeof repository !== "object" || repository === null) return undefined;
  const r = run as Record<string, unknown>;
  const repo = (repository as Record<string, unknown>)["full_name"];
  const displayTitle = r["display_title"];
  const conclusion = r["conclusion"];
  if (typeof repo !== "string" || typeof displayTitle !== "string" || typeof conclusion !== "string") return undefined;
  // 雛形はコメント（issue_comment）でだけ起動する。ほかのイベントの実行（PR の題・コミットの件名が display_title になる）は、
  // 題が雛形の形でも作業を頼むコメントで起動した実行ではないので引かない。
  if (r["event"] !== WORK_RUN_EVENT || r["path"] !== WORK_WORKFLOW_PATH) return undefined;
  const id = r["id"];
  return { repo, runId: typeof id === "number" ? id : undefined, displayTitle, conclusion };
}

/** 作業の終わり方の分け方（G2 の「エラー」）。取り消しと時間切れは G5 が受ける。 */
export type WorkOutcome = "success" | "cut" | "failure";

export function workOutcome(conclusion: string): WorkOutcome {
  if (conclusion === "success") return "success";
  if (conclusion === "cancelled" || conclusion === "timed_out") return "cut";
  return "failure";
}

/**
 * 作業（claude-code-action）が結果のコメントを書くアカウント。workflow の雛形は Claude の GitHub アプリを使う（Q-S-024）ので、
 * そのアプリの bot が書く。ほかの人が書いた、印の付いたコメントは結果にしない（共通「結果のコメントの印」・Q-S-067）。
 */
export const WORK_ACCOUNT_LOGIN = "claude[bot]";

/** 課題のコメント（GitHub の REST の issue comment の 1 件のうち、使う値）。 */
export interface IssueCommentLike {
  id: number;
  body: string;
  url: string;
  login: string;
}

/** GitHub の REST が返した課題のコメントの一覧を読む。形が違う要素は飛ばし、一覧でなければ undefined。 */
export function readIssueComments(body: unknown): IssueCommentLike[] | undefined {
  if (!Array.isArray(body)) return undefined;
  const out: IssueCommentLike[] = [];
  for (const c of body) {
    if (typeof c !== "object" || c === null) continue;
    const o = c as Record<string, unknown>;
    const user = o["user"];
    const login = typeof user === "object" && user !== null ? (user as Record<string, unknown>)["login"] : undefined;
    if (typeof o["id"] !== "number" || typeof o["body"] !== "string" || typeof o["html_url"] !== "string" || typeof login !== "string") continue;
    out.push({ id: o["id"], body: o["body"], url: o["html_url"], login });
  }
  return out;
}

export function findResultComment(
  comments: readonly IssueCommentLike[],
  request: { repo: string; marker: string; workCommentId?: number },
  runId: number | undefined,
): IssueCommentLike | undefined {
  const runLink = runId === undefined ? undefined : `](https://github.com/${request.repo.toLowerCase()}/actions/runs/${runId})`;
  return comments.find((comment) => {
    if (comment.id === request.workCommentId || comment.login !== WORK_ACCOUNT_LOGIN) return false;
    if (comment.body.includes(request.marker)) return true;
    const lines = comment.body.split(/\r?\n/);
    return runLink !== undefined && lines[0]?.toLowerCase().includes(runLink) === true
      && lines.some((line) => line.trim() === SUMMARY_HEADING);
  });
}

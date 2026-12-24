// Routine のセッションが課題に書いた結果のコメントを、GitHub の issue_comment の webhook から見つける（#276）。
import type { IssueCommentLike } from "./workflow.js";

export interface CreatedComment extends IssueCommentLike {
  repo: string;
  issue: number;
}

export interface ExpectedResult {
  repo: string;
  issue: number;
  /** 推測できない値を含み、Routine に渡す text にだけ書く印。 */
  marker: string;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** 署名を確かめた後の webhook の本文を読み込む。新しいコメントでなければ undefined。 */
export function readCreatedComment(payload: unknown): CreatedComment | undefined {
  const p = record(payload);
  if (p["action"] !== "created") return undefined;
  const comment = record(p["comment"]);
  const repo = record(p["repository"])["full_name"];
  const issue = record(p["issue"])["number"];
  const login = record(comment["user"])["login"];
  const { id, body, html_url: url } = comment;
  if (typeof repo !== "string" || typeof issue !== "number" || typeof login !== "string") return undefined;
  if (typeof id !== "number" || typeof body !== "string" || typeof url !== "string") return undefined;
  return { repo, issue, id, body, url, login };
}

export function isRoutineResult(comment: CreatedComment, expected: ExpectedResult): boolean {
  return (
    comment.issue === expected.issue &&
    comment.repo.toLowerCase() === expected.repo.toLowerCase() &&
    comment.body.includes(expected.marker)
  );
}

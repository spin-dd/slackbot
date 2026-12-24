import { type Operation, operationsText } from "./approval.js";
import type { RequestRecord } from "./reception.js";

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function routineMarker(channelId: string, ts: string): string {
  return `[slackbot-request: ${channelId}-${ts}-${randomHex(16)}]`;
}

export const APPROVAL_REPLIES = {
  withoutCode: "登録案に表示された「承認 <番号>」の形で、番号を付けて返信してください",
  notCurrent: "承認の番号が違うか、期限が切れています。登録は実行していません。必要な場合は、もう一度登録案の作成を依頼してください",
  notApprover: "このチャンネルで承認できる人に設定されていません。登録は実行していません。承認できる人が返信してください",
  noApprovers: "このチャンネルには承認できる人が設定されていないため、登録は実行できません",
  invalidProposal: "登録案の形式が正しくないため、承認できません。登録は実行していません。操作を分けるか内容を短くして、もう一度依頼してください",
} as const;

export function proposalReply(operations: readonly Operation[], code: string): string {
  return `次の操作には承認が必要です。内容を確認し、実行する場合は、承認できる人が 24 時間以内に、このスレッドで bot にメンションして「承認 ${code}」と返信してください。\n\n${operationsText(operations)}`;
}

export function approvedText(operations: readonly Operation[]): string {
  return `承認された操作を実行します。\n\n${operationsText(operations)}`;
}

export function routineFailedText(issueNumber: number, { routine, routineRequested }: Pick<RequestRecord, "routine" | "routineRequested">): string {
  if (routineRequested !== true) {
    const next = routine === "write" ? "登録は実行していません。もう一度登録案の作成を依頼してください" : "もう一度依頼してください";
    return `課題 #${issueNumber} の作業を開始できませんでした。claude.ai の Routines の設定と利用回数を確認してから、${next}`;
  }
  return routine === "write"
    ? `課題 #${issueNumber} の登録が完了したか確認できませんでした。もう一度依頼する前に、登録先と claude.ai の Routines の実行履歴を確認してください`
    : `課題 #${issueNumber} の結果を確認できませんでした。課題と claude.ai の Routines の実行履歴を確認してください`;
}

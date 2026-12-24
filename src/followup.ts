// F4 続きの依頼を、F2（対応を頼む）・F3（結果を返す）に渡す写し（docs/v1/spec/request.md の「F4 続きの依頼を受け付ける」）。
// 受付（src/accept.ts の Receiver）が `対応中` にした依頼を、新しい依頼でも続きの依頼でも同じ形で F2・F3 の依頼に写す。
// 続きの依頼は、返信をスレッドの親に返し、頼み文の対応する範囲を続きの依頼のコメントに限る（F2 の入出力・F2-9）。
// src/work.ts の workItemFromAccepted・src/result.ts の resultItemFromAccepted はスレッドの外の依頼だけを写すので、受付の startWork からはこちらを使う。
import type { AcceptedRequest, ChannelSetting, RequestState } from "./accept.js";
import type { IssueComment, ResultItem } from "./result.js";
import type { WorkItem } from "./work.js";

/**
 * 受付が `対応中` にした依頼（新しい依頼・続きの依頼）を F2 の依頼に写す。
 */
export function workItemFromRequest(
  request: AcceptedRequest,
  finish: (request: AcceptedRequest, state: RequestState) => void,
): WorkItem {
  if (request.issue === undefined) throw new Error("課題の無い依頼は対応を頼めない");
  if (request.threadTs !== undefined && request.followUpCommentUrl === undefined) {
    throw new Error("続きの依頼のコメントの無い続きの依頼は対応を頼めない");
  }
  return {
    channel: request.channel,
    issue: request.issue,
    ts: request.ts,
    threadTs: request.threadTs ?? request.ts,
    followUpCommentUrl: request.followUpCommentUrl,
    report: request.report,
    state: () => request.state,
    finish: (state) => finish(request, state),
  };
}

/** 受付が `対応中` にした依頼を F3 の依頼に写す。受け付けたことの返信が届いていなければ、F3 が結果の返信に課題へのリンクを添える。 */
export function resultItemFromRequest(
  request: AcceptedRequest,
  finish: (request: AcceptedRequest, state: RequestState) => void,
  resultFound?: (request: AcceptedRequest, comment: IssueComment) => void,
  /** F9: 課題ごとの worktree で動かすときの、作業フォルダを差し替えたチャンネルの設定。 */
  channel: ChannelSetting = request.channel,
): ResultItem {
  const item: ResultItem = { ...workItemFromRequest(request, finish), channel, workdirs: [request.channel.workdir], noticeDelivered: request.createdNoticeDelivered };
  return resultFound === undefined ? item : { ...item, resultFound: (comment) => resultFound(request, comment) };
}

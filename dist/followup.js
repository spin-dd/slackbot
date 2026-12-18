/**
 * 受付が `対応中` にした依頼（新しい依頼・続きの依頼）を F2 の依頼に写す。
 * launchFailed は、F2 が Claude Code を起動できなかったと決めたときに呼ぶ受付の口（F8: 承認を作業の前に戻す。F8-34）。
 */
export function workItemFromRequest(request, finish, launchFailed) {
    if (request.issue === undefined)
        throw new Error("課題の無い依頼は対応を頼めない");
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
        launchFailed: launchFailed === undefined ? undefined : () => launchFailed(request),
    };
}
/** 受付が `対応中` にした依頼を F3 の依頼に写す。受け付けたことの返信が届いていなければ、F3 が結果の返信に課題へのリンクを添える。 */
export function resultItemFromRequest(request, finish, resultFound, launchFailed) {
    const item = { ...workItemFromRequest(request, finish, launchFailed), noticeDelivered: request.createdNoticeDelivered };
    return resultFound === undefined ? item : { ...item, resultFound: (comment) => resultFound(request, comment) };
}

import { TERMINAL_STATES } from "./accept.js";
import { isSlackRefusal } from "./deps.js";
import { redact } from "./redact.js";
import { SUMMARY_MARK, resultMarker, workItemFromAccepted } from "./work.js";
/** 要約つきの返信の長さの上限（Slack の markdown_text の上限。コードポイントの数。F3 の「境界の細部」）。 */
export const RESULT_REPLY_LIMIT = 12_000;
/** 要約の行の数。 */
export const SUMMARY_LINES = 3;
/** 課題を読み直す間隔（ミリ秒）。内部の値。 */
export const POLL_INTERVAL_MS = 10_000;
/** スレッドへの返信を送り直す間隔（ミリ秒）。内部の値。 */
export const RETRY_INTERVAL_MS = 5_000;
/** F1 が受け付けた依頼を F3 の依頼に写す。 */
export function resultItemFromAccepted(request, finish) {
    return { ...workItemFromAccepted(request, finish), noticeDelivered: request.createdNoticeDelivered };
}
const BLANK = /^\p{White_Space}*$/u;
function isMarkLine(line) {
    return line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") === SUMMARY_MARK;
}
/**
 * 結果のコメントから 3 行の要約を取る（F3 の入出力・境界値・Q-S-031）。
 * 最初の目印の行の後の、空白だけでない先頭の 3 行。後の目印の行は数えずに飛ばす。目印が無ければ空。
 */
export function summaryLines(body) {
    const lines = body.split(/\r?\n/);
    const start = lines.findIndex(isMarkLine);
    if (start < 0)
        return [];
    const out = [];
    for (const line of lines.slice(start + 1)) {
        if (out.length >= SUMMARY_LINES)
            break;
        if (BLANK.test(line) || isMarkLine(line))
            continue;
        out.push(line);
    }
    return out;
}
/**
 * Markdown として渡す要約の 1 行の書き方: `<` と `&` を `\` で逃がす（Slack の書式の記号・`<!channel>` にさせず、書いたとおりの文字に見せる）。
 * `<`・`&` の直前に続く `\` は倍にしてから逃がす（`\<` の `\` が逃がしの `\` を打ち消さないように。CommonMark では `\\` が 1 つの `\` になる）。
 * Markdown の記号（`**`・`#` など）はそのまま渡して Slack に整形させる（Q-S-048）。
 */
export function escapeSummaryLine(line) {
    return line.replace(/(\\*)([<&])/g, (_, bs, c) => `${bs}${bs}\\${c}`);
}
function mdLink(url) {
    return `[${url}](${url})`;
}
/** 返信の 1 行目（「結果: 」とリンク。課題を立てたときの返信が届いていなければ課題へのリンクも）。 */
export function resultHeadline(commentUrl, issue) {
    const head = `結果: ${mdLink(commentUrl)}`;
    return issue === undefined ? head : `${head} 課題 #${issue.number} ${mdLink(issue.url)}`;
}
/** Slack に渡す返信の全文。要約の行は空行で分ける。 */
export function resultReplyText(headline, summary) {
    return [headline, ...summary.map(escapeSummaryLine)].join("\n\n");
}
/** 文字の数（Unicode のコードポイント）。 */
export function codePoints(text) {
    let n = 0;
    for (const _ of text)
        n += 1;
    return n;
}
/** 課題のコメントのうち、その依頼の結果のコメント（その依頼の印を含み、bot が付けたコメントでないもの）の最初の 1 件。 */
export function findResultComment(comments, item) {
    const marker = resultMarker(item.channel.id, item.ts);
    return comments.find((c) => c.body.includes(marker) && !(item.followUpCommentUrl !== undefined && c.url === item.followUpCommentUrl));
}
/** gh の出力を課題のコメントの一覧に読む。形が違えば undefined。 */
export function parseComments(stdout) {
    let comments;
    try {
        comments = JSON.parse(stdout).comments;
    }
    catch {
        return undefined;
    }
    if (!Array.isArray(comments))
        return undefined;
    const out = [];
    for (const c of comments) {
        if (typeof c !== "object" || c === null)
            continue;
        const { body, url, createdAt } = c;
        if (typeof body !== "string" || typeof url !== "string")
            continue;
        out.push({ body, url, createdAt: typeof createdAt === "string" ? createdAt : undefined });
    }
    return out;
}
/** F3 の本体。1 つの bot（PC の形）に 1 つ作る。 */
export class ResultReturner {
    deps;
    settings;
    logger;
    journal;
    /** 結果を返すと決めた依頼の印（チャンネルの ID の小文字・発言の時刻）。同じ依頼に 2 回返さない。 */
    returned = new Set();
    constructor(deps, settings, logger, journal) {
        this.deps = deps;
        this.settings = settings;
        this.logger = logger;
        this.journal = journal;
    }
    log(line) {
        this.logger.log(`結果: ${line}`);
    }
    /** 課題のコメントを読む。読めなければ undefined（理由はログ）。 */
    async readComments(item) {
        const where = `repo=${item.channel.repo} issue=#${item.issue.number}`;
        let result;
        try {
            result = await this.deps.github.gh(["issue", "view", String(item.issue.number), "--repo", item.channel.repo, "--json", "comments"]);
        }
        catch (error) {
            this.log(`課題のコメントを読めない（gh を走らせられない）: ${where}（${errorText(error)}）`);
            return undefined;
        }
        if (result.code !== 0) {
            this.log(`課題のコメントを読めない（gh が ${result.code} で終わった）: ${where}（${oneLine(result.stderr)}）`);
            return undefined;
        }
        const comments = parseComments(result.stdout);
        if (comments === undefined)
            this.log(`課題のコメントを読めない（gh の出力の形が違う）: ${where}`);
        return comments;
    }
    /** 課題を 1 回読み、その依頼の結果のコメントがあれば返す。 */
    async poll(item) {
        if (item.state() !== "対応中")
            return "対応中でない";
        const comments = await this.readComments(item);
        if (comments === undefined)
            return "読めない";
        const found = findResultComment(comments, item);
        if (found === undefined)
            return "まだ無い";
        return this.returnResult(item, found);
    }
    /** 依頼が対応中のあいだ、課題を読み続け、結果のコメントを見つけたら返す（読めなければ待って読み直す）。 */
    async watch(item) {
        for (;;) {
            const outcome = await this.poll(item);
            if (outcome !== "読めない" && outcome !== "まだ無い")
                return outcome;
            await this.deps.clock.sleep(POLL_INTERVAL_MS);
        }
    }
    /**
     * 見つけた結果のコメントを返す: 依頼を `結果を返した` にして（既に終わりの状態なら何もしない）、スレッドに返す。
     * 返信は、見つけた時刻からの経過の秒（切り捨て）が時間の上限以下のあいだ送り直す。依頼の状態は送り直しに依らない。
     */
    async returnResult(item, comment) {
        const key = `${item.channel.id.toLowerCase()}:${item.ts}`;
        const where = `channel=${item.channel.id} thread=${item.threadTs} issue=#${item.issue.number} comment=${comment.url}`;
        if (this.returned.has(key) || TERMINAL_STATES.has(item.state())) {
            this.log(`返さない（依頼は既に ${item.state()}）: ${where}`);
            return "返さない";
        }
        this.returned.add(key);
        item.finish("結果を返した");
        if (item.state() !== "結果を返した") {
            this.log(`返さない（依頼は既に ${item.state()}）: ${where}`);
            return "返さない";
        }
        const foundAt = this.deps.clock.now().getTime();
        try {
            await this.journal?.finished(item, "結果を返した");
        }
        catch (error) {
            this.log(`依頼の記録に書けなかった: ${where}（${errorText(error)}）`);
        }
        // 伏せる値（P-1・Q-S-026）: トークン・作業フォルダのパス・ホームのパス。根（`/`）だけのパスは伏せない（全部の `/` が消える）。
        const paths = [item.channel.workdir, this.settings.homeDir ?? ""].map(trimSlash).filter((p) => p.length > 1);
        const values = [...this.settings.secrets, ...paths];
        // 1 行目は GitHub が返した URL だけで、PC のパスもトークンも書かないので伏せない（伏せると URL の途中が「（伏せました）」に変わりうる）。
        const headline = resultHeadline(comment.url, item.noticeDelivered === false ? item.issue : undefined);
        const summary = summaryLines(comment.body).map((line) => redact(line, values));
        const linkOnly = resultReplyText(headline, []);
        let text = linkOnly;
        if (summary.length > 0) {
            const full = resultReplyText(headline, summary);
            if (codePoints(full) <= RESULT_REPLY_LIMIT)
                text = full;
            else
                this.log(`要約つきの返信が上限（${RESULT_REPLY_LIMIT} 字）を超えるので、リンクだけを返す（${codePoints(full)} 字）: ${where}`);
        }
        const deadline = foundAt + (this.settings.limitSeconds + 1) * 1000 - 1; // 経過の秒（切り捨て）が上限と同じ最後の瞬間
        for (;;) {
            const now = this.deps.clock.now().getTime();
            if (now > deadline) {
                this.log(`スレッドに返せないまま時間の上限（${this.settings.limitSeconds} 秒）を超えたので、送り直しを諦める: ${where}`);
                return "諦めた";
            }
            try {
                await this.deps.slack.postMessage({ channel: item.channel.id, threadTs: item.threadTs, text, format: "markdown" });
                this.log(`スレッドに返した: ${where}`);
                return "返した";
            }
            catch (error) {
                if (text !== linkOnly && isSlackRefusal(error)) {
                    this.log(`Slack が要約つきの返信を断ったので、リンクだけで送り直す: ${where}（${errorText(error)}）`);
                    text = linkOnly;
                    continue;
                }
                this.log(`スレッドに返せなかった: ${where}（${errorText(error)}）`);
            }
            const after = this.deps.clock.now().getTime();
            if (after >= deadline) {
                this.log(`スレッドに返せないまま時間の上限（${this.settings.limitSeconds} 秒）に達したので、送り直しを諦める: ${where}`);
                return "諦めた";
            }
            await this.deps.clock.sleep(Math.min(RETRY_INTERVAL_MS, deadline - after));
        }
    }
}
function trimSlash(path) {
    return path.length > 1 ? path.replace(/\/+$/, "") : path;
}
function oneLine(s) {
    return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}
function errorText(error) {
    return oneLine(error instanceof Error ? error.message : String(error));
}

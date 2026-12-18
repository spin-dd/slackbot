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
function trimWhiteSpace(line) {
    return line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}
function isMarkLine(line) {
    return trimWhiteSpace(line) === SUMMARY_MARK;
}
/**
 * 結果のコメントから要約の項目を取る（F3 の入出力・境界値・Q-S-031・Q-R-048）。
 * 最初の目印の行の後の、前後の空白を除くと `- ` で始まる箇条書きの行を、先頭から最大 3 つ（前後の空白を除いた形で）。
 * 空白だけの行と後の目印の行は数えずに飛ばし、箇条書きでも空白だけでもない行（見出し・文の行）に当たったら終える。目印が無ければ空。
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
        const item = trimWhiteSpace(line);
        if (!item.startsWith("- "))
            break;
        out.push(item);
    }
    return out;
}
/**
 * Markdown として渡す要約の 1 行の書き方: `<` と `&` を `\` で逃がす（Slack の書式の記号・`<!channel>` にさせず、書いたとおりの文字に見せる）。
 * `<`・`&` の直前に続く `\` は倍にしてから逃がす（`\<` の `\` が逃がしの `\` を打ち消さないように。CommonMark では `\\` が 1 つの `\` になる）。
 * `<` の直後の `!`・`@`・`#` の前にも `\` を足す（#168）——`markdown_text` では `\<!channel>` が全員へのメンション、`\<@U…>`・`\<#C…>` が
 * メンション・チャンネルの参照になり、`\<\!channel>`・`\<\@U…>`・`\<\#C…>` なら文字のまま見える（テスト用のチャンネルで blocks を読んで確かめた）。
 * コードの中かどうかは見分けない（見分けを誤るとメンションが飛ぶ側に倒れる）。代わりにコードの中の `<@` だけ `\` が見える。
 * `<` の直後が URL の scheme の形（`https:`・`mailto:` など）なら、その `:` の前にも `\` を足す（#177）——`\<https://a|https://b>` は
 * 文字 `https://b`・行き先 `https://a` のリンクになった（テスト用のチャンネルで blocks を読んで確かめた。#168）。`\<https\://a|…>` は CommonMark では
 * `<https://a|…>` の文字になる。Slack が `<…>` をリンクにするのは中身が URL の形のときだけ、という仮説に立つ（`\<\@U…>` はリンクにならなかった）——
 * 仮説と、この形が文字のまま見えることは実機で確かめていない（#177 の BLOCKED）。
 * 最後に、コードの外の逃がした `\<` を `&lt;` にする（#209。`ltOutsideCode`）。行をまたぐコードの中の行は `inCodeBlock` で渡す（`escapeSummaryLines`）。
 * Markdown の記号（`**`・`#` など）はそのまま渡して Slack に整形させる（Q-S-048）。
 */
export function escapeSummaryLine(line, inCodeBlock = false) {
    const escaped = line
        .replace(/(\\*)([<&])/g, (_, bs, c) => `${bs}${bs}\\${c}`)
        .replace(/\\<([!@#])/g, "\\<\\$1")
        .replace(/\\<([A-Za-z][A-Za-z0-9+.-]*):/g, "\\<$1\\:");
    return inCodeBlock ? escaped : ltOutsideCode(escaped);
}
/**
 * コードの外の逃がした `\<` を `&lt;` にする（#209）。太字・斜体の中で `\<` の直後に逃がし（`\!`・`\&` など）や `_`・`*`・`` ` `` が続くと、
 * Slack は `<` を落とした。`&lt;` は段落・箇条・太字・斜体・取り消し線・引用・リンクの文字の中で `<` に見えた（テスト用のチャンネルで blocks を読んで確かめた）。
 * コード（インラインのコード・フェンス・字下げ）の中では `&lt;` が字のまま見えるので `\<` のまま。インラインのコードの見分けは CommonMark の書き方
 * （同じ数の `` ` `` の並びで閉じる。逃がした `` ` `` は始めない）に倣う。どちらの形でも直後の `!`・`@`・`#` と scheme の `:` は逃がしたままなので、
 * 見分けを誤っても見え方が変わるだけで、メンション・参照・リンクにはならない。
 */
function ltOutsideCode(s) {
    let out = "";
    let i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === "\\") {
            // コードの外の逃がし: `\` と次の 1 文字をひとまとまりに読む。
            out += s[i + 1] === "<" ? "&lt;" : s.slice(i, i + 2);
            i += 2;
            continue;
        }
        if (c === "`") {
            let n = 0;
            while (s[i + n] === "`")
                n++;
            const close = closingBackticks(s, i + n, n);
            const end = close < 0 ? i + n : close + n;
            out += s.slice(i, end);
            i = end;
            continue;
        }
        out += c;
        i++;
    }
    return out;
}
/** `from` から先で、ちょうど `n` 個の `` ` `` の並びが始まる位置。無ければ -1。 */
function closingBackticks(s, from, n) {
    let i = from;
    while (i < s.length) {
        if (s[i] !== "`") {
            i++;
            continue;
        }
        let m = 0;
        while (s[i + m] === "`")
            m++;
        if (m === n)
            return i;
        i += m;
    }
    return -1;
}
/**
 * 返信の 1 行目（返す文の表・F3 の入出力・Q-R-048）: `**作業結果** · [GitHub の結果コメント](<コメントへのリンク>)`。
 * 課題を立てたとき・続きの依頼を受け付けたときの返信が届いていなければ、続けて ` · [課題 #N](<課題へのリンク>)` を置く。
 */
export function resultHeadline(commentUrl, issue) {
    const head = `**作業結果** · [GitHub の結果コメント](${commentUrl})`;
    return issue === undefined ? head : `${head} · [課題 #${issue.number}](${issue.url})`;
}
/**
 * 要約の行を逃がす。行は 1 つの Markdown にするので、行をまたぐフェンス（```` ``` ````・`~~~`）の中の行と、
 * 4 桁以上の字下げで始まる行（字下げのコード。タブは 4 の倍数の桁まで進める）はコードの中として扱う（`&lt;` にしない。#209）。
 * 箇条の中では、字下げをその箇条の中身の桁から数える（`- a` の後の `    - b`・`  b` の後の `    **c**` は箇条の続きで、コードでない。テスト用のチャンネルで確かめた）。
 */
export function escapeSummaryLines(summary) {
    let fence;
    // 開いている箇条の中身の桁（入れ子ごと。外側から）。字下げはこの桁から数える（CommonMark）。
    const items = [];
    return summary.map((line) => {
        const { width, rest } = leading(line);
        if (fence !== undefined) {
            const close = /^(`{3,}|~{3,})[ \t]*$/.exec(rest);
            // 閉じのフェンスの字下げは 0〜3 桁まで（4 桁以上の ``` はフェンスの中身。テスト用のチャンネルで確かめた）。
            if (close && width - fence.base <= 3 && close[1][0] === fence.char && close[1].length >= fence.len)
                fence = undefined;
            return escapeSummaryLine(line, true);
        }
        // 中身の桁に届かない行は、その箇条の外（要約の行はどれも行頭の `- ` で始まる箇条なので、続きの段落にはならない）。
        while (items.length > 0 && width < items[items.length - 1])
            items.pop();
        const base = items.length > 0 ? items[items.length - 1] : 0;
        if (width - base >= 4)
            return escapeSummaryLine(line, true); // 字下げのコード
        const open = /^(`{3,}|~{3,})/.exec(rest);
        if (open && !(open[1][0] === "`" && rest.slice(open[1].length).includes("`"))) {
            fence = { char: open[1][0], len: open[1].length, base };
            return escapeSummaryLine(line, true);
        }
        const content = listContentColumn(width, rest);
        if (content !== undefined)
            items.push(content);
        return escapeSummaryLine(line);
    });
}
/** 行頭の空白の桁数（タブは次の 4 の倍数の桁まで進める。CommonMark。`  \t` も 4 桁）と、空白の後ろ。 */
function leading(line) {
    let width = 0;
    let i = 0;
    for (; i < line.length; i++) {
        if (line[i] === " ")
            width++;
        else if (line[i] === "\t")
            width += 4 - (width % 4);
        else
            break;
    }
    return { width, rest: line.slice(i) };
}
/** 箇条の印（`-`・`*`・`+`・`1.`・`1)`）で始まる行なら、その中身の桁。印の後の空白が無いか 5 桁以上なら、印の後ろ 1 桁（CommonMark）。 */
function listContentColumn(width, rest) {
    const m = /^([-*+]|\d{1,9}[.)])/.exec(rest);
    if (!m)
        return undefined;
    const after = rest.slice(m[1].length);
    if (after !== "" && after[0] !== " " && after[0] !== "\t")
        return undefined;
    const markerEnd = width + m[1].length;
    const { width: spaced, rest: text } = leading(" ".repeat(markerEnd) + after);
    const gap = spaced - markerEnd;
    return text === "" || gap >= 5 ? markerEnd + 1 : spaced;
}
/** Slack に渡す返信の全文: 1 行目と、要約があれば空行の後に項目を 1 行ずつ（F3 の入出力・Q-R-048）。 */
export function resultReplyText(headline, summary) {
    return summary.length === 0 ? headline : `${headline}\n\n${escapeSummaryLines(summary).join("\n")}`;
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
        try {
            item.resultFound?.(comment);
        }
        catch (error) {
            this.log(`結果のコメントを見つけた口が投げた: ${where}（${errorText(error)}）`);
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

/** 終わりの状態。ここから戻らない。 */
export const TERMINAL_STATES = new Set(["結果を返した", "打ち切った", "失敗した", "断った"]);
/** スレッドに返す文（共通「返す文」）。 */
export const REPLIES = {
    created: (n, url) => `課題 #${n} を作りました <${url}>`,
    refused: "前の依頼が動いています。終わってから、もう一度依頼してください",
    empty: "依頼の内容を書いて、もう一度メンションしてください",
    noIssueThread: "スレッドの外で依頼してください",
    /** 課題を作れなかったとき（P-2）。パス・トークンを含めない。課題が無いのでリンクは無い。 */
    createFailed: "依頼を課題にできませんでした。`spin-slackbot check` で設定を確かめてから、もう一度依頼してください",
    /** 続きの依頼を受け付けた（F4）。 */
    followUpWritten: (n, commentUrl) => `課題 #${n} に続きの依頼を書きました <${commentUrl}>`,
    /** 続きの依頼を課題に書けなかったとき（P-2・Q-S-059）。パス・トークンを含めない。課題へのリンクを添える。 */
    followUpFailed: (n, issueUrl) => `続きの依頼を課題 #${n} に書けませんでした。\`spin-slackbot check\` で設定を確かめ、課題を確かめてから、もう一度依頼してください <${issueUrl}>`,
};
export const TITLE_PREFIX = "Slack からの依頼: ";
/** 題の長さの上限（コードポイントの数。F1 の「境界の細部」）。 */
export const TITLE_LIMIT = 256;
const WHITE_SPACE_ONLY = /^\p{White_Space}*$/u;
const LEADING_WS = /^\p{White_Space}+/u;
const TRAILING_WS = /\p{White_Space}+$/u;
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** 依頼文の中の @claude（大文字小文字を問わない綴りのすべて）を、作業を起動しない形 `@ claude` に変える（Q-S-046・Q-S-052）。 */
export function neutralizeClaude(text) {
    return text.replace(/@(claude)/giu, "@ $1");
}
/**
 * 本文から依頼文を作る: bot へのメンション `<@bot の ID>` を全部除き（前後の空白は残す）、
 * Slack が置き換えた `&amp;`・`&lt;`・`&gt;` だけを戻し、@claude を変える。
 */
export function requestText(raw, botUserId) {
    const mention = new RegExp(`<@${escapeRegExp(botUserId)}>`, "giu");
    const withoutMention = raw.replace(mention, "");
    const unescaped = withoutMention.replace(/&(amp|lt|gt);/g, (_, name) => (name === "amp" ? "&" : name === "lt" ? "<" : ">"));
    return neutralizeClaude(unescaped);
}
/** 依頼文が空（空白だけ）か。空白は Unicode の White_Space で、幅の無い文字（U+200B・U+FEFF）は含まない。 */
export function isBlank(text) {
    return WHITE_SPACE_ONLY.test(text);
}
function trimWhiteSpace(s) {
    return s.replace(LEADING_WS, "").replace(TRAILING_WS, "");
}
/** 課題の題: 「Slack からの依頼: 」＋空でない最初の行（前後の空白を除く）。コードポイントで 256 文字を超えたら末尾を切る。 */
export function issueTitle(text) {
    const first = text.split(/\r\n|\n|\r/).find((line) => !isBlank(line)) ?? "";
    const title = neutralizeClaude(`${TITLE_PREFIX}${trimWhiteSpace(first)}`);
    const chars = Array.from(title);
    return chars.length > TITLE_LIMIT ? chars.slice(0, TITLE_LIMIT).join("") : title;
}
/** 課題の本文: 依頼文とスレッドへのリンク。 */
export function issueBody(text, threadLink) {
    return `${text}\n\nSlack のスレッド: ${threadLink}\n`;
}
/** 続きの依頼のコメントの本文: 依頼文と、その発言へのリンク（F4 の入出力）。 */
export function followUpBody(text, messageLink) {
    return `${text}\n\nSlack の発言: ${messageLink}\n`;
}
/** Slack の発言の時刻（"1700000000.122999"）をマイクロ秒の整数にする。形が違えば undefined。 */
export function slackTsMicros(ts) {
    const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(ts);
    if (!m)
        return undefined;
    return BigInt(m[1]) * 1000000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}
/**
 * F1 の受け付け。1 つの bot（PC の形）に 1 つ作る。
 * 起動した時刻は作るときに 1 回だけ決め、Slack とつなぎ直しても変えない（F1 の「境界の細部」）。
 */
export class Receiver {
    deps;
    settings;
    logger;
    hooks;
    startedMicros;
    /** 届いた発言の印（チャンネルの ID の小文字・発言の時刻）→ 受け付けた依頼（依頼でない発言は null）。 */
    seen = new Map();
    all = [];
    constructor(deps, settings, startedAt, logger, hooks) {
        this.deps = deps;
        this.settings = settings;
        this.logger = logger;
        this.hooks = hooks;
        // ミリ秒より細かい桁は 0 とする。
        this.startedMicros = BigInt(startedAt.getTime()) * 1000n;
    }
    /** 受け付けた依頼の全部（届いた順）。 */
    requests() {
        return this.all;
    }
    /** F2・F3・F5 が依頼を終わりの状態に進める。終わりの状態からは戻さない。 */
    finish(request, state) {
        const r = this.all.find((x) => x === request);
        if (r === undefined || TERMINAL_STATES.has(r.state) || !TERMINAL_STATES.has(state))
            return;
        r.state = state;
    }
    /** 同じチャンネルに動いている依頼（終わりの状態でない依頼）があるか。 */
    busy(channelId) {
        const id = channelId.toLowerCase();
        return this.all.some((r) => r.channel.id.toLowerCase() === id && !TERMINAL_STATES.has(r.state));
    }
    log(line) {
        this.logger.log(`受付: ${line}`);
    }
    async reply(channel, threadTs, text) {
        try {
            await this.deps.slack.postMessage({ channel, text, threadTs });
            return true;
        }
        catch (error) {
            this.log(`スレッドに返せなかった: channel=${channel} thread=${threadTs}（${errorText(error)}）`);
            return false;
        }
    }
    /**
     * bot へのメンション 1 件を受け付ける。判定は await を挟まずに済ませ（同じ発言・動いている依頼の登録を含む）、
     * 同時に届いた発言でも、先に呼ばれたほうから順に決まる。
     */
    async handleMention(event) {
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
        if (previous !== undefined && !(previous !== null && previous.createFailed)) {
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
        const userId = event.user.toLowerCase();
        if (!this.settings.allowedUsers.some((u) => u.toLowerCase() === userId)) {
            this.log(`反応しない（許可リストに無い）: channel=${event.channel} user=${event.user} ts=${event.ts}`);
            return "許可リストに無い";
        }
        const raw = event.text ?? "";
        if (event.threadTs !== undefined && event.threadTs !== event.ts) {
            const parent = this.threadIssue(channel, event.threadTs);
            if (parent !== undefined) {
                return this.acceptFollowUp(event, event.channel, event.user, key, channel, event.threadTs, parent);
            }
            this.log(`課題の無いスレッド: channel=${event.channel} thread=${event.threadTs} ts=${event.ts}`);
            await this.reply(event.channel, event.threadTs, REPLIES.noIssueThread);
            return "課題の無いスレッド";
        }
        const text = requestText(raw, this.settings.botUserId);
        if (isBlank(text)) {
            this.log(`依頼文が空: channel=${event.channel} ts=${event.ts}`);
            await this.reply(event.channel, event.ts, REPLIES.empty);
            return "依頼文が空";
        }
        const request = {
            channel,
            ts: event.ts,
            user: event.user,
            text,
            state: "受け付けた",
            issue: undefined,
            createdNoticeDelivered: false,
            createFailed: false,
        };
        if (this.busy(channel.id)) {
            request.state = "断った";
            this.all.push(request);
            this.seen.set(key, request);
            this.log(`断った（同じチャンネルに動いている依頼がある）: channel=${event.channel} ts=${event.ts}`);
            await this.reply(event.channel, event.ts, REPLIES.refused);
            return "断った";
        }
        const refusal = this.hooks.refusal?.(channel);
        if (refusal !== undefined) {
            request.state = "断った";
            this.all.push(request);
            this.seen.set(key, request);
            this.log(`断った（同じチャンネルに止まっていない実行がある）: channel=${event.channel} ts=${event.ts}`);
            await this.reply(event.channel, event.ts, refusal);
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
            }
            catch (error) {
                this.log(`課題に書いた口が投げた: channel=${event.channel} ts=${event.ts}（${errorText(error)}）`);
            }
        }
        request.createdNoticeDelivered = await this.reply(event.channel, event.ts, REPLIES.created(issue.number, issue.url));
        if (request.state !== "課題に書いた") {
            // 返信を待つ間に終わりの状態に入った（bot が止まりはじめて打ち切った、など）。対応を頼まない。
            this.log(`対応を頼まない（依頼は既に ${request.state}）: channel=${event.channel} ts=${event.ts}`);
            return "課題を立てた";
        }
        request.state = "対応中";
        try {
            await this.hooks.startWork(request);
        }
        catch (error) {
            this.log(`対応を頼む口が投げた: channel=${event.channel} ts=${event.ts}（${errorText(error)}）`);
        }
        return "課題を立てた";
    }
    /**
     * スレッドに対応する課題（この bot が立てた課題だけ。F1 の「境界値」・Q-S-041）。await を挟まずに決める。
     * 同じ起動で届いたスレッドの親は、メモリの中の依頼で決める——課題を作り終えていない（`受け付けた`）・作れなかった・断った親のスレッドは、
     * 課題の無いスレッドである（F1-28）。同じ起動で届いていない親（bot を再起動した後）は、スレッドの記録から引く（F4 の「再起動」・F4-4）。
     */
    threadIssue(channel, threadTs) {
        const parent = this.seen.get(`${channel.id.toLowerCase()}:${threadTs}`);
        if (parent !== undefined) {
            if (parent === null || parent.issue === undefined || parent.threadTs !== undefined)
                return undefined;
            return { repo: parent.channel.repo, issue: parent.issue };
        }
        const recorded = this.hooks.threads?.find(channel.id, threadTs);
        if (recorded === undefined)
            return undefined;
        if (recorded.repo.toLowerCase() !== channel.repo.toLowerCase()) {
            // 課題を立てた後に channels.yml の作業のリポジトリを書き換えた（Q-D-051 の推奨 A）。
            this.log(`課題の無いスレッドとして扱う（記録の作業のリポジトリ ${recorded.repo} が今の設定 ${channel.repo} と違う）: channel=${channel.id} thread=${threadTs}`);
            return undefined;
        }
        return { repo: recorded.repo, issue: { number: recorded.issue.number, url: recorded.issue.url } };
    }
    /** 課題を立てたスレッドを記録に足す（再起動の後に F4 が引く）。書けなくても続ける。 */
    async rememberThread(request, issue) {
        if (this.hooks.threads === undefined)
            return;
        try {
            await this.hooks.threads.remember({ channel: request.channel.id, ts: request.ts, repo: request.channel.repo, issue });
        }
        catch (error) {
            this.log(`スレッドの記録に書けなかった: channel=${request.channel.id} ts=${request.ts}（${errorText(error)}）`);
        }
    }
    /**
     * F4: 課題のあるスレッドの中のメンションを、続きの依頼として受け付ける。
     * 依頼文が空なら「依頼文が空」、同じチャンネルに動いている依頼があれば断り、無ければ課題にコメントを付けてスレッドに返し、対応を頼む。
     * 判定と登録（同じ発言の印・動いている依頼）は await を挟まずに済ませ、同時に届いた発言でも先に呼ばれたほうから順に決まる（F4-12）。
     * スレッドへの返信は、スレッドの親に返す。
     */
    async acceptFollowUp(event, slackChannel, user, key, channel, threadTs, parent) {
        const where = `channel=${slackChannel} thread=${threadTs} ts=${event.ts}`;
        const text = requestText(event.text ?? "", this.settings.botUserId);
        if (isBlank(text)) {
            this.log(`依頼文が空（続きの依頼）: ${where}`);
            await this.reply(slackChannel, threadTs, REPLIES.empty);
            return "依頼文が空";
        }
        const request = {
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
        if (this.busy(channel.id)) {
            request.state = "断った";
            this.all.push(request);
            this.seen.set(key, request);
            this.log(`断った（同じチャンネルに動いている依頼がある。続きの依頼）: ${where}`);
            await this.reply(slackChannel, threadTs, REPLIES.refused);
            return "断った";
        }
        // F5（#35）の口: 止まっていない local の claude -p の実行があれば、課題にコメントせずに断る（Q-S-047・Q-S-049・F7-11）。
        const refusal = this.hooks.refusal?.(channel);
        if (refusal !== undefined) {
            request.state = "断った";
            this.all.push(request);
            this.seen.set(key, request);
            this.log(`断った（同じチャンネルに止まっていない実行がある。続きの依頼）: ${where}`);
            await this.reply(slackChannel, threadTs, refusal);
            return "断った";
        }
        this.all.push(request);
        this.seen.set(key, request);
        this.log(`続きの依頼を受け付けた: ${where} user=${user} repo=${parent.repo} issue=#${parent.issue.number}`);
        const commentUrl = await this.commentFollowUp(request, parent.repo);
        if (commentUrl === undefined) {
            request.state = "失敗した";
            request.createFailed = true;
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
            }
            catch (error) {
                this.log(`課題に書いた口が投げた: ${where}（${errorText(error)}）`);
            }
        }
        request.createdNoticeDelivered = await this.reply(slackChannel, threadTs, REPLIES.followUpWritten(parent.issue.number, commentUrl));
        if (request.state !== "課題に書いた") {
            // 返信を待つ間に終わりの状態に入った（bot が止まりはじめて打ち切った、など）。対応を頼まない。
            this.log(`対応を頼まない（続きの依頼は既に ${request.state}）: ${where}`);
            return "続きの依頼を書いた";
        }
        request.state = "対応中";
        try {
            await this.hooks.startWork(request);
        }
        catch (error) {
            this.log(`対応を頼む口が投げた: ${where}（${errorText(error)}）`);
        }
        return "続きの依頼を書いた";
    }
    /** 課題に続きの依頼のコメントを付ける。付けられなければ理由をログに残して undefined。本文の長さは bot で比べない（F1 の「境界の細部」と同じ）。 */
    async commentFollowUp(request, repo) {
        const n = request.issue?.number ?? 0;
        const where = `channel=${request.channel.id} ts=${request.ts} repo=${repo} issue=#${n}`;
        let link;
        try {
            link = await this.deps.slack.permalink(request.channel.id, request.ts);
        }
        catch (error) {
            this.log(`続きの依頼を課題に書けなかった（発言へのリンクを取れない）: ${where}（${errorText(error)}）`);
            return undefined;
        }
        let result;
        try {
            result = await this.deps.github.gh(["issue", "comment", String(n), "--repo", repo, "--body-file", "-"], {
                input: followUpBody(request.text, link),
            });
        }
        catch (error) {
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
    /** 課題を立てる。立てられなければ理由をログに残して undefined。 */
    async createIssue(request) {
        const where = `channel=${request.channel.id} ts=${request.ts} repo=${request.channel.repo}`;
        let link;
        try {
            link = await this.deps.slack.permalink(request.channel.id, request.ts);
        }
        catch (error) {
            this.log(`課題を作れなかった（スレッドへのリンクを取れない）: ${where}（${errorText(error)}）`);
            return undefined;
        }
        let result;
        try {
            result = await this.deps.github.gh(["issue", "create", "--repo", request.channel.repo, "--title", issueTitle(request.text), "--body-file", "-"], { input: issueBody(request.text, link) });
        }
        catch (error) {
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
function oneLine(s) {
    return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}
function errorText(error) {
    return oneLine(error instanceof Error ? error.message : String(error));
}

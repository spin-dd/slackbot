// F2 Claude Code に対応を頼む（docs/v1/spec/request.md の「F2 Claude Code に対応を頼む」と「共通」の「許す操作」「結果のコメントの印」「返す文」）。
// 課題に書いた依頼を、チャンネルの実行の方法（cloud なら claude --cloud、local なら claude -p）で、作業フォルダから Claude Code に頼む。
// 起動できなければ・local で結果のコメントを付けずに終わったと分かれば、依頼を `失敗した` にしてスレッドと課題に書く。
// 結果のコメントを読んでスレッドに返すのは F3、時間の上限と残った実行は F5、F2 を F1 につなぐのは C2 の周。
import { createHmac, randomBytes } from "node:crypto";
import { TERMINAL_STATES } from "./accept.js";
import { PLAN_MARKER } from "./report-threads.js";
/** 要約の目印。どの依頼でも同じ文字列（共通「結果のコメントの印」・Q-S-039）。 */
export const SUMMARY_MARK = "[slackbot-summary]";
/** 印の推測できない値を作る鍵。プロセスごとに乱数で作り、どこにも書かない（Q-D-060）。 */
const MARKER_KEY = randomBytes(16);
/**
 * 結果のコメントの印。依頼ごとに別の値（チャンネルの ID と依頼の発言の時刻の組）に、bot だけが作れる推測できない値
 * （プロセスごとの鍵の HMAC。16 進 32 文字）を足し、画面に見える文字列にする
 * （HTML コメント・見えない文字を使わない。共通「結果のコメントの印」・Q-S-039）。
 * 課題の本文から読めるチャンネルの ID と時刻だけでは組み立てられないので、課題にコメントできる第三者が印を真似られない（Q-D-060）。
 * 印は頼み文にだけ書き、課題には書かない。F2 と F3 はこの関数で同じ印を作る。
 */
export function resultMarker(channelId, ts) {
    const id = `${channelId}-${ts}`;
    const secret = createHmac("sha256", MARKER_KEY).update(id).digest("hex").slice(0, 32);
    return `[slackbot-request: ${id}-${secret}]`;
}
/** F1 が受け付けた依頼（課題を立てて `対応中` にしたもの）を、F2 の依頼に写す。 */
export function workItemFromAccepted(request, finish) {
    if (request.issue === undefined)
        throw new Error("課題の無い依頼は対応を頼めない");
    return {
        channel: request.channel,
        issue: request.issue,
        ts: request.ts,
        threadTs: request.ts,
        state: () => request.state,
        finish: (state) => finish(request, state),
    };
}
/**
 * 頼み文。作業のリポジトリ・課題の番号・結果のコメントの印・3 行の要約の書き方・続きの依頼のコメントへのリンク・
 * 対応する範囲を限る文だけで組み、依頼文を含めない（共通「許す操作」・F2 の入出力・Q-S-042）。
 */
export function workPrompt(item) {
    const repo = item.channel.repo;
    const n = item.issue.number;
    const marker = resultMarker(item.channel.id, item.ts);
    const lines = item.report !== undefined && item.followUpCommentUrl !== undefined
        ? reportLines(repo, n, item.followUpCommentUrl, item.report)
        : item.followUpCommentUrl === undefined
            ? [
                `作業のリポジトリ ${repo} の課題 #${n} を対応して、結果を課題にコメントしてください。`,
                `対応する範囲は、課題 #${n} の本文の依頼だけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
            ]
            : [
                `作業のリポジトリ ${repo} の課題 #${n} に付いた続きの依頼のコメント ${item.followUpCommentUrl} を対応して、結果を課題にコメントしてください。`,
                `対応する範囲は、この続きの依頼のコメントだけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
            ];
    lines.push("作業フォルダの AGENTS.md が存在する場合は参照し、適用される作業ルールを確認してください。", `結果のコメントには、この依頼の印 ${marker} をそのまま書いてください。`, `結果のコメントには、前後の空白を除くと ${SUMMARY_MARK} だけの行を書き、その次の行から結果の要約を 3 行で書いてください。`);
    return `${lines.join("\n")}\n`;
}
/**
 * 報告スレッドの作業の前の指示（F8 の入出力）の頼み文の行。
 * 計画の修正: 今の計画を読み、指示に沿って直した計画の全文を、計画の目印を付けて課題に 1 件書くことだけを頼み、文書の編集を頼まない。
 * 指示が曖昧なら、計画を書かずに質問のコメントを書くよう頼む。
 * 承認: 承認した計画へのリンクを含め、その計画に沿って対応するよう頼む。
 */
function reportLines(repo, n, commentUrl, report) {
    if (report.kind === "計画の修正") {
        return [
            `作業のリポジトリ ${repo} の課題 #${n} の今の計画 ${report.planUrl} を読み、課題に付いた計画の修正の依頼のコメント ${commentUrl} に沿って計画を直してください。`,
            `直した計画の全文を、課題に 1 件のコメントとして書くことだけをしてください。ファイル・文書は編集しないでください。`,
            `直した計画のコメントには、前後の空白を除くと ${PLAN_MARKER} だけの行を書いてください。`,
            `依頼が曖昧で計画を直せないときは、計画を書かずに、質問を課題に 1 件のコメントとして書いてください（${PLAN_MARKER} の行は書かないでください）。`,
            `対応する範囲は、この計画の修正の依頼のコメントだけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
        ];
    }
    return [
        `作業のリポジトリ ${repo} の課題 #${n} を、承認した計画 ${report.planUrl} に沿って対応して、結果を課題にコメントしてください。承認のコメントは ${commentUrl} です。`,
        `対応する範囲は、この承認した計画だけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
    ];
}
/** 依頼が `失敗した` で終わったときの文（P-2・Q-S-059）。スレッドには課題へのリンクを足し、課題にはリンクを除いて書く。 */
export function workFailedText(issueNumber) {
    return `Claude Code に課題 #${issueNumber} の対応を頼めませんでした。\`spin-slackbot check\` で設定を確かめ、課題を確かめてから、もう一度依頼してください`;
}
/** F2 の本体。1 つの bot（PC の形）に 1 つ作る。 */
export class Worker {
    deps;
    logger;
    /** 起動した依頼の印（チャンネルの ID の小文字・発言の時刻）。同じ依頼で 2 回起動しない。 */
    started = new Set();
    constructor(deps, logger) {
        this.deps = deps;
        this.logger = logger;
    }
    log(line) {
        this.logger.log(`対応: ${line}`);
    }
    /**
     * 依頼 1 件の対応を頼む。同じ依頼かの判定は await を挟まずに済ませる（F2-7）。
     * local は claude -p が終わるまで、cloud は claude --cloud が終わるまで待って返す。
     */
    async start(item) {
        const key = `${item.channel.id.toLowerCase()}:${item.ts}`;
        const where = `channel=${item.channel.id} ts=${item.ts} repo=${item.channel.repo} issue=#${item.issue.number} mode=${item.channel.mode} workdir=${item.channel.workdir}`;
        if (this.started.has(key)) {
            this.log(`同じ依頼なので起動しない: ${where}`);
            return "同じ依頼";
        }
        this.started.add(key);
        if (item.state() !== "対応中") {
            this.log(`対応中でないので起動しない（${item.state()}）: ${where}`);
            return "対応中でない";
        }
        const prompt = workPrompt(item);
        let result;
        try {
            result =
                item.channel.mode === "cloud"
                    ? await this.deps.claude.cloud(prompt, { cwd: item.channel.workdir })
                    : await this.deps.claude.print(prompt, item.signal === undefined ? { cwd: item.channel.workdir } : { cwd: item.channel.workdir, signal: item.signal });
        }
        catch (error) {
            return this.fail(item, `Claude Code を起動できない（${errorText(error)}）: ${where}`);
        }
        if (item.channel.mode === "cloud") {
            if (result.code !== 0) {
                return this.fail(item, `claude --cloud がセッションを作れない（${result.code} で終わった。${oneLine(result.stderr)}）: ${where}`);
            }
            // cloud では作業の終わりを知れない。結果が付かなければ F5 が時間の上限で打ち切る（Q-S-004）。
            this.log(`claude --cloud がセッションを作った: ${where}`);
            return "セッションを作った";
        }
        // local: claude -p が終わったことを作業の終わりとする。
        if (TERMINAL_STATES.has(item.state())) {
            this.log(`claude -p が終わった（依頼は既に ${item.state()}）: ${where}`);
            return "終わっていた";
        }
        const found = await this.hasResultComment(item);
        if (found === undefined) {
            if (result.code !== 0) {
                // 0 以外で終わり（ログインしていない、など）、結果のコメントも確かめられない: 起動できなかったものとして返す（F2 のエラー・P-2）。
                return this.fail(item, `claude -p が ${result.code} で終わり、結果のコメントがあるかを読めない（${oneLine(result.stderr)}）: ${where}`);
            }
            this.log(`claude -p が 0 で終わったが、結果のコメントがあるかを読めない（依頼は対応中のまま）: ${where}`);
            return "結果のコメントが分からない";
        }
        if (found) {
            this.log(`claude -p が ${result.code} で終わり、結果のコメントがある: ${where}`);
            return "結果のコメントがある";
        }
        return this.fail(item, `claude -p が結果のコメントを付けずに終わった（${result.code} で終わった。${oneLine(result.stderr)}）: ${where}`);
    }
    /** 課題に、その依頼の印の付いたコメント（bot が付けた続きの依頼のコメントを除く）があるか。読めなければ undefined。 */
    async hasResultComment(item) {
        const marker = resultMarker(item.channel.id, item.ts);
        let result;
        try {
            result = await this.deps.github.gh(["issue", "view", String(item.issue.number), "--repo", item.channel.repo, "--json", "comments"]);
        }
        catch (error) {
            this.log(`課題のコメントを読めない（gh を走らせられない）: issue=#${item.issue.number}（${errorText(error)}）`);
            return undefined;
        }
        if (result.code !== 0) {
            this.log(`課題のコメントを読めない（gh が ${result.code} で終わった）: issue=#${item.issue.number}（${oneLine(result.stderr)}）`);
            return undefined;
        }
        let comments;
        try {
            comments = JSON.parse(result.stdout).comments;
        }
        catch {
            comments = undefined;
        }
        if (!Array.isArray(comments)) {
            this.log(`課題のコメントを読めない（gh の出力の形が違う）: issue=#${item.issue.number}`);
            return undefined;
        }
        return comments.some((c) => {
            if (typeof c !== "object" || c === null)
                return false;
            const { body, url } = c;
            if (typeof body !== "string" || !body.includes(marker))
                return false;
            return !(item.followUpCommentUrl !== undefined && url === item.followUpCommentUrl);
        });
    }
    /** 依頼を `失敗した` にして、スレッドに 1 回・課題に 1 回書く。依頼が既に終わりの状態なら何も書かない。 */
    async fail(item, reason) {
        if (TERMINAL_STATES.has(item.state())) {
            this.log(`失敗を書かない（依頼は既に ${item.state()}）: ${reason}`);
            return "終わっていた";
        }
        item.finish("失敗した");
        this.log(`失敗した: ${reason}`);
        const text = workFailedText(item.issue.number);
        try {
            await this.deps.slack.postMessage({ channel: item.channel.id, text: `${text} <${item.issue.url}>`, threadTs: item.threadTs });
        }
        catch (error) {
            this.log(`スレッドに返せなかった: channel=${item.channel.id} thread=${item.threadTs}（${errorText(error)}）`);
        }
        try {
            const r = await this.deps.github.gh(["issue", "comment", String(item.issue.number), "--repo", item.channel.repo, "--body-file", "-"], {
                input: text,
            });
            if (r.code !== 0)
                this.log(`課題に書けなかった（gh が ${r.code} で終わった）: issue=#${item.issue.number}（${oneLine(r.stderr)}）`);
        }
        catch (error) {
            this.log(`課題に書けなかった（gh を走らせられない）: issue=#${item.issue.number}（${errorText(error)}）`);
        }
        return "失敗した";
    }
}
function oneLine(s) {
    return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}
function errorText(error) {
    return oneLine(error instanceof Error ? error.message : String(error));
}

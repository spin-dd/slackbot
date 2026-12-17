// 依頼の状態の記録と、bot が止まったときの打ち切り（docs/v1/spec/request.md の「共通」の「依頼の状態」・Q-S-002）。
// - bot が止まったときに `課題に書いた`・`対応中` だった依頼は `打ち切った` で終わる。
// - 止まるときにスレッド・課題へ書けた先には、そのとき「打ち切った」を書く。書けなかった先には、次に起動したときに書く。
// - 次に起動したときにも書けなければ、書けなかったことをログに残し、もう書き直さない。
// - 終わりの状態（結果を返した・失敗した・断った）の依頼は、止まっても打ち切ったに書き換えない。
// bot のプロセスが何も書けずに止まった（PC の電源を切った・異常終了）ときも次の起動で打ち切れるよう、動いている依頼をファイルに残す。
// 止まるとき（stop）と起動したとき（recover）を呼ぶのは slackbot start（C2）で、ここはその部品である。
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { TERMINAL_STATES } from "./accept.js";
import { monotonicNow } from "./deps.js";
/** スレッドに返す「打ち切った」（共通「返す文」）。 */
export function abortedReply(issueNumber, issueUrl) {
    return `打ち切りました。課題 #${issueNumber} を確かめてください <${issueUrl}>`;
}
/** 課題に書く「打ち切った」——スレッドと同じ文から課題へのリンクを除いたもの（Q-S-027）。 */
export function abortedIssueText(issueNumber) {
    return `打ち切りました。課題 #${issueNumber} を確かめてください`;
}
/** 記録のファイルの置き場所: 設定のフォルダ（~/.config/slackbot/）の中。入れた先のフォルダと cwd には置かない。 */
export function journalPath(configDir) {
    return join(configDir, "requests.json");
}
/**
 * 本物の記録のファイル。書くときは隣の一時のファイル（書き込みごとに別の名前）に書いてから置き換える。
 * fsync はしないので、電源断の直後に中身が残るかは OS とファイルシステムに依る（計画の「未証明」）。
 */
export function createJournalFile(path) {
    let count = 0;
    return {
        async read() {
            try {
                return await readFile(path, "utf8");
            }
            catch (error) {
                if (error.code === "ENOENT")
                    return undefined;
                throw error;
            }
        },
        async write(text) {
            await mkdir(dirname(path), { recursive: true });
            count += 1;
            const tmp = `${path}.${process.pid}.${count}.tmp`;
            await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
            await rename(tmp, path);
        },
    };
}
/** 記録に残す返す先: 続きの依頼ならスレッドの親の時刻、スレッドの外の依頼なら何も足さない（ts がスレッドの親）。 */
function threadOf(request) {
    return request.threadTs === undefined ? {} : { threadTs: request.threadTs };
}
function keyOf(channel, ts) {
    return `${channel.toLowerCase()}:${ts}`;
}
function oneLine(s) {
    return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}
function errorText(error) {
    return oneLine(error instanceof Error ? error.message : String(error));
}
function isEntry(x) {
    if (typeof x !== "object" || x === null)
        return false;
    const e = x;
    const issue = e["issue"];
    const delivery = (d) => d === undefined || d === "まだ" || d === "書いた" || d === "諦めた";
    return (typeof e["channel"] === "string" &&
        typeof e["ts"] === "string" &&
        (e["threadTs"] === undefined || typeof e["threadTs"] === "string") &&
        typeof e["repo"] === "string" &&
        typeof issue === "object" &&
        issue !== null &&
        typeof issue["number"] === "number" &&
        typeof issue["url"] === "string" &&
        (e["state"] === "課題に書いた" || e["state"] === "対応中" || e["state"] === "打ち切った") &&
        delivery(e["thread"]) &&
        delivery(e["issueComment"]));
}
/**
 * 動いている依頼の記録。1 つの bot（PC の形）に 1 つ作る。
 * 依頼が `課題に書いた`・`対応中` になったら working、終わりの状態に入ったら finished を呼ぶ。
 * bot が止まるときに stop、起動したときに（依頼を受け付ける前に）recover を呼ぶ。
 */
export class RequestJournal {
    deps;
    file;
    logger;
    list;
    /** 保存の列（保存を 1 本ずつ順に書く。同時に書くと一時のファイルと中身が混ざる）。 */
    saving = Promise.resolve();
    /** 終わった依頼の印（終わりの状態に入った・打ち切りを書き終えた）。後から working が来ても記録に足し直さない。 */
    closed = new Set();
    /** working で受け取った依頼（印 → 依頼）。止まるときに受付の側の状態も `打ち切った` にするのに使う。 */
    requests = new Map();
    /** stop が呼ばれた（その後の working は記録しない）。 */
    stopped = false;
    stopRun;
    /** 止めはじめた後に working が足した打ち切りのうち、まだ書きに行っていないもの（flushAborted だけが書く。stop の書き込みは書かない。#170）。 */
    lateAborted = new Set();
    /**
     * 止める処理が待つ期限（単調時計の読み。monotonicNow。stop に渡された）。止めはじめた後に課題が立った依頼のうち、この時刻より前に立ったものだけを記録に残して書く。
     * この時刻かそれより後に立ったもの（待たない依頼。Q-D-090・F7-25）は、止まった後に立った課題と同じく記録に残さず、どこにも書かない（F7-24 の依頼 2 と同じ）。
     */
    waitUntil;
    onAbort;
    /** 打ち切った依頼を受付に知らせる（stop に渡された口）。口が投げてもログに残して続ける。 */
    notifyAbort(requests) {
        if (this.onAbort === undefined)
            return;
        for (const request of requests) {
            try {
                this.onAbort(request);
            }
            catch (error) {
                this.log(`打ち切りを受付に知らせる口が投げた: channel=${request.channel.id} ts=${request.ts}（${errorText(error)}）`);
            }
        }
    }
    recoverRun;
    constructor(deps, file, logger, list) {
        this.deps = deps;
        this.file = file;
        this.logger = logger;
        this.list = list;
    }
    /** 記録のファイルを読んで開く。読めない・形が違うときは、理由をログに残して空の記録で始める。 */
    static async open(deps, file, logger) {
        let list = [];
        try {
            const text = await file.read();
            if (text !== undefined) {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed) && parsed.every(isEntry)) {
                    list = parsed;
                }
                else {
                    logger.log("依頼の記録: 記録のファイルの形が違うので、空の記録で始める");
                }
            }
        }
        catch (error) {
            logger.log(`依頼の記録: 記録のファイルを読めないので、空の記録で始める（${errorText(error)}）`);
        }
        return new RequestJournal(deps, file, logger, list);
    }
    /** 記録にある依頼（写し）。 */
    entries() {
        return this.list.map((e) => ({ ...e, issue: { ...e.issue } }));
    }
    log(line) {
        this.logger.log(`依頼の記録: ${line}`);
    }
    /** いまの記録を保存の列の後ろに並べて書く。書けなければログに残す（投げない）。 */
    save() {
        const text = `${JSON.stringify(this.list, null, 2)}\n`;
        this.saving = this.saving.then(async () => {
            try {
                await this.file.write(text);
            }
            catch (error) {
                this.log(`記録のファイルに書けなかった（${errorText(error)}）`);
            }
        });
        return this.saving;
    }
    find(channel, ts) {
        const key = keyOf(channel, ts);
        return this.list.find((e) => keyOf(e.channel, e.ts) === key);
    }
    /** 依頼が `課題に書いた`・`対応中` になった（課題が立っている依頼だけを残す）。終わりの状態の依頼は残さない。 */
    async working(request) {
        if (request.issue === undefined)
            return;
        if (request.state !== "課題に書いた" && request.state !== "対応中")
            return;
        const key = keyOf(request.channel.id, request.ts);
        if (this.closed.has(key))
            return; // 終わった依頼は足し直さない
        this.requests.set(key, request);
        const found = this.find(request.channel.id, request.ts);
        if (this.stopped) {
            // 止まりはじめた後に課題が立った依頼（課題を作っている途中で止まった）: `打ち切った` で残し、受付にも知らせる。
            // 書き先は「まだ」のまま——止まるときの書き込みが済んでいれば、次の起動で書く。
            if (found !== undefined)
                return;
            if (this.waitUntil !== undefined && monotonicNow(this.deps.clock) >= this.waitUntil) {
                // 待つ期限（かそれより後）に課題が立った: 待たない依頼。記録に残さず書かない。受付には打ち切ったと知らせる（止まる bot が対応を頼まない）。
                this.log(`止める処理が待つ期限（かそれより後）に課題が立ったので、待たずに止まる（書かない）: channel=${request.channel.id} ts=${request.ts} repo=${request.channel.repo} issue=#${request.issue.number}`);
                this.notifyAbort([request]);
                return;
            }
            const late = {
                channel: request.channel.id,
                ts: request.ts,
                ...threadOf(request),
                repo: request.channel.repo,
                issue: { number: request.issue.number, url: request.issue.url },
                state: "打ち切った",
                thread: "まだ",
                issueComment: "まだ",
            };
            this.list.push(late);
            this.lateAborted.add(late);
            this.notifyAbort([request]);
            await this.save();
            return;
        }
        if (found !== undefined) {
            if (found.state === "打ち切った")
                return; // 終わりの状態から戻さない
            found.state = request.state;
        }
        else {
            this.list.push({
                channel: request.channel.id,
                ts: request.ts,
                ...threadOf(request),
                repo: request.channel.repo,
                issue: { number: request.issue.number, url: request.issue.url },
                state: request.state,
            });
        }
        await this.save();
    }
    /** 依頼が終わりの状態に入った（F2・F3・F5 が決めた）。記録から外し、止まっても打ち切ったに書き換えない。 */
    async finished(request, state) {
        if (!TERMINAL_STATES.has(state))
            return;
        const key = keyOf(request.channel.id, request.ts);
        const found = this.find(request.channel.id, request.ts);
        if (found !== undefined && found.state === "打ち切った")
            return;
        this.closed.add(key);
        this.requests.delete(key);
        if (found === undefined)
            return;
        this.list.splice(this.list.indexOf(found), 1);
        await this.save();
    }
    /** 止まったときに動いていた依頼を `打ち切った` にし、書き先をどちらも「まだ」にする。打ち切った依頼を返す。 */
    markAborted() {
        const aborted = [];
        for (const e of this.list) {
            if (e.state === "打ち切った")
                continue;
            e.state = "打ち切った";
            e.thread = "まだ";
            e.issueComment = "まだ";
            aborted.push(e);
        }
        return aborted;
    }
    /** 「打ち切った」を返すスレッド（親の発言の時刻）。 */
    threadTsOf(e) {
        return e.threadTs ?? e.ts;
    }
    async writeThread(e) {
        try {
            await this.deps.slack.postMessage({ channel: e.channel, threadTs: this.threadTsOf(e), text: abortedReply(e.issue.number, e.issue.url) });
            return true;
        }
        catch (error) {
            this.log(`打ち切りをスレッドに書けなかった: channel=${e.channel} thread=${this.threadTsOf(e)}（${errorText(error)}）`);
            return false;
        }
    }
    async writeIssue(e) {
        const where = `repo=${e.repo} issue=#${e.issue.number}`;
        try {
            const result = await this.deps.github.gh(["issue", "comment", String(e.issue.number), "--repo", e.repo, "--body-file", "-"], {
                input: abortedIssueText(e.issue.number),
            });
            if (result.code === 0)
                return true;
            this.log(`打ち切りを課題に書けなかった（gh が ${result.code} で終わった）: ${where}（${oneLine(result.stderr)}）`);
            return false;
        }
        catch (error) {
            this.log(`打ち切りを課題に書けなかった（gh を走らせられない）: ${where}（${errorText(error)}）`);
            return false;
        }
    }
    /** 「まだ」の書き先に 1 回ずつ書く。書けなかった先は、giveUp なら「諦めた」にし、そうでなければ「まだ」のまま残す。 */
    async deliver(giveUp, only) {
        for (const e of this.list) {
            if (e.state !== "打ち切った")
                continue;
            if (only !== undefined && !only(e))
                continue;
            this.lateAborted.delete(e); // 書きに行った: flushAborted でもう一度書かない
            if (e.thread === "まだ") {
                if (await this.writeThread(e))
                    e.thread = "書いた";
                else if (giveUp) {
                    e.thread = "諦めた";
                    this.log(`打ち切りをスレッドに書けなかったので、もう書き直さない: channel=${e.channel} thread=${this.threadTsOf(e)}`);
                }
                await this.save();
            }
            if (e.issueComment === "まだ") {
                if (await this.writeIssue(e))
                    e.issueComment = "書いた";
                else if (giveUp) {
                    e.issueComment = "諦めた";
                    this.log(`打ち切りを課題に書けなかったので、もう書き直さない: repo=${e.repo} issue=#${e.issue.number}`);
                }
                await this.save();
            }
        }
        this.dropSettled();
        await this.save();
    }
    /** 書き先がどちらも決着した（書いた・諦めた）依頼を記録から外す。 */
    dropSettled() {
        for (let i = this.list.length - 1; i >= 0; i -= 1) {
            const e = this.list[i];
            if (e.state === "打ち切った" && e.thread !== "まだ" && e.issueComment !== "まだ") {
                this.closed.add(keyOf(e.channel, e.ts));
                this.list.splice(i, 1);
            }
        }
    }
    /**
     * bot が止まるとき: 動いている依頼を `打ち切った` にし、スレッドと課題に書く。書けなかった先は次の起動で書く。
     * onAbort には、打ち切った依頼（working で受け取ったもの）を書く前に渡す——受付の側の状態も `打ち切った` にして、
     * 止まる途中で終わった claude -p の失敗（F2）が同じ依頼に別の終わりの状態を書かないようにする（呼ぶ側が receiver.finish を渡す）。
     * 2 回目からの呼び出し（Ctrl-C の 2 連打など）は 1 回目と同じ処理を待つだけで、もう一度書かない。
     * waitUntil（止める処理が受付の途中の依頼を待つ期限。monotonicNow の読み）を渡すと、止めはじめた後にその時刻かそれより後に課題が立った依頼は、記録に残さず書かない（working）。
     */
    stop(onAbort, waitUntil) {
        this.stopRun ??= (async () => {
            this.stopped = true;
            this.onAbort = onAbort;
            this.waitUntil = waitUntil;
            const aborted = this.markAborted();
            this.notifyAbort(aborted.flatMap((e) => this.requests.get(keyOf(e.channel, e.ts)) ?? []));
            await this.save();
            await this.recoverRun; // 起動の書き込みの途中なら、その終わりを待つ（同じ先に 2 回書かない）
            // 止めはじめた後に working が足した打ち切り（課題を作っている途中で止まった依頼）は、ここでは書かない——
            // 受付がまだ「課題 #N を作りました」を返していないことがある（記録の書き込みが遅れると、その間に足される）。
            // それは flushAborted が、止める処理が受付の途中の依頼を待ち終えた後に書く（#170）。
            await this.deliver(false, (e) => !this.lateAborted.has(e));
        })();
        return this.stopRun;
    }
    /**
     * 止める処理が受付の途中の依頼を待ち終えた（上限まで待った・全部済んだ）: この後に課題が立った依頼は、期限の前でも記録に残さず書かない
     * （本物のタイマーは単調時計の読みより早く起きることがあり、期限の読みの比べだけでは、書き終えた後に記録へ足して次の起動で書く窓が残る）。
     * 止めはじめていなければ何もしない。
     */
    stopWaiting() {
        if (this.stopped)
            this.waitUntil = Number.NEGATIVE_INFINITY;
    }
    /**
     * 止めはじめた後に足した打ち切り（課題を作っている途中で止まった依頼。working の止まった後の分岐）を書く（#78）。
     * 止める処理（stop）の書き込みはこれを書かない——呼ぶ側が受付の途中の依頼を待ち終えた後（「課題 #N を作りました」を返した後）にここを呼び、その順で書く（#170）。
     * ここで書けなかった先は書き直さない（1 回の止める処理で同じ先に 2 回書きに行かない）。書けなかった先は「まだ」のまま残し、次の起動で書く。
     * 止めはじめていなければ何もしない。
     */
    async flushAborted() {
        if (this.stopRun === undefined)
            return;
        await this.stopRun;
        if (this.lateAborted.size === 0)
            return;
        await this.deliver(false, (e) => this.lateAborted.has(e));
    }
    /**
     * bot が起動したとき（依頼を受け付ける前）: 記録に残った動いている依頼（何も書けずに止まった）を `打ち切った` にし、
     * まだ書いていない先に 1 回だけ書く。書けなければログに残し、もう書き直さない。
     */
    recover() {
        this.recoverRun ??= (async () => {
            this.markAborted();
            await this.save();
            await this.deliver(true);
        })();
        return this.recoverRun;
    }
}

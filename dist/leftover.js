import { CHECK_INTERVAL_MS, NOT_STOPPED_REPLY } from "./limit.js";
import { START_TIME_SLACK_MS } from "./lock.js";
import { join } from "node:path";
/** SIGTERM を送ってから SIGKILL を送るまでの待ち・SIGKILL の後に止まったかを見るまでの待ち（ミリ秒）。内部の値。 */
export const KILL_WAIT_MS = 5_000;
/** 実行の記録のファイルの置き場所: 設定のフォルダの中。 */
export function runsPath(configDir) {
    return join(configDir, "runs.json");
}
function isRecord(x) {
    if (typeof x !== "object" || x === null)
        return false;
    const r = x;
    return (typeof r["pid"] === "number" &&
        Number.isInteger(r["pid"]) &&
        r["pid"] > 0 &&
        typeof r["channel"] === "string" &&
        typeof r["workdir"] === "string" &&
        typeof r["startedAt"] === "string" &&
        !Number.isNaN(new Date(r["startedAt"]).getTime()));
}
function oneLine(s) {
    return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}
function errorText(error) {
    return oneLine(error instanceof Error ? error.message : String(error));
}
/** 残った実行の記録と後始末。1 つの bot（PC の形）に 1 つ作る。 */
export class Leftovers {
    file;
    table;
    clock;
    logger;
    list = [];
    saving = Promise.resolve();
    watching = false;
    closed = false;
    constructor(file, table, clock, logger, records) {
        this.file = file;
        this.table = table;
        this.clock = clock;
        this.logger = logger;
        for (const record of records)
            this.list.push({ record, own: false, notStopped: false });
    }
    /** 記録のファイルを読んで開く。読めない・形が違うときは、理由をログに残して空の記録で始める。 */
    static async open(file, table, clock, logger) {
        let records = [];
        try {
            const text = await file.read();
            if (text !== undefined) {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed) && parsed.every(isRecord))
                    records = parsed;
                else
                    logger.log("残った実行: 記録のファイルの形が違うので、空の記録で始める");
            }
        }
        catch (error) {
            logger.log(`残った実行: 記録のファイルを読めないので、空の記録で始める（${errorText(error)}）`);
        }
        return new Leftovers(file, table, clock, logger, records);
    }
    log(line) {
        this.logger.log(`残った実行: ${line}`);
    }
    /** 記録にある実行（写し）。 */
    records() {
        return this.list.map((e) => ({ ...e.record }));
    }
    /** いまの記録を保存の列の後ろに並べて書く。書けなければログに残す（投げない）。 */
    save() {
        const text = `${JSON.stringify(this.list.map((e) => e.record), null, 2)}\n`;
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
    remove(entry) {
        const i = this.list.indexOf(entry);
        if (i >= 0)
            this.list.splice(i, 1);
    }
    /**
     * 渡されたプロセスの口を包む: claude -p の呼び出しを別のプロセスグループで起こし、起こしたら記録に足し、終わったら外す。
     * channelOf は作業フォルダ（cwd）からチャンネルの ID を引く。ほかの呼び出しはそのまま渡す。
     */
    track(proc, channelOf) {
        return {
            run: (command, args, options) => {
                if (command !== "claude" || args[0] !== "-p")
                    return proc.run(command, args, options);
                let entry;
                const outer = options?.onSpawn;
                const wrapped = {
                    ...options,
                    processGroup: true,
                    onSpawn: (pid, requestStop) => {
                        outer?.(pid, requestStop);
                        entry = {
                            record: { pid, channel: channelOf(options?.cwd) ?? "", workdir: options?.cwd ?? "", startedAt: this.clock.now().toISOString() },
                            own: true,
                            notStopped: false,
                            ...(requestStop === undefined ? {} : { requestStop }),
                        };
                        this.list.push(entry);
                        void this.save();
                    },
                };
                const running = proc.run(command, args, wrapped);
                const ended = () => {
                    if (entry !== undefined)
                        void this.ended(entry);
                };
                running.then(ended, ended);
                return running;
            },
        };
    }
    /**
     * この bot の claude -p の呼び出しが終わった: グループが残っていなければ記録から外す。
     * 残っていれば（claude -p が起こした子が残った）グループごと止め（Q-D-070 の A）、止められなければ、
     * 止まるまで同じチャンネルの依頼を断り（次の起動の後と同じ扱い）、見張る。
     */
    async ended(entry) {
        entry.own = false;
        if (!this.list.includes(entry))
            return;
        const r = entry.record;
        if (await this.running(r)) {
            if (this.closed)
                return; // 止める途中: stopAll が止める
            this.log(`claude -p は終わったが、同じグループのプロセスが残っているので止める: pid=${r.pid} workdir=${r.workdir}`);
            if (!(await this.kill(r))) {
                if (!this.list.includes(entry))
                    return;
                entry.notStopped = true;
                this.log(`claude -p の残したプロセスを止められなかった（止まるまで同じチャンネルの依頼を断る）: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
                await this.save();
                this.watch();
                return;
            }
        }
        if (!this.list.includes(entry))
            return;
        this.remove(entry);
        await this.save();
    }
    /** 記録の実行が生きているか（グループが残っている・先頭の pid が生きていて始まった時刻が合う）。 */
    async running(record) {
        if (this.table.alive(record.pid))
            return !(await this.reused(record)); // 時刻が分からなければ生きているとする（reused が false）
        return this.table.groupAlive(record.pid);
    }
    /** 先頭の pid が生きているが、始まった時刻が記録と合わない（pid が別のプロセスに使い回された）。 */
    async reused(record) {
        const started = await this.table.startedAt(record.pid);
        if (started === undefined)
            return false; // 時刻が分からない: 使い回しと決めない（止める側に倒す）
        return Math.abs(started.getTime() - new Date(record.startedAt).getTime()) > START_TIME_SLACK_MS;
    }
    /** プロセス表の kill を呼ぶ。投げても（権限が無い、など）ログに残して続ける——止まったかは生きているかで見る。 */
    send(record, signal) {
        try {
            this.table.kill(record.pid, signal, true);
        }
        catch (error) {
            this.log(`止めるシグナルを送れなかった: pid=${record.pid} workdir=${record.workdir}（${errorText(error)}）`);
        }
    }
    /** グループに SIGTERM を送り、待って止まっていなければ SIGKILL を送る。止まったか。 */
    async kill(record, requestStop) {
        if (requestStop === undefined)
            this.send(record, "SIGTERM");
        else
            requestStop();
        if (!(await this.running(record)))
            return true;
        await this.clock.sleep(KILL_WAIT_MS);
        if (!(await this.running(record)))
            return true;
        if (requestStop === undefined)
            this.send(record, "SIGKILL");
        if (!(await this.running(record)))
            return true;
        await this.clock.sleep(KILL_WAIT_MS);
        return !(await this.running(record));
    }
    /**
     * 起動したとき（依頼を受け付ける前）: 記録に残った実行を止める。止められなかった実行を返す（起動の知らせに作業フォルダを名指す）。
     * 死んでいる・pid が使い回された記録は止めずに外す。
     */
    async cleanup() {
        const leftovers = this.list.filter((e) => !e.own);
        await Promise.all(leftovers.map(async (entry) => {
            const r = entry.record;
            if (this.table.alive(r.pid) && (await this.reused(r))) {
                this.log(`pid が別のプロセスに使い回されているので、止めずに記録から外す: pid=${r.pid} workdir=${r.workdir}`);
                this.remove(entry);
                return;
            }
            if (this.table.alive(r.pid) && (await this.table.startedAt(r.pid)) === undefined) {
                // 始まった時刻が分からない（ps が失敗した・応えない）: 前の bot の実行か、使い回された別のプロセスかを決められない。
                // 別のプロセスに止めるシグナルを送らないよう止めず、止まるまで同じチャンネルの依頼を断り、起動の知らせに名指す（錠と同じく触らない側に倒す）。
                entry.notStopped = true;
                this.log(`前の bot の claude -p か決められない（始まった時刻が分からない）ので止めない（止まるまで同じチャンネルの依頼を断る）: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
                return;
            }
            if (!(await this.running(r))) {
                this.remove(entry);
                return;
            }
            if (await this.kill(r)) {
                this.log(`前の bot の claude -p を止めた: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
                this.remove(entry);
                return;
            }
            entry.notStopped = true;
            this.log(`前の bot の claude -p を止められなかった（止まるまで同じチャンネルの依頼を断る）: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
        }));
        await this.save();
        const notStopped = this.list.filter((e) => e.notStopped).map((e) => ({ ...e.record }));
        if (notStopped.length > 0)
            this.watch();
        return notStopped;
    }
    /**
     * 受付の口: 止められなかった残った実行があるチャンネル（今の設定で local）の依頼を断る文。無ければ undefined。await を挟まない。
     */
    refusal(channel) {
        if (channel.mode !== "local")
            return undefined;
        const id = channel.id.toLowerCase();
        return this.list.some((e) => e.notStopped && e.record.channel.toLowerCase() === id) ? NOT_STOPPED_REPLY : undefined;
    }
    /** 見張り: 間隔ごとに、記録の実行（この bot の呼び出し中のものを除く）が止まったかを見て、止まったら外す。見張るものが無くなれば終わる。 */
    watch() {
        if (this.watching || this.closed)
            return;
        this.watching = true;
        void (async () => {
            try {
                while (!this.closed && this.list.some((e) => !e.own)) {
                    await this.clock.sleep(CHECK_INTERVAL_MS);
                    if (this.closed)
                        break;
                    let changed = false;
                    for (const entry of this.list.filter((e) => !e.own)) {
                        if (await this.running(entry.record))
                            continue;
                        this.remove(entry);
                        changed = true;
                        this.log(`残った実行が止まった（断りをやめる）: pid=${entry.record.pid} channel=${entry.record.channel} workdir=${entry.record.workdir}`);
                    }
                    if (changed)
                        await this.save();
                }
            }
            catch (error) {
                this.log(`見張りが投げた（${errorText(error)}）`);
            }
            finally {
                this.watching = false;
            }
        })();
    }
    /** 見張りをやめる（つながらずに止まるとき。実行は止めない）。 */
    close() {
        this.closed = true;
    }
    /**
     * bot が止まるとき: 記録にある実行（この bot の呼び出し中のものと、残った実行）を止める。
     * 止められなかったものは記録に残し（次の起動で止める）、それを返す。記録を書き終えてから返す。
     */
    async stopAll() {
        this.closed = true;
        const targets = [...this.list];
        const failed = [];
        await Promise.all(targets.map(async (entry) => {
            const r = entry.record;
            if (!(await this.running(r))) {
                this.remove(entry);
                return;
            }
            if (!entry.own && this.table.alive(r.pid) && (await this.table.startedAt(r.pid)) === undefined) {
                // 前の bot の実行か使い回された別のプロセスかを決められない（始まった時刻が分からない）: 起動のときと同じく止めずに記録に残す。
                failed.push({ ...r });
                this.log(`前の bot の claude -p か決められない（始まった時刻が分からない）ので止めずに記録に残す: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
                return;
            }
            if (await this.kill(r, entry.requestStop)) {
                this.log(`claude -p を止めた: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
                this.remove(entry);
                return;
            }
            failed.push({ ...r });
            this.log(`claude -p を止められなかった（記録に残し、次の起動で止める）: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
        }));
        await this.save();
        return failed;
    }
}

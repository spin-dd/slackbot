// 残った実行（docs/v1/spec/request.md の「共通」の「依頼の状態」・Q-S-047・Q-S-049・Q-S-051）。
// - local の claude -p は別のプロセスグループで起こし（孫まで止める。仕様の穴 Q-D-070 で推奨の A に決めた）、
//   その pid（= グループの番号）・チャンネルの ID・作業フォルダ・始めた時刻を設定のフォルダの runs.json に残し、呼び出しが終わったら外す。
// - 次の起動では、記録の実行のうち生きているもの（グループが残っている・先頭の pid が生きていて始まった時刻が合う）を止める。
//   先頭の pid が生きていても始まった時刻が合わない記録は、pid が別のプロセスに使い回されたものとして、止めずに外す。
// - 止められなかった実行は、止まるまでそのチャンネル（今の設定で local のとき）の依頼を「前の実行が止まっていない」で断り、
//   見張りの間隔ごとに止まったかを見て、止まったら記録から外して断りをやめる。
// - bot が止まるときは、記録にある実行を止め、止められなかったものは記録に残して次の起動で止める。
// 結線は slackbot start（src/start.ts）。
import type { ChannelSetting, Logger } from "./accept.js";
import type { Clock, ProcessRunner, RunOptions, RunResult } from "./deps.js";
import type { JournalFile } from "./journal.js";
import { CHECK_INTERVAL_MS, NOT_STOPPED_REPLY } from "./limit.js";
import { START_TIME_SLACK_MS, type ProcessTable } from "./lock.js";
import { join } from "node:path";

/** SIGTERM を送ってから SIGKILL を送るまでの待ち・SIGKILL の後に止まったかを見るまでの待ち（ミリ秒）。内部の値。 */
export const KILL_WAIT_MS = 5_000;

/** 実行の記録のファイルの置き場所: 設定のフォルダの中。 */
export function runsPath(configDir: string): string {
  return join(configDir, "runs.json");
}

/** 記録に残す実行 1 つ。 */
export interface RunRecord {
  /** claude -p の pid（= プロセスグループの番号）。 */
  pid: number;
  /** チャンネルの ID（分からなければ空）。 */
  channel: string;
  /** 作業フォルダ。 */
  workdir: string;
  /** 始めた時刻（ISO 8601）。 */
  startedAt: string;
}

interface Entry {
  record: RunRecord;
  /** この bot が起こして、まだ呼び出しが終わっていない。 */
  own: boolean;
  requestStop?: () => void;
  /** 止めようとして止められなかった（止まるまで同じチャンネルの依頼を断る）。 */
  notStopped: boolean;
}

function isRecord(x: unknown): x is RunRecord {
  if (typeof x !== "object" || x === null) return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r["pid"] === "number" &&
    Number.isInteger(r["pid"]) &&
    (r["pid"] as number) > 0 &&
    typeof r["channel"] === "string" &&
    typeof r["workdir"] === "string" &&
    typeof r["startedAt"] === "string" &&
    !Number.isNaN(new Date(r["startedAt"] as string).getTime())
  );
}

function oneLine(s: string): string {
  return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}

function errorText(error: unknown): string {
  return oneLine(error instanceof Error ? error.message : String(error));
}

/** 残った実行の記録と後始末。1 つの bot（PC の形）に 1 つ作る。 */
export class Leftovers {
  private readonly list: Entry[] = [];
  private saving: Promise<void> = Promise.resolve();
  /** 呼び出しの後の確かめと後始末（作業フォルダ → 終わり）。 */
  private readonly ending = new Map<string, Promise<void>>();
  private watching = false;
  private closed = false;

  private constructor(
    private readonly file: JournalFile,
    private readonly table: ProcessTable,
    private readonly clock: Clock,
    private readonly logger: Logger,
    records: RunRecord[],
  ) {
    for (const record of records) this.list.push({ record, own: false, notStopped: false });
  }

  /** 記録のファイルを読んで開く。読めない・形が違うときは、理由をログに残して空の記録で始める。 */
  static async open(file: JournalFile, table: ProcessTable, clock: Clock, logger: Logger): Promise<Leftovers> {
    let records: RunRecord[] = [];
    try {
      const text = await file.read();
      if (text !== undefined) {
        const parsed: unknown = JSON.parse(text);
        if (Array.isArray(parsed) && parsed.every(isRecord)) records = parsed;
        else logger.log("残った実行: 記録のファイルの形が違うので、空の記録で始める");
      }
    } catch (error) {
      logger.log(`残った実行: 記録のファイルを読めないので、空の記録で始める（${errorText(error)}）`);
    }
    return new Leftovers(file, table, clock, logger, records);
  }

  private log(line: string): void {
    this.logger.log(`残った実行: ${line}`);
  }

  /** 記録にある実行（写し）。 */
  records(): RunRecord[] {
    return this.list.map((e) => ({ ...e.record }));
  }

  /** いまの記録を保存の列の後ろに並べて書く。書けなければログに残す（投げない）。 */
  private save(): Promise<void> {
    const text = `${JSON.stringify(this.list.map((e) => e.record), null, 2)}\n`;
    this.saving = this.saving.then(async () => {
      try {
        await this.file.write(text);
      } catch (error) {
        this.log(`記録のファイルに書けなかった（${errorText(error)}）`);
      }
    });
    return this.saving;
  }

  private remove(entry: Entry): void {
    const i = this.list.indexOf(entry);
    if (i >= 0) this.list.splice(i, 1);
  }

  /**
   * 渡されたプロセスの口を包む: claude -p の呼び出しを別のプロセスグループで起こし、起こしたら記録に足し、終わったら外す。
   * channelOf は作業フォルダ（cwd）からチャンネルの ID を引く。ほかの呼び出しはそのまま渡す。
   */
  track(proc: ProcessRunner, channelOf: (cwd: string | undefined) => string | undefined): ProcessRunner {
    return {
      run: (command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> => {
        if (command !== "claude" || args[0] !== "-p") return proc.run(command, args, options);
        let entry: Entry | undefined;
        const outer = options?.onSpawn;
        const wrapped: RunOptions = {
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
          if (entry === undefined) return;
          const { workdir } = entry.record;
          const task = this.ended(entry).finally(() => {
            if (this.ending.get(workdir) === task) this.ending.delete(workdir);
          });
          this.ending.set(workdir, task);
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
  private async ended(entry: Entry): Promise<void> {
    entry.own = false;
    if (!this.list.includes(entry)) return;
    const r = entry.record;
    if (await this.running(r)) {
      if (this.closed) return; // 止める途中: stopAll が止める
      this.log(`claude -p は終わったが、同じグループのプロセスが残っているので止める: pid=${r.pid} workdir=${r.workdir}`);
      if (!(await this.kill(r))) {
        if (!this.list.includes(entry)) return;
        entry.notStopped = true;
        this.log(`claude -p の残したプロセスを止められなかった（止まるまで同じチャンネルの依頼を断る）: pid=${r.pid} channel=${r.channel} workdir=${r.workdir}`);
        await this.save();
        this.watch();
        return;
      }
    }
    if (!this.list.includes(entry)) return;
    this.remove(entry);
    await this.save();
  }

  /** その作業フォルダの claude -p が残した子の後始末が終わるまで待つ（F9 の worktree を消す前）。 */
  async settled(workdir: string): Promise<void> {
    await this.ending.get(workdir);
  }

  /** 記録の実行が生きているか（グループが残っている・先頭の pid が生きていて始まった時刻が合う）。 */
  private async running(record: RunRecord): Promise<boolean> {
    if (this.table.alive(record.pid)) return !(await this.reused(record)); // 時刻が分からなければ生きているとする（reused が false）
    return this.table.groupAlive(record.pid);
  }

  /** 先頭の pid が生きているが、始まった時刻が記録と合わない（pid が別のプロセスに使い回された）。 */
  private async reused(record: RunRecord): Promise<boolean> {
    const started = await this.table.startedAt(record.pid);
    if (started === undefined) return false; // 時刻が分からない: 使い回しと決めない（止める側に倒す）
    return Math.abs(started.getTime() - new Date(record.startedAt).getTime()) > START_TIME_SLACK_MS;
  }

  /** プロセス表の kill を呼ぶ。投げても（権限が無い、など）ログに残して続ける——止まったかは生きているかで見る。 */
  private send(record: RunRecord, signal: "SIGTERM" | "SIGKILL"): void {
    try {
      this.table.kill(record.pid, signal, true);
    } catch (error) {
      this.log(`止めるシグナルを送れなかった: pid=${record.pid} workdir=${record.workdir}（${errorText(error)}）`);
    }
  }

  /** グループに SIGTERM を送り、待って止まっていなければ SIGKILL を送る。止まったか。 */
  private async kill(record: RunRecord, requestStop?: () => void): Promise<boolean> {
    if (requestStop === undefined) this.send(record, "SIGTERM");
    else requestStop();
    if (!(await this.running(record))) return true;
    await this.clock.sleep(KILL_WAIT_MS);
    if (!(await this.running(record))) return true;
    if (requestStop === undefined) this.send(record, "SIGKILL");
    if (!(await this.running(record))) return true;
    await this.clock.sleep(KILL_WAIT_MS);
    return !(await this.running(record));
  }

  /**
   * 起動したとき（依頼を受け付ける前）: 記録に残った実行を止める。止められなかった実行を返す（起動の知らせに作業フォルダを名指す）。
   * 死んでいる・pid が使い回された記録は止めずに外す。
   */
  async cleanup(): Promise<RunRecord[]> {
    const leftovers = this.list.filter((e) => !e.own);
    await Promise.all(
      leftovers.map(async (entry) => {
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
      }),
    );
    await this.save();
    const notStopped = this.list.filter((e) => e.notStopped).map((e) => ({ ...e.record }));
    if (notStopped.length > 0) this.watch();
    return notStopped;
  }

  /**
   * 受付の口: 止められなかった残った実行があるチャンネル（今の設定で local）の依頼を断る文。無ければ undefined。await を挟まない。
   */
  refusal(channel: ChannelSetting): string | undefined {
    if (channel.mode !== "local") return undefined;
    const id = channel.id.toLowerCase();
    const same = (r: RunRecord) => r.channel.toLowerCase() === id && (channel.lane === undefined || r.workdir === channel.workdir);
    return this.list.some((e) => e.notStopped && same(e.record)) ? NOT_STOPPED_REPLY : undefined;
  }

  /** 見張り: 間隔ごとに、記録の実行（この bot の呼び出し中のものを除く）が止まったかを見て、止まったら外す。見張るものが無くなれば終わる。 */
  private watch(): void {
    if (this.watching || this.closed) return;
    this.watching = true;
    void (async () => {
      try {
        while (!this.closed && this.list.some((e) => !e.own)) {
          await this.clock.sleep(CHECK_INTERVAL_MS);
          if (this.closed) break;
          let changed = false;
          for (const entry of this.list.filter((e) => !e.own)) {
            if (await this.running(entry.record)) continue;
            this.remove(entry);
            changed = true;
            this.log(`残った実行が止まった（断りをやめる）: pid=${entry.record.pid} channel=${entry.record.channel} workdir=${entry.record.workdir}`);
          }
          if (changed) await this.save();
        }
      } catch (error) {
        this.log(`見張りが投げた（${errorText(error)}）`);
      } finally {
        this.watching = false;
      }
    })();
  }

  /** 見張りをやめる（つながらずに止まるとき。実行は止めない）。 */
  close(): void {
    this.closed = true;
  }

  /**
   * bot が止まるとき: 記録にある実行（この bot の呼び出し中のものと、残った実行）を止める。
   * 止められなかったものは記録に残し（次の起動で止める）、それを返す。記録を書き終えてから返す。
   */
  async stopAll(): Promise<RunRecord[]> {
    this.closed = true;
    const targets = [...this.list];
    const failed: RunRecord[] = [];
    await Promise.all(
      targets.map(async (entry) => {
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
      }),
    );
    await this.save();
    return failed;
  }
}

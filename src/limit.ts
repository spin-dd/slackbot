// F5 打ち切りと同時の依頼（docs/v1/spec/request.md の「F5 打ち切りと同時の依頼」と「共通」の「依頼の状態」「返す文」）。
// - 対応を頼んでからの経過（秒の整数・切り捨て）が時間の上限（分×60 秒）を超えたら、上限までに付いた結果のコメントが無ければ打ち切る。
//   打ち切ったら依頼は `打ち切った` で終わり、スレッドと課題に「打ち切った」を 1 回ずつ書き（書けなくても送り直さない）、local は claude -p を止める。
// - 上限を過ぎたら打ち切る前に課題のコメントを読み、上限までに付いたその依頼の印のコメントがあれば、打ち切らずに F3 の口（onResult）に渡す。
//   読めなければ（失敗・応えない）、読めるまで待たずに打ち切る。時刻は bot の時計と GitHub の記録した時刻で比べ、ずれを補わない（P-4）。
// - local で結果を返した後も claude -p が動いていれば、上限を過ぎた時点で止め、スレッドにも課題にも何も書かない。
// - 止まっていない local の claude -p の実行があるチャンネルの依頼は断る（受付の口 refusal）。止めようとして止められなかったなら「前の実行が止まっていない」。
// 結果を返す本体は F3、Worker・受付・依頼の記録とこれをつなぐのは C2（slackbot start）の周で、ここはその部品である。
import { REPLIES, TERMINAL_STATES, type ChannelSetting, type Logger } from "./accept.js";
import type { ClaudeCode, Deps, RunResult } from "./deps.js";
import { abortedIssueText, abortedReply, type RequestJournal } from "./journal.js";
import { resultMarker, type Worker, type WorkItem } from "./work.js";

/** 断る理由が、止めようとして止められなかった実行のときに返す文（共通「返す文」・Q-S-049）。 */
export const NOT_STOPPED_REPLY = "前の実行が止まっていません。PC に残った Claude Code の実行を止めてから、もう一度依頼してください";

/** 見張りが 1 回に待つ長さの上限（ミリ秒）。PC のスリープから戻った後も、この長さのうちに上限を過ぎたと気づく。 */
export const CHECK_INTERVAL_MS = 5_000;
/** 上限を過ぎた時点で課題のコメントを読むときに待つ上限（ミリ秒）。応えなければ読めなかったとして打ち切る（Q-S-056）。 */
export const READ_WAIT_MS = 10_000;
/** 止める指定を出してから、止められなかったと決めるまでの待ち（ミリ秒）。 */
export const STOP_WAIT_MS = 10_000;

/** 経過時間（秒の整数・秒未満は切り捨て。F5 の「境界の細部」）。 */
export function elapsedSeconds(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / 1000);
}

/** 経過時間が上限（分×60 秒）を超えたか。上限ちょうどは超えていない。 */
export function overLimit(from: Date, to: Date, limitMinutes: number): boolean {
  return elapsedSeconds(from, to) > limitMinutes * 60;
}

/** 上限までに付いた結果のコメント（F3 に渡すもの）。 */
export interface ResultComment {
  readonly url: string;
  readonly body: string;
  /** GitHub が記録した時刻。 */
  readonly createdAt: string;
}

export interface LimitOptions {
  /** 時間の上限（分）。 */
  readonly limitMinutes: number;
  /** F3: 上限を過ぎた時点で、上限までに付いた結果のコメントを見つけたら、打ち切らずにこれに渡す。 */
  onResult(item: WorkItem, comment: ResultComment): void | Promise<void>;
  /** 依頼の記録（F7）。打ち切った依頼を記録から外し、bot が止まっても打ち切りを書き直さない（F5-25）。 */
  readonly journal?: Pick<RequestJournal, "finished"> | undefined;
  /** claude -p を止められなかったと決めたとき（F9: 別の課題の依頼に枠を渡す）。 */
  notStopped?(): void;
}

/** local の claude -p の実行 1 つ。 */
interface Run {
  readonly channel: ChannelSetting;
  readonly controller: AbortController;
  /** 動いている → 止めている → 止められなかった。終わったら帳簿から外す。 */
  state: "動いている" | "止めている" | "止められなかった";
  /** claude -p を呼んだか（呼ばずに Worker が返ったら、その時点で終わりとする）。 */
  printed: boolean;
  ended: boolean;
  readonly done: Promise<void>;
  end(): void;
}

type ReadResult = { kind: "結果"; comment: ResultComment } | { kind: "無い" } | { kind: "読めない"; reason: string };

/**
 * F5 の本体。1 つの bot（PC の形）に 1 つ作る。
 * Worker は workerDeps() の口で作り、受付の startWork で start を、受付の refusal で refusal を呼ぶ。
 */
export class Limiter {
  /** 止まっていない local の claude -p の実行（チャンネルの ID の小文字か、worktree ごとの印 → 実行）。同じ印に 1 つ以下。 */
  private readonly runs = new Map<string, Run>();
  /** 止める指定 → 実行（claude -p の呼び出しの終わりを、その実行に結ぶ）。 */
  private readonly signals = new WeakMap<AbortSignal, Run>();
  /** 見張っている依頼の印（同じ依頼を 2 回見張らない）。 */
  private readonly watched = new Set<string>();
  private readonly tasks = new Set<Promise<void>>();
  private readonly limitSeconds: number;

  constructor(
    private readonly deps: Deps,
    private readonly logger: Logger,
    private readonly options: LimitOptions,
  ) {
    if (!Number.isFinite(options.limitMinutes) || options.limitMinutes <= 0) {
      throw new RangeError(`時間の上限は 0 より大きい分の数: ${options.limitMinutes}`);
    }
    this.limitSeconds = options.limitMinutes * 60;
  }

  private log(line: string): void {
    this.logger.log(`打ち切り: ${line}`);
  }

  /** Worker に渡す口: claude -p の呼び出しの終わりを、止める指定ごとに実行に結ぶ。ほかは渡された口のまま。 */
  workerDeps(): Deps {
    const claude: ClaudeCode = {
      print: (prompt, options) => {
        const running = this.deps.claude.print(prompt, options);
        const run = options?.signal === undefined ? undefined : this.signals.get(options.signal);
        if (run !== undefined) {
          run.printed = true;
          const end = () => run.end();
          running.then(end, end);
        }
        return running;
      },
      cloud: (prompt, options) => this.deps.claude.cloud(prompt, options),
    };
    return { ...this.deps, claude };
  }

  /**
   * 受付の口: このチャンネルの依頼を断る文（止まっていない local の claude -p の実行があるとき）。無ければ undefined。
   * 止めようとして止められなかったなら「前の実行が止まっていない」、それ以外（結果を返した後・止めている途中）は「断った」。
   * await を挟まない。
   */
  refusal(channel: ChannelSetting): string | undefined {
    if (channel.mode !== "local") return undefined;
    const run = this.runs.get(runKey(channel));
    if (run === undefined) return undefined;
    return run.state === "止められなかった" ? NOT_STOPPED_REPLY : REPLIES.refused;
  }

  /**
   * 依頼 1 件の対応を頼み（F2 の Worker）、時間の上限を見張る。見張りの終わりを待たずに返す（受付を止めない）。
   * 同じ依頼で 2 回呼ばれても、2 回目は何もしない。
   */
  start(worker: Worker, item: WorkItem): void {
    void this.run(worker, item);
  }

  /** start と同じ。実行と見張りの終わりを待てる（F9 の後始末のため）。 */
  run(worker: Worker, item: WorkItem): Promise<void> {
    const key = `${item.channel.id.toLowerCase()}:${item.ts}`;
    if (this.watched.has(key)) {
      this.log(`同じ依頼なので見張らない: channel=${item.channel.id} ts=${item.ts}`);
      return Promise.resolve();
    }
    this.watched.add(key);
    const startedAt = this.deps.clock.now();
    const run = item.channel.mode === "local" ? this.newRun(item.channel) : undefined;
    const target = run === undefined ? item : withSignal(item, run.controller.signal);
    const working = (async () => {
      try {
        await worker.start(target);
      } catch (error) {
        this.log(`対応を頼む口が投げた: channel=${item.channel.id} ts=${item.ts}（${errorText(error)}）`);
      } finally {
        if (run !== undefined && !run.printed) run.end();
      }
    })();
    const watching = this.watch(item, startedAt, run).catch((error: unknown) => {
      this.log(`見張りが投げた: channel=${item.channel.id} ts=${item.ts}（${errorText(error)}）`);
    });
    const task = Promise.all([working, watching]).then(() => undefined);
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
    return task;
  }

  /** 見張りと実行の全部が終わるまで待つ（テストのため）。 */
  async settled(): Promise<void> {
    while (this.tasks.size > 0) await Promise.all([...this.tasks]);
  }

  private newRun(channel: ChannelSetting): Run {
    let resolve!: () => void;
    const done = new Promise<void>((r) => (resolve = r));
    const run: Run = {
      channel,
      controller: new AbortController(),
      state: "動いている",
      printed: false,
      ended: false,
      done,
      end: () => {
        if (run.ended) return;
        const wasNotStopped = run.state === "止められなかった";
        run.ended = true;
        const id = runKey(channel);
        if (this.runs.get(id) === run) this.runs.delete(id);
        if (wasNotStopped) this.log(`止められなかった実行が止まった: channel=${channel.id} workdir=${channel.workdir}`);
        resolve();
      },
    };
    this.signals.set(run.controller.signal, run);
    this.runs.set(runKey(channel), run);
    return run;
  }

  /** 上限を過ぎるまで待ち、過ぎたら打ち切るか（結果を返した後なら）実行を止める。 */
  private async watch(item: WorkItem, startedAt: Date, run: Run | undefined): Promise<void> {
    for (;;) {
      const now = this.deps.clock.now();
      if (elapsedSeconds(startedAt, now) > this.limitSeconds) break;
      // 依頼が終わりの状態に入り、止まっていない実行も無ければ、見張るものは無い。
      if (TERMINAL_STATES.has(item.state()) && (run === undefined || run.ended)) return;
      const untilOver = startedAt.getTime() + (this.limitSeconds + 1) * 1000 - now.getTime();
      await this.deps.clock.sleep(Math.max(1, Math.min(CHECK_INTERVAL_MS, untilOver)));
    }
    const where = `channel=${item.channel.id} ts=${item.ts} repo=${item.channel.repo} issue=#${item.issue.number} mode=${item.channel.mode}`;

    if (TERMINAL_STATES.has(item.state())) {
      // 結果を返した後（など）も claude -p が動いている: 止めるだけで、スレッドにも課題にも書かない（Q-S-062）。
      if (run !== undefined && !run.ended) await this.stop(run, `依頼は既に ${item.state()}・${where}`);
      return;
    }

    const read = await this.readResult(item, startedAt);
    if (TERMINAL_STATES.has(item.state())) {
      // 読んでいる間に F3 が結果を返した・bot が止まって打ち切った: 打ち切りを書かない。
      if (run !== undefined && !run.ended) await this.stop(run, `依頼は既に ${item.state()}・${where}`);
      return;
    }
    let stopping: Promise<void> | undefined;
    if (read.kind === "結果") {
      this.log(`上限までに付いた結果のコメントがあるので打ち切らない（${read.comment.url}）: ${where}`);
      // 口を呼んでから（口が同期で依頼を終わりの状態にする分を先に済ませてから）、口の返りを待たずに local の実行を止めはじめる——上限はもう過ぎている（L6）。
      const returning = (async () => this.options.onResult(item, read.comment))();
      if (run !== undefined && !run.ended) stopping = this.stop(run, `上限を過ぎた・結果を返す・${where}`);
      let threw = false;
      try {
        await returning;
      } catch (error) {
        threw = true;
        this.log(`結果を返す口が投げた: ${where}（${errorText(error)}）`);
      }
      if (!threw || TERMINAL_STATES.has(item.state())) {
        // 口が返った: 依頼を終わりの状態にするのは口（F3）で、後から進めることもある。打ち切りは書かない（L2）。
        if (!TERMINAL_STATES.has(item.state())) this.log(`結果を返す口が返った後も依頼は ${item.state()}（口が後で進める）: ${where}`);
        await stopping;
        return;
      }
      // 口が投げて依頼が終わりの状態でない: 対応中のまま残すとチャンネルが断られ続けるので打ち切る。
      this.log(`結果を返す口が投げ、依頼が ${item.state()} のままなので打ち切る: ${where}`);
    }

    item.finish("打ち切った");
    if (item.state() !== "打ち切った") {
      this.log(`打ち切らない（依頼は既に ${item.state()}）: ${where}`);
      return;
    }
    this.log(
      `時間の上限（${this.options.limitMinutes} 分）を超えたので打ち切った（${read.kind === "読めない" ? `コメントを読めない: ${read.reason}` : read.kind === "結果" ? "結果を返す口が投げた" : "上限までに結果のコメントが無い"}）: ${where}`,
    );
    stopping ??= run !== undefined && !run.ended ? this.stop(run, `打ち切った・${where}`) : Promise.resolve();
    if (this.options.journal !== undefined) {
      try {
        await this.options.journal.finished(item, "打ち切った");
      } catch (error) {
        this.log(`依頼の記録から外せなかった: ${where}（${errorText(error)}）`);
      }
    }
    await this.writeAborted(item);
    await stopping;
  }

  /** スレッドと課題に「打ち切った」を 1 回ずつ書く。書けなくても送り直さず、ログに残す（Q-S-066・F5 エラー）。 */
  private async writeAborted(item: WorkItem): Promise<void> {
    // 2 つの書き先は並べて書く——片方が応えなくても、もう片方に書く（L4）。
    const thread = (async () => {
      try {
        await this.deps.slack.postMessage({
          channel: item.channel.id,
          threadTs: item.threadTs,
          text: abortedReply(item.issue.number, item.issue.url),
        });
      } catch (error) {
        this.log(`打ち切りをスレッドに返せなかった（送り直さない）: channel=${item.channel.id} thread=${item.threadTs}（${errorText(error)}）`);
      }
    })();
    const where = `repo=${item.channel.repo} issue=#${item.issue.number}`;
    const issue = (async () => {
      try {
        const r = await this.deps.github.gh(["issue", "comment", String(item.issue.number), "--repo", item.channel.repo, "--body-file", "-"], {
          input: abortedIssueText(item.issue.number),
        });
        if (r.code !== 0) this.log(`打ち切りを課題に書けなかった（gh が ${r.code} で終わった）: ${where}（${oneLine(r.stderr)}）`);
      } catch (error) {
        this.log(`打ち切りを課題に書けなかった（gh を走らせられない）: ${where}（${errorText(error)}）`);
      }
    })();
    await Promise.all([thread, issue]);
  }

  /** 止める指定を出し、STOP_WAIT_MS のうちに claude -p の呼び出しが終わらなければ、止められなかったとしてログに残す。 */
  private async stop(run: Run, why: string): Promise<void> {
    if (run.state === "動いている") {
      run.state = "止めている";
      run.controller.abort();
    }
    const stopped = await Promise.race([run.done.then(() => true), this.deps.clock.sleep(STOP_WAIT_MS).then(() => false)]);
    if (stopped || run.ended) {
      this.log(`claude -p を止めた: workdir=${run.channel.workdir}（${why}）`);
      return;
    }
    run.state = "止められなかった";
    this.options.notStopped?.();
    this.log(`claude -p を止められなかった（止まるまで同じチャンネルの依頼を断る）: workdir=${run.channel.workdir}（${why}）`);
  }

  /** 課題のコメントを読み、上限までに付いたその依頼の印のコメントを探す。READ_WAIT_MS のうちに読めなければ読めない。 */
  private async readResult(item: WorkItem, startedAt: Date): Promise<ReadResult> {
    const reading: Promise<ReadResult> = this.deps.github
      .gh(["issue", "view", String(item.issue.number), "--repo", item.channel.repo, "--json", "comments"])
      .then(
        (r) => this.findResult(item, startedAt, r),
        (error: unknown) => ({ kind: "読めない", reason: `gh を走らせられない（${errorText(error)}）` }) as const,
      );
    const waiting = this.deps.clock.sleep(READ_WAIT_MS).then(() => ({ kind: "読めない", reason: "GitHub が応えない" }) as const);
    return Promise.race([reading, waiting]);
  }

  private findResult(item: WorkItem, startedAt: Date, result: RunResult): ReadResult {
    if (result.code !== 0) return { kind: "読めない", reason: `gh が ${result.code} で終わった（${oneLine(result.stderr)}）` };
    let comments: unknown;
    try {
      comments = (JSON.parse(result.stdout) as { comments?: unknown }).comments;
    } catch {
      comments = undefined;
    }
    if (!Array.isArray(comments)) return { kind: "読めない", reason: "gh の出力の形が違う" };
    const marker = resultMarker(item.channel.id, item.ts);
    for (const c of comments as unknown[]) {
      if (typeof c !== "object" || c === null) continue;
      const { body, url, createdAt } = c as { body?: unknown; url?: unknown; createdAt?: unknown };
      if (typeof body !== "string" || !body.includes(marker)) continue;
      if (typeof url !== "string" || (item.followUpCommentUrl !== undefined && url === item.followUpCommentUrl)) continue;
      if (typeof createdAt !== "string") continue;
      const at = new Date(createdAt);
      if (Number.isNaN(at.getTime())) continue;
      // 始まりは bot の時計、終わりは GitHub の時刻。ずれは補わない（P-4）。
      if (elapsedSeconds(startedAt, at) <= this.limitSeconds) return { kind: "結果", comment: { url, body, createdAt } };
    }
    return { kind: "無い" };
  }
}

function runKey(channel: ChannelSetting): string {
  return channel.lane ?? channel.id.toLowerCase();
}

/** 依頼に止める指定を添えた写し（状態は元の依頼を見る）。 */
function withSignal(item: WorkItem, signal: AbortSignal): WorkItem {
  return {
    channel: item.channel,
    issue: item.issue,
    ts: item.ts,
    threadTs: item.threadTs,
    followUpCommentUrl: item.followUpCommentUrl,
    report: item.report,
    state: () => item.state(),
    finish: (state) => item.finish(state),
    signal,
  };
}

function oneLine(s: string): string {
  return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}

function errorText(error: unknown): string {
  return oneLine(error instanceof Error ? error.message : String(error));
}

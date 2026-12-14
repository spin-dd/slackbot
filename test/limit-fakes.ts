// F5（src/limit.ts）のテストが使う偽物: 手で進める時計と、止められる／止められない claude -p・応えない gh を演じるプロセスの口。
// node:test を読み込まない（npm test が拾うのは *.test.ts だけ）。
import type { Clock, ProcessRunner, RunOptions, RunResult } from "../src/deps.js";

/** 待っている処理を先へ進める（Promise の続きと setImmediate を何回か回す）。 */
export async function settle(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
}

/**
 * 手で進める時計。sleep は、時計がその時刻まで進んだときに起きる。
 * advance は途中で起きる待ちをその時刻に順に起こし、sleepPC は PC のスリープ（時計だけが飛び、待ちは戻った時刻にまとめて起きる）を演じる。
 */
export class ManualClock implements Clock {
  private t: number;
  private waiters: { at: number; resolve: () => void }[] = [];

  constructor(start: Date) {
    this.t = start.getTime();
  }

  now(): Date {
    return new Date(this.t);
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.waiters.push({ at: this.t + ms, resolve }));
  }

  /** 始まりからの経過（ミリ秒）がちょうど ms になるまで進める。 */
  async advanceTo(start: Date, ms: number): Promise<void> {
    await this.advance(start.getTime() + ms - this.t);
  }

  /** 時計を ms 進める。途中で起きる待ちは、その時刻に順に起こす。 */
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      await settle();
      let next: { at: number; resolve: () => void } | undefined;
      for (const w of this.waiters) if (w.at <= end && (next === undefined || w.at < next.at)) next = w;
      if (next === undefined) break;
      this.waiters.splice(this.waiters.indexOf(next), 1);
      this.t = Math.max(this.t, next.at);
      next.resolve();
    }
    this.t = end;
    await settle();
  }

  /** PC のスリープ: 時計が ms 飛び、その間に起きるはずだった待ちは戻った時刻にまとめて起きる。 */
  async sleepPC(ms: number): Promise<void> {
    this.t += ms;
    const due = this.waiters.filter((w) => w.at <= this.t);
    this.waiters = this.waiters.filter((w) => w.at > this.t);
    for (const w of due) w.resolve();
    await settle();
  }
}

export interface Call {
  command: string;
  args: readonly string[];
  options: RunOptions | undefined;
}

/** claude -p の 1 回の実行。止める指定に応えるかは stoppable で決まる。 */
export interface ClaudeRun {
  readonly call: Call;
  /** 止める指定が出たか。 */
  aborted: boolean;
  /** 終わったか。 */
  ended: boolean;
  /** 自分で終わる（プロセスが終わった）。 */
  exit(result?: RunResult): void;
}

export const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });

/** gh issue view --json comments の出力。createdAt は GitHub が記録した時刻。 */
export function commentsJson(list: readonly { body: string; createdAt: string; url?: string }[]): RunResult {
  return ok(
    JSON.stringify({
      comments: list.map((c, i) => ({ url: c.url ?? `https://github.com/o/r/issues/1#issuecomment-${i + 1}`, body: c.body, createdAt: c.createdAt })),
    }),
  );
}

/** 永遠に応えない呼び出し（GitHub が応えない）。 */
export function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

type Respond = (call: Call) => RunResult | Promise<RunResult>;

/**
 * claude と gh を受ける偽物。
 * - claude -p: 終わるまで返らない。止める指定が出たら、stoppable なら止まって返る（143 で終わる）、そうでなければ返らない。
 * - claude --cloud: すぐ 0 で返る（セッションを作った）。
 * - gh issue create: 課題の URL を返す（番号は 1 から順）。gh issue view・comment は ghView・ghComment で決める。
 */
export class LimitRunner implements ProcessRunner {
  readonly calls: Call[] = [];
  readonly claudeRuns: ClaudeRun[] = [];
  /** 次に起動する claude -p が止める指定に応えるか。 */
  stoppable = true;
  ghView: Respond = () => commentsJson([]);
  ghComment: Respond = () => ok();
  private issues = 0;

  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    const call: Call = { command, args: [...args], options };
    this.calls.push(call);
    if (command === "claude") {
      if (args[0] === "--cloud") return ok();
      return this.claudePrint(call);
    }
    if (command === "gh") {
      if (args[1] === "create") {
        this.issues += 1;
        const repo = args[args.indexOf("--repo") + 1] ?? "o/r";
        return ok(`https://github.com/${repo}/issues/${this.issues}\n`);
      }
      if (args[1] === "view") return this.ghView(call);
      if (args[1] === "comment") return this.ghComment(call);
    }
    throw new Error(`知らないコマンド: ${command} ${args.join(" ")}`);
  }

  private claudePrint(call: Call): Promise<RunResult> {
    const stoppable = this.stoppable;
    return new Promise<RunResult>((resolve) => {
      const run: ClaudeRun = {
        call,
        aborted: false,
        ended: false,
        exit(result = ok()) {
          if (run.ended) return;
          run.ended = true;
          resolve(result);
        },
      };
      this.claudeRuns.push(run);
      const signal = call.options?.signal;
      if (signal !== undefined) {
        const onAbort = () => {
          run.aborted = true;
          if (stoppable) run.exit({ code: 143, stdout: "", stderr: "terminated" });
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  ghCalls(sub: string): Call[] {
    return this.calls.filter((c) => c.command === "gh" && c.args[1] === sub);
  }

  claudeCalls(): Call[] {
    return this.calls.filter((c) => c.command === "claude");
  }
}

// C3 slackbot service（src/service.ts）のテストが使う偽の世界: launchd（launchctl の print・bootstrap・bootout と、ログインで
// LaunchAgents の設定を読み込むこと）・見張り役（service run）が起こす bot の子。Slack・GitHub・Claude Code・git・プロセス表は
// test/start-fakes.ts の World をそのまま使い、bot の子は World の Bot（main(["start"])）で動かす。
// 常駐の設定のファイルは一時のホームの Library/LaunchAgents に本物のファイルとして書く（本物の launchd には触れない）。
// node:test を読み込まない（npm test が拾うのは *.test.ts だけ）。
import { readFileSync } from "node:fs";
import { main, type CliEnv } from "../src/cli.js";
import type { Clock, ProcessRunner, RunResult } from "../src/deps.js";
import { EXIT_CRASH, SERVICE_LABEL, plistPath, type BotChild, type ServiceFs } from "../src/service.js";
import { createNodeServiceFs } from "../src/service-real.js";
import type { StopSignals } from "../src/start.js";
import { T0, World, ok, type Bot } from "./start-fakes.js";

export const UID = 501;
export const NODE = "/usr/local/bin/node";
export const SCRIPT = "/usr/local/lib/node_modules/slackbot/dist/bin.js";
export const PATH_ENV = "/opt/homebrew/bin:/usr/bin:/bin";

/** すぐに起きる時計（見張り役の起動し直しの待ち）。待った長さを残す。held の間は release まで起きない。 */
export class QuickClock implements Clock {
  readonly sleeps: number[] = [];
  held = false;
  private pending: (() => void)[] = [];
  now(): Date {
    return new Date(T0);
  }
  sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    if (this.held) return new Promise((resolve) => this.pending.push(resolve));
    return new Promise((resolve) => setTimeout(resolve, 1));
  }
  /** 止めていた待ちを全部起こし、以後は止めない。 */
  release(): void {
    this.held = false;
    for (const resolve of this.pending.splice(0)) resolve();
  }
}

/** 見張り役が起こした bot の子（World の Bot）。 */
export class FakeChild implements BotChild {
  readonly pid: number;
  readonly exited: Promise<number>;
  private crashed!: (code: number) => void;
  constructor(readonly bot: Bot) {
    this.pid = bot.pid;
    const crash = new Promise<number>((resolve) => (this.crashed = resolve));
    this.exited = Promise.race([bot.start(["start"]), crash]);
  }
  /** 異常終了（止める処理を通らずに消える）。 */
  crash(code = EXIT_CRASH): void {
    this.bot.crash();
    this.crashed(code);
  }
}

/** launchd に読み込まれた job（見張り役 1 つ）。 */
export class Job {
  readonly pid: number;
  readonly children: FakeChild[] = [];
  log = "";
  code: number | undefined;
  readonly done: Promise<number>;
  private handler: ((signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void) | undefined;
  constructor(
    readonly launchd: FakeLaunchd,
    readonly plist: string,
  ) {
    const w = launchd.world;
    this.pid = w.allocPid();
    w.table.add(this.pid, T0, false);
    const signals: StopSignals = (handler) => {
      this.handler = handler;
      return () => {
        if (this.handler === handler) this.handler = undefined;
      };
    };
    const env: CliEnv = {
      home: w.home,
      service: {
        supervisor: {
          spawnBot: () => {
            const child = new FakeChild(w.bot());
            this.children.push(child);
            launchd.spawned += 1;
            return child;
          },
          terminate: (pid) => {
            const child = this.children.find((c) => c.pid === pid);
            if (child === undefined) return;
            try {
              child.bot.signal("SIGTERM");
            } catch {
              // まだシグナルを受けていない（起動の途中）: node の既定のとおりシグナルで終わる。
              child.crash(143);
            }
          },
          signals,
          clock: launchd.clock,
          log: (line) => (this.log += `${line}\n`),
        },
      },
    };
    const io = { stdout: (s: string) => (this.log += s), stderr: (s: string) => (this.log += s) };
    this.done = Promise.resolve(main(["service", "run"], io, env)).then((code) => {
      this.code = code;
      w.table.die(this.pid);
      return code;
    });
  }
  get running(): boolean {
    return this.code === undefined;
  }
  /** いま動いている（最後に起こした）bot。 */
  get child(): FakeChild | undefined {
    return this.children.at(-1);
  }
  /** launchd が SIGTERM を送る。 */
  terminate(): void {
    this.handler?.("SIGTERM");
  }
  /** 見張り役が終わるまで待つ（その間、いまの bot の時計を進める——止める処理の待ち）。 */
  async untilDone(): Promise<number> {
    const child = this.child;
    if (child !== undefined) await child.bot.waitFor(() => this.code !== undefined, "見張り役が終わる", 1_000);
    return this.done;
  }
}

/** 偽の launchd（ログインの単位の領域 gui/<UID> に、ラベル SERVICE_LABEL の job を 0 か 1 つ持つ）。 */
export class FakeLaunchd {
  job: Job | undefined;
  /** 読み込まれているか（job が終わっても、bootout するまで読み込まれたまま）。 */
  loaded = false;
  readonly calls: string[][] = [];
  failBootstrap = false;
  failBootout = false;
  /**
   * bootout が job の終わりを待ってから返るか（本物の launchd がどちらかは確かめていない——計画の「未証明」）。
   * 偽なら、SIGTERM を送ってすぐに返り、job が終わるまでは読み込まれたまま（bootstrap は 37 で断る）。
   */
  bootoutWaits = true;
  /** 見張り役が SIGTERM を受けても止まらない（止められない常駐）。 */
  ignoreTerm = false;
  /** 見張り役が bot を起こした回数（全 job の合計）。 */
  spawned = 0;
  /** 見張り役の時計（起動し直しの待ち。全 job で共有）。 */
  readonly clock = new QuickClock();
  constructor(readonly world: World) {}

  get path(): string {
    return plistPath(this.world.home);
  }

  /** launchctl の偽物。 */
  async run(args: readonly string[]): Promise<RunResult> {
    this.calls.push([...args]);
    const target = `gui/${UID}/${SERVICE_LABEL}`;
    const [verb, ...rest] = args;
    if (verb === "print" && rest[0] === target) {
      if (!this.loaded) return { code: 113, stdout: "", stderr: `Bad request.\nCould not find service "${SERVICE_LABEL}" in domain for user gui: ${UID}\n` };
      const pid = this.job?.running ? `\tpid = ${this.job.pid}\n` : "";
      return ok(`${target} = {\n\tactive count = 1\n\tpath = ${this.path}\n\tstate = ${this.job?.running ? "running" : "not running"}\n${pid}}\n`);
    }
    if (verb === "bootstrap" && rest[0] === `gui/${UID}`) {
      if (this.failBootstrap) return { code: 5, stdout: "", stderr: "Bootstrap failed: 5: Input/output error\n" };
      if (this.loaded) return { code: 37, stdout: "", stderr: "Bootstrap failed: 37: Operation already in progress\n" };
      this.load(readFileSync(String(rest[1]), "utf8"));
      return ok();
    }
    if (verb === "bootout" && rest[0] === target) {
      if (this.failBootout) return { code: 5, stdout: "", stderr: "Boot-out failed: 5: Input/output error\n" };
      if (!this.loaded) return { code: 3, stdout: "", stderr: "Boot-out failed: 3: No such process\n" };
      const job = this.job;
      if (job?.running) {
        if (!this.ignoreTerm) job.terminate();
        if (!this.bootoutWaits || this.ignoreTerm) {
          // 待たずに返る: job が終わったら外れる。止める処理の間も世界の時刻は進む（bot の時計を進める）。
          void job.done.then(() => {
            if (this.job === job) {
              this.loaded = false;
              this.job = undefined;
            }
          });
          if (!this.ignoreTerm) void job.untilDone().catch(() => undefined);
          return ok();
        }
        await job.untilDone();
      }
      this.loaded = false;
      this.job = undefined;
      return ok();
    }
    return { code: 64, stdout: "", stderr: `偽の launchctl が知らない呼び出し: ${args.join(" ")}\n` };
  }

  private load(plist: string): void {
    this.loaded = true;
    // RunAtLoad が真なら、読み込んだときに起こす（ProgramArguments の service run が見張り役）。
    if (/<key>RunAtLoad<\/key>\s*<true\/>/.test(plist) && /<string>service<\/string>\s*<string>run<\/string>/.test(plist)) {
      this.job = new Job(this, plist);
    } else {
      this.job = undefined;
    }
  }

  /** PC の電源が切れた: 動いていた見張り役と bot は止める処理を通らずに消え、何も読み込まれていない。 */
  powerOff(): void {
    const job = this.job;
    if (job !== undefined) {
      for (const c of job.children) c.bot.crash();
      this.world.table.die(job.pid);
    }
    this.loaded = false;
    this.job = undefined;
  }

  /** PC を再起動してログインした: 前の job は消え、LaunchAgents にある設定を読み込む。 */
  login(): void {
    this.powerOff();
    let plist: string | undefined;
    try {
      plist = readFileSync(this.path, "utf8");
    } catch {
      plist = undefined;
    }
    if (plist !== undefined) this.load(plist);
  }
}

/** 常駐の設定のファイルの口（本物のファイル）に、書けない・消せないを足したもの。 */
export class FaultyFs implements ServiceFs {
  readonly real = createNodeServiceFs();
  failWrite = false;
  failRemove = false;
  read(path: string): Promise<string | undefined> {
    return this.real.read(path);
  }
  async write(path: string, text: string): Promise<void> {
    if (this.failWrite && path.endsWith(".plist")) throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: "EACCES" });
    return this.real.write(path, text);
  }
  async remove(path: string): Promise<void> {
    if (this.failRemove && path.endsWith(".plist")) throw Object.assign(new Error(`EACCES: permission denied, unlink '${path}'`), { code: "EACCES" });
    return this.real.remove(path);
  }
}

/** service の install・uninstall を走らせる世界（World の Slack・GitHub・git・プロセス表を共有する）。 */
export class ServiceWorld {
  readonly launchd: FakeLaunchd;
  readonly fs = new FaultyFs();
  platform = "darwin";
  scriptPath = SCRIPT;
  /** いま動いている node の場所（process.execPath の代わり）と install を打った PATH。 */
  nodePath = NODE;
  pathEnv: string | undefined = PATH_ENV;
  /** node の場所の realpath の口（#87）。値を返せばそれを使い、undefined なら設定の確かめの偽物（World の git）に渡す。 */
  nodeRealpath: ((path: string) => Promise<string | undefined>) | undefined;
  /** install・uninstall が走らせた launchctl 以外の呼び出し（設定の確かめの git）。 */
  readonly otherCalls: string[][] = [];
  constructor(readonly world: World) {
    this.launchd = new FakeLaunchd(world);
  }

  env(): CliEnv {
    const w = this.world;
    const proc: ProcessRunner = {
      run: async (command, args, options) => {
        if (command === "launchctl") return this.launchd.run(args);
        this.otherCalls.push([command, ...args]);
        // 設定の確かめ（git）は World の偽物に渡す。install・uninstall の呼び出しは bot に数えない（Bot を作らない）。
        return w.run(this.installer, command, args, options);
      },
    };
    return {
      home: w.home,
      service: {
        platform: this.platform,
        uid: UID,
        proc,
        realpath: async (p) => {
          const node = this.nodeRealpath === undefined ? undefined : await this.nodeRealpath(p);
          if (node !== undefined) return node;
          if (w.git.has(p)) return p;
          throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
        },
        fs: this.fs,
        table: w.table,
        clock: new QuickClock(),
        nodePath: this.nodePath,
        scriptPath: this.scriptPath,
        pathEnv: this.pathEnv,
      },
    };
  }

  /** install・uninstall の呼び出しの持ち主（World の呼び出しの記録で bot と分ける）。 */
  private readonly installer = { gone: false } as unknown as Bot;

  /** slackbot service <sub> を走らせ、終わるまで待つ。 */
  async service(sub: string): Promise<{ code: number; out: string; err: string; text: string }> {
    let out = "";
    let err = "";
    const code = await main(["service", sub], { stdout: (s) => (out += s), stderr: (s) => (err += s) }, this.env());
    return { code, out, err, text: `${out}${err}` };
  }

  /** HTTP（Slack・GitHub）の呼び出しの数（bot のものを含む）。 */
  httpCount(): number {
    return this.world.httpCalls.length;
  }

  plist(): string | undefined {
    try {
      return readFileSync(this.launchd.path, "utf8");
    } catch {
      return undefined;
    }
  }
}

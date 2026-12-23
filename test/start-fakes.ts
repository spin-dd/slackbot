// C2 slackbot start（src/start.ts）のテストが使う偽の世界: Slack（Web API と Socket Mode）・GitHub の gh・Claude Code・git・
// プロセス表・止めるシグナル。設定のフォルダは一時のフォルダ（fs.mkdtemp）に作り、テストの終わりに消す。
// bot の異常終了は、その bot の口を全部「応えない」にして（プロセスが消えたのと同じく、もう何も書かない）、
// 偽のプロセス表でその pid を死んだことにして再現する。
// node:test を読み込まない（npm test が拾うのは *.test.ts だけ）。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HttpClient, HttpRequest, HttpResponse } from "../src/check.js";
import { main, type CliEnv } from "../src/cli.js";
import type { ProcessRunner, RunOptions, RunResult } from "../src/deps.js";
import { createJournalFile, type JournalFile } from "../src/journal.js";
import type { ProcessTable } from "../src/lock.js";
import type { SocketConnection, SocketHandlers } from "../src/slack-real.js";
import type { StopSignals } from "../src/start.js";
import { ManualClock, never } from "./limit-fakes.js";

/** 起動した時刻（どの bot の時計もここから始める）。 */
export const T0 = new Date("2026-01-01T00:00:00Z");
/** 起動した時刻より後の発言の時刻（時計を 1 日まで進めても、起動した時刻より前にならない）。 */
export const ts = (n: number) => `${T0.getTime() / 1000 + 86_400}.${String(n).padStart(6, "0")}`;

export const BOT_TOKEN = "xoxb-start-secret-bot-token";
export const APP_TOKEN = "xapp-start-secret-app-token";
export const SECRETS = [BOT_TOKEN, APP_TOKEN];

export const ENV_OK = `SLACK_BOT_TOKEN=${BOT_TOKEN}\nSLACK_APP_TOKEN=${APP_TOKEN}\nTIME_LIMIT_MINUTES=30\n`;
export const envWith = (limitLine: string) => `SLACK_BOT_TOKEN=${BOT_TOKEN}\nSLACK_APP_TOKEN=${APP_TOKEN}\n${limitLine}`;

/** チャンネルの設定（欄が undefined なら書かない）。 */
export interface ChannelSpec {
  id?: string | undefined;
  repo?: string | undefined;
  mode?: string | undefined;
  workdir?: string | undefined;
}

/** 既定の 2 つのチャンネル: A は local、B は local。 */
export const CH_A: ChannelSpec = { id: "C0000000001", repo: "octo/one", mode: "local", workdir: "/work/one" };
export const CH_B: ChannelSpec = { id: "C0000000002", repo: "octo/two", mode: "local", workdir: "/work/two" };
export const USER = "U0123456789";

/** channels.yml を書く（欄が undefined なら書かない）。 */
export function channelsYml(channels: readonly ChannelSpec[], allowed = `[${USER}]`): string {
  const lines = [`allowed_users: ${allowed}`, "channels:"];
  for (const c of channels) {
    const fields = (["id", "repo", "mode", "workdir"] as const).filter((k) => c[k] !== undefined);
    fields.forEach((k, i) => lines.push(`${i === 0 ? "  - " : "    "}${k}: ${JSON.stringify(c[k])}`));
    if (fields.length === 0) lines.push("  - {}");
  }
  return `${lines.join("\n")}\n`;
}

export const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const ng = (stderr: string, code = 1): RunResult => ({ code, stdout: "", stderr });

// ---- プロセス表 ----

interface FakeProc {
  startedAt: Date;
  alive: boolean;
  /** 止める指定（シグナル）で止まるか。 */
  stoppable: boolean;
  onDeath?: () => void;
}

export class FakeProcessTable implements ProcessTable {
  readonly procs = new Map<number, FakeProc>();
  readonly kills: { pid: number; signal: string; group: boolean }[] = [];
  /** 始まった時刻を答えられないプロセス（ps が失敗した・応えない）。 */
  readonly unknownStart = new Set<number>();
  add(pid: number, startedAt: Date, stoppable = true, onDeath?: () => void): void {
    const p: FakeProc = { startedAt, alive: true, stoppable };
    if (onDeath !== undefined) p.onDeath = onDeath;
    this.procs.set(pid, p);
  }
  alive(pid: number): boolean {
    return this.procs.get(pid)?.alive ?? false;
  }
  /** 先頭（pgid のプロセス）は終わったが、同じグループの子が残っているグループ（pgid → 子が止められるか）。 */
  readonly orphanGroups = new Map<number, { stoppable: boolean }>();
  groupAlive(pgid: number): boolean {
    return this.alive(pgid) || this.orphanGroups.has(pgid);
  }
  async startedAt(pid: number): Promise<Date | undefined> {
    const p = this.procs.get(pid);
    if (this.unknownStart.has(pid)) return undefined;
    return p?.alive ? new Date(p.startedAt) : undefined;
  }
  kill(pid: number, signal: "SIGTERM" | "SIGKILL", group: boolean): void {
    this.kills.push({ pid, signal, group });
    const orphans = this.orphanGroups.get(pid);
    if (group && orphans?.stoppable) this.orphanGroups.delete(pid);
    const p = this.procs.get(pid);
    if (p?.alive && p.stoppable) this.die(pid);
  }
  /** そのプロセスが（自分で・止められて）終わった。 */
  die(pid: number): void {
    const p = this.procs.get(pid);
    if (p === undefined || !p.alive) return;
    p.alive = false;
    p.onDeath?.();
  }
  setStoppable(pid: number, stoppable: boolean): void {
    const p = this.procs.get(pid);
    if (p !== undefined) p.stoppable = stoppable;
  }
}

// ---- Socket Mode ----

export class FakeSocket {
  readonly sent: string[] = [];
  closed = false;
  constructor(
    readonly url: string,
    readonly handlers: SocketHandlers,
    readonly bot: Bot,
  ) {}
  /** Slack から知らせを送る。 */
  push(message: unknown): void {
    if (!this.closed) this.handlers.message(JSON.stringify(message));
  }
  /** Slack の側で切る。 */
  drop(): void {
    if (this.closed) return;
    this.closed = true;
    this.handlers.close();
  }
}

// ---- 世界 ----

export interface ClaudeRun {
  pid: number;
  bot: Bot;
  args: readonly string[];
  options: RunOptions | undefined;
  ended: boolean;
  exit(result?: RunResult): void;
  /** claude -p だけが終わり、起こした子（同じグループ）が残る: 呼び出しは返るが、プロセス表のグループは生きたまま。 */
  exitLeavingGroup(result?: RunResult): void;
}

export interface Post {
  channel: string;
  threadTs: string | undefined;
  text: string;
  markdown: boolean;
}

export class World {
  readonly home: string;
  readonly dir: string;
  readonly table = new FakeProcessTable();
  /** Slack: ok・届かない（ネットワークが切れている）・トークンを拒む。 */
  slack: "ok" | "down" = "ok";
  /** users.info の応えに重ねる項目（既定は正式メンバー）。 */
  member: Record<string, unknown> = {};
  /** Slack が拒むトークン。 */
  readonly rejectedTokens = new Set<string>();
  /** Socket Mode の hello を送るか。 */
  hello = true;
  /** 返信を失敗させる条件（失敗した返信は failedPosts に入る）。 */
  failPost: (post: Post) => boolean = () => false;
  /** スレッドの親投稿の本文（チャンネルの ID・発言の時刻 → 本文。F8）。無い発言は空の本文として返す（課題へのリンクの無い親投稿）。 */
  readonly parentTexts = new Map<string, string>();
  /** conversations.history（親投稿を読む）を応える前に待たせる（undefined を返せば待たせない）。報告スレッドの親投稿を読む間に止める場面（#229）。 */
  slackReadGate: (() => Promise<void> | undefined) | undefined;
  readonly posts: Post[] = [];
  readonly failedPosts: Post[] = [];
  readonly httpCalls: { bot: Bot; req: HttpRequest }[] = [];
  readonly sockets: FakeSocket[] = [];
  /** gh issue create を応えるまで待たせる（課題を作っている途中で止める場面）。undefined なら待たせない。 */
  ghCreateGate: Promise<void> | undefined;
  /**
   * 設定のフォルダの記録のファイル（requests.json・threads.json など）を書く前に待たせる（ファイルのパスと書く中身を受ける。undefined を返せば待たせない）。
   * 本物のファイルの書き込みが遅れる場面（負荷のある機械）を、決まった順で作る（#170）。
   */
  fileWriteGate: ((path: string, text: string) => Promise<void> | undefined) | undefined;
  /** 書き終えた記録のファイルの書き込み（パスと中身。書いた順）。 */
  readonly fileWrites: { path: string; text: string }[] = [];
  /** 課題へのコメント: ok・失敗する。 */
  ghComment: "ok" | "fail" = "ok";
  /** gh issue comment を応える前に待たせる（課題とその番号を受ける。undefined を返せば待たせない）。 */
  ghCommentGate: ((repo: string, number: string) => Promise<void> | undefined) | undefined;
  readonly comments: { repo: string; number: string; body: string }[] = [];
  readonly issues: { repo: string; title: string; number: number }[] = [];
  /** gh issue view の応え（既定は結果のコメントが無い）。 */
  ghView: (repo: string, number: string) => RunResult = () => ok(JSON.stringify({ comments: [] }));
  readonly procCalls: { bot: Bot; command: string; args: readonly string[]; options: RunOptions | undefined }[] = [];
  readonly claudeRuns: ClaudeRun[] = [];
  /** 次に起こす claude -p が止める指定（シグナル）で止まるか。 */
  stoppable = true;
  /** git の clone の根 → origin の URL。 */
  readonly git = new Map<string, string>([
    ["/work/one", "git@github.com:octo/one.git"],
    ["/work/two", "https://github.com/octo/two.git"],
  ]);
  private nextPid = 50_000;
  private nextEnvelope = 0;
  private nextSocket = 0;

  constructor(t: { after(fn: () => void): void }) {
    this.home = mkdtempSync(join(tmpdir(), "slackbot-start-"));
    this.dir = join(this.home, ".config", "slackbot");
    t.after(() => rmSync(this.home, { recursive: true, force: true }));
  }

  /** 設定のファイルを書く（undefined なら書かない）。 */
  config(env: string | undefined, channels: string | undefined): void {
    mkdirSync(this.dir, { recursive: true });
    for (const [name, text] of [[".env", env], ["channels.yml", channels]] as const) {
      const path = join(this.dir, name);
      if (text === undefined) rmSync(path, { force: true });
      else writeFileSync(path, text);
    }
  }

  allocPid(): number {
    this.nextPid += 1;
    return this.nextPid;
  }

  bot(options: { pid?: number } = {}): Bot {
    return new Bot(this, options.pid ?? this.allocPid());
  }

  /** いまつながっている（閉じていない）Socket Mode の接続。 */
  openSockets(): FakeSocket[] {
    return this.sockets.filter((s) => !s.closed && !s.bot.gone);
  }

  /** 設定したチャンネルで bot にメンションする（type を message にすれば、メンションの無い発言の知らせ）。届いた接続と envelope_id を返す。 */
  mention(event: { type?: "message"; channel_type?: "channel"; channel: string; user?: string; text?: string; ts: string; thread_ts?: string }): { socket: FakeSocket; envelopeId: string } {
    const socket = this.openSockets().at(-1);
    if (socket === undefined) throw new Error("つながっている bot が無い");
    this.nextEnvelope += 1;
    const envelopeId = `env-${this.nextEnvelope}`;
    socket.push({
      type: "events_api",
      envelope_id: envelopeId,
      payload: { event: { type: "app_mention", user: USER, text: "<@UBOT> README を直して", ...event } },
    });
    return { socket, envelopeId };
  }

  /** スレッド（チャンネル・親の時刻）への返信のうち、文が prefix で始まるもの。 */
  postsTo(channel: string, threadTs: string, prefix = ""): Post[] {
    return this.posts.filter((p) => p.channel === channel && p.threadTs === threadTs && p.text.startsWith(prefix));
  }

  // ---- 口の中身 ----

  async http(bot: Bot, req: HttpRequest): Promise<HttpResponse> {
    this.httpCalls.push({ bot, req });
    const json = (status: number, body: unknown): HttpResponse => ({ status, body: JSON.stringify(body) });
    if (!req.url.startsWith("https://slack.com/api/")) return json(404, {});
    if (this.slack === "down") throw new Error("fetch failed");
    const token = (req.headers.Authorization ?? "").replace(/^Bearer /, "");
    if (this.rejectedTokens.has(token)) return json(200, { ok: false, error: "invalid_auth" });
    const method = req.url.slice("https://slack.com/api/".length);
    const form = new URLSearchParams(req.body ?? "");
    switch (method) {
      case "auth.test":
        return json(200, { ok: true, user: "mybot", user_id: "UBOT", team_id: "T1" });
      case "users.info":
        return json(200, { ok: true, user: { id: form.get("user"), team_id: "T1", deleted: false, is_bot: false, is_restricted: false, is_ultra_restricted: false, ...this.member } });
      case "apps.connections.open":
        this.nextSocket += 1;
        return json(200, { ok: true, url: `wss://wss-fake.slack.com/link/?ticket=t${this.nextSocket}` });
      case "conversations.history": {
        const gate = this.slackReadGate?.();
        if (gate !== undefined) await gate;
        const ts = form.get("latest") ?? "";
        return json(200, { ok: true, messages: [{ ts, text: this.parentTexts.get(`${form.get("channel")}:${ts}`) ?? "" }] });
      }
      case "chat.getPermalink":
        return json(200, { ok: true, permalink: `https://example.slack.com/archives/${form.get("channel")}/p${(form.get("message_ts") ?? "").replace(".", "")}` });
      case "chat.postMessage": {
        const body = JSON.parse(req.body ?? "{}") as Record<string, string | undefined>;
        const post: Post = {
          channel: body.channel ?? "",
          threadTs: body.thread_ts,
          text: body.markdown_text ?? body.text ?? "",
          markdown: body.markdown_text !== undefined,
        };
        if (this.failPost(post)) {
          this.failedPosts.push(post);
          throw new Error("fetch failed");
        }
        this.posts.push(post);
        return json(200, { ok: true, ts: `${this.posts.length}.000000` });
      }
      default:
        return json(200, { ok: false, error: "unknown_method" });
    }
  }

  /**
   * プロセスの口。別のプロセスグループで起こさない子（processGroup が真でない）は bot と同じ端末のプロセスグループに居るので、
   * 呼び出し中に端末のシグナル（Bot.terminalSignal）が来ると止まる: 呼び出しはシグナルで終わった形で返り、その後の世界への作用（課題を立てる・コメントを付ける）は起きない。
   */
  run(bot: Bot, command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    // 端末を持たない呼び出し手（test/service-fakes.ts の install・uninstall の持ち主は Bot でなく、terminalGroup を持たない）は、端末のシグナルを受けない。
    const group = (bot as Partial<Bot>).terminalGroup;
    if (options?.processGroup === true || group === undefined) return this.runChild(bot, command, args, options, () => false);
    let killedBy: "SIGINT" | "SIGHUP" | undefined;
    return new Promise<RunResult>((resolve, reject) => {
      const kill = (signal: "SIGINT" | "SIGHUP") => {
        killedBy ??= signal;
        resolve({ code: signal === "SIGINT" ? 130 : 129, stdout: "", stderr: "" });
      };
      group.add(kill);
      this.runChild(bot, command, args, options, () => killedBy !== undefined).then(
        (result) => {
          group.delete(kill);
          if (killedBy === undefined) resolve(result);
        },
        (error: unknown) => {
          group.delete(kill);
          if (killedBy === undefined) reject(error);
        },
      );
    });
  }

  private async runChild(bot: Bot, command: string, args: readonly string[], options: RunOptions | undefined, killed: () => boolean): Promise<RunResult> {
    this.procCalls.push({ bot, command, args: [...args], options });
    if (command === "git" && args[0] === "-C") {
      const dir = String(args[1]);
      const worktree = this.gitWorktree(dir, args.slice(2).filter((x, i, rest) => x !== "-c" && rest[i - 1] !== "-c"));
      if (worktree !== undefined) return worktree;
      const url = this.git.get(dir);
      if (url === undefined) return ng("fatal: not a git repository", 128);
      if (args[2] === "rev-parse") return ok(`${dir}\n`);
      if (args[2] === "remote") return ok(`${url}\n`);
    }
    if (command === "gh" && args[0] === "issue") {
      const repo = args[args.indexOf("--repo") + 1] ?? "";
      if (args[1] === "create") {
        if (this.ghCreateGate !== undefined) await this.ghCreateGate;
        if (killed()) return ng("signal", 130); // 端末のシグナルで止まった: 課題は立たない
        const number = this.issues.length + 1;
        this.issues.push({ repo, title: args[args.indexOf("--title") + 1] ?? "", number });
        return ok(`https://github.com/${repo}/issues/${number}\n`);
      }
      if (args[1] === "comment") {
        const gate = this.ghCommentGate?.(repo, String(args[2]));
        if (gate !== undefined) await gate;
        if (killed()) return ng("signal", 130); // 端末のシグナルで止まった: コメントは付かない
        if (this.ghComment === "fail") return ng("HTTP 502: Bad Gateway");
        this.comments.push({ repo, number: String(args[2]), body: options?.input ?? "" });
        // gh issue comment は付けたコメントの URL を出す（F4 が続きの依頼のコメントのリンクに使う）。
        return ok(`https://github.com/${repo}/issues/${String(args[2])}#issuecomment-${this.comments.length}\n`);
      }
      if (args[1] === "view") return this.ghView(repo, String(args[2]));
    }
    if (command === "claude" && args[0] === "--cloud") return ok();
    if (command === "claude" && args[0] === "-p") return this.claudePrint(bot, args, options);
    return ng(`偽物が知らない呼び出し: ${command} ${args.join(" ")}`, 127);
  }

  /** 課題ごとの worktree の git（F9）。worktree の中身は持たず、あるかどうかだけを覚える。分離は test/worktree.test.ts が本物の git で確かめる。 */
  readonly worktrees = new Set<string>();
  /** git worktree add を失敗させるか。 */
  failWorktree = false;
  private gitWorktree(dir: string, args: readonly string[]): RunResult | undefined {
    const at = (name: string) => args[0] === name;
    if (args.includes("--git-common-dir")) return this.git.has(dir) || this.worktrees.has(dir) ? ok("/common\n") : ng("fatal: cannot change to", 128);
    if (at("ls-remote")) return ok("ref: refs/heads/main\tHEAD\n0000\tHEAD\n");
    if (at("symbolic-ref") || at("show-ref")) return ng("", 1);
    if (at("fetch") || at("status") || at("rev-list")) return ok();
    if (!at("worktree")) return undefined;
    if (args[1] === "add") {
      if (this.failWorktree) return ng("fatal: could not create work tree dir", 128);
      this.worktrees.add(String(args.find((x) => x.startsWith("/"))));
    }
    if (args[1] === "remove") this.worktrees.delete(String(args[2]));
    if (args[1] === "list") return ok([dir, ...this.worktrees].map((path) => `worktree ${path}\0HEAD 0000\0\0`).join(""));
    return ok();
  }

  private claudePrint(bot: Bot, args: readonly string[], options: RunOptions | undefined): Promise<RunResult> {
    const pid = this.allocPid();
    return new Promise<RunResult>((resolve) => {
      const run: ClaudeRun = {
        pid,
        bot,
        args: [...args],
        options,
        ended: false,
        exit: (result = ok()) => {
          if (run.ended) return;
          run.ended = true;
          this.table.die(pid);
          resolve(result);
        },
        exitLeavingGroup: (result = ok()) => {
          if (run.ended) return;
          run.ended = true;
          // 先頭（claude -p）は終わり、子だけがグループに残る。
          this.table.orphanGroups.set(pid, { stoppable: this.table.procs.get(pid)?.stoppable ?? true });
          this.table.die(pid);
          resolve(result);
        },
      };
      this.claudeRuns.push(run);
      this.table.add(pid, bot.clock.now(), this.stoppable, () => run.exit({ code: 143, stdout: "", stderr: "terminated" }));
      options?.onSpawn?.(pid);
      const signal = options?.signal;
      if (signal !== undefined) {
        const onAbort = () => {
          const p = this.table.procs.get(pid);
          if (p?.stoppable) this.table.die(pid);
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }
}

/** 1 つの slackbot start のプロセス。 */
export class Bot {
  readonly clock = new ManualClock(T0);
  out = "";
  err = "";
  readonly exits: number[] = [];
  /** プロセスが消えた（異常終了・終わった）。口は全部応えなくなる。 */
  gone = false;
  private handler: ((signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void) | undefined;
  /** 呼び出し中の、bot と同じ端末のプロセスグループに居る子（別のプロセスグループで起こしていない子）を止める口。 */
  readonly terminalGroup = new Set<(signal: "SIGINT" | "SIGHUP") => void>();
  result: Promise<number> | undefined;
  code: number | undefined;

  constructor(
    readonly world: World,
    readonly pid: number,
  ) {
    world.table.add(pid, T0, false);
  }

  /** 口の全部。消えた後は応えない（never）。 */
  env(): CliEnv {
    const w = this.world;
    const gate = <T>(f: () => Promise<T>): Promise<T> => (this.gone ? never<T>() : f());
    const http: HttpClient = { request: (req) => gate(() => w.http(this, req)) };
    const proc: ProcessRunner = { run: (command, args, options) => gate(() => w.run(this, command, args, options)) };
    const signals: StopSignals = (handler) => {
      this.handler = handler;
      return () => {
        if (this.handler === handler) this.handler = undefined;
      };
    };
    const openFile = (path: string): JournalFile => {
      const real = createJournalFile(path);
      return {
        read: () => gate(() => real.read()),
        write: (text) =>
          gate(async () => {
            const held = w.fileWriteGate?.(path, text);
            if (held !== undefined) await held;
            await real.write(text);
            w.fileWrites.push({ path, text });
          }),
      };
    };
    return {
      home: w.home,
      start: {
        clock: this.clock,
        proc,
        http,
        realpath: async (p) => {
          if (w.git.has(p)) return p;
          throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
        },
        webSocket: (url: string, handlers: SocketHandlers): SocketConnection => {
          const socket = new FakeSocket(url, handlers, this);
          w.sockets.push(socket);
          if (w.hello) queueMicrotask(() => socket.push({ type: "hello", num_connections: 1 }));
          return {
            send: (text) => {
              if (!this.gone) socket.sent.push(text);
            },
            close: () => {
              socket.closed = true;
            },
          };
        },
        table: w.table,
        signals,
        pid: this.pid,
        exit: (code) => {
          this.exits.push(code);
          this.gone = true;
        },
        processEnv: {},
        openFile,
      },
    };
  }

  /** main(argv) を起こす（終わるのを待たない）。 */
  start(argv: readonly string[] = ["start"]): Promise<number> {
    const result = Promise.resolve(
      main(argv, { stdout: (s) => (this.out += s), stderr: (s) => (this.err += s) }, this.env()),
    ).then((code) => {
      this.code = code;
      return code;
    });
    this.result = result;
    return result;
  }

  /** 端末の出力の全部（標準出力と標準エラー）。 */
  output(): string {
    return `${this.out}${this.err}`;
  }

  get ready(): boolean {
    return this.out.includes("依頼を待っている");
  }

  /** 止めるシグナルを送る。 */
  signal(name: "SIGINT" | "SIGTERM" | "SIGHUP" = "SIGINT"): void {
    if (this.handler === undefined) throw new Error("bot がシグナルを受けていない");
    this.handler(name);
  }

  /**
   * 端末からのシグナル: Ctrl-C（SIGINT）は端末の前面のプロセスグループの全部に、端末を閉じた（SIGHUP）はそのセッションに届く。
   * bot と、bot が別のプロセスグループで起こしていない呼び出し中の子が同時に受ける——子は止まり、bot は止める処理に入る。
   */
  terminalSignal(name: "SIGINT" | "SIGHUP" = "SIGINT"): void {
    if (this.handler === undefined) throw new Error("bot がシグナルを受けていない");
    for (const kill of [...this.terminalGroup]) kill(name);
    this.terminalGroup.clear();
    this.handler(name);
  }

  /** 異常終了: 止める処理を通らずに消える（口は応えなくなり、プロセス表では死んだことになる）。 */
  crash(): void {
    this.gone = true;
    this.world.table.die(this.pid);
  }

  /**
   * pred が真になるまで待つ。advanceMs を渡せば、待つ間にこの bot の時計を進める（止める待ち・見張りの間隔を過ぎる）。
   * 本物のファイルの読み書きを挟むので、実時間でも少し待つ。
   */
  async waitFor(pred: () => boolean, what: string, advanceMs = 0): Promise<void> {
    for (let i = 0; i < 400; i += 1) {
      if (pred()) return;
      await new Promise((resolve) => setTimeout(resolve, 2));
      if (advanceMs > 0) await this.clock.advance(advanceMs);
    }
    throw new Error(`待っても ${what} にならない\n--- 出力 ---\n${this.output()}`);
  }

  /** 起動して依頼を待つまで進める。advanceMs を渡せば、待つ間に時計を進める（残った実行を止める待ち）。 */
  async untilReady(advanceMs = 0): Promise<void> {
    await this.waitFor(() => this.ready || this.code !== undefined, "依頼を待つ", advanceMs);
    if (!this.ready) throw new Error(`起動しなかった（${this.code}）\n${this.output()}`);
  }

  /** 止めるシグナルを送り、終わるまで待つ。 */
  async stop(advanceMs = 1_000): Promise<number> {
    this.signal();
    await this.waitFor(() => this.code !== undefined, "終わる", advanceMs);
    return this.code!;
  }
}

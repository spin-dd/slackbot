// slackbot のコマンドの入口。サブコマンド（init・start など）は機能の Issue が足す。
import { homedir, tmpdir } from "node:os";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { access, realpath } from "node:fs/promises";
import type { CheckDeps, CheckForm } from "./check.js";
import type { CloudDeployDeps } from "./cloud-deploy.js";
import { createConfigStore } from "./config.js";
import type { ProcessRunner, RunResult } from "./deps.js";
import { createTemplates, nodeInitFs, type InitForm, type InitFs } from "./init.js";
import { createRealClock, createRealExit, createRealHttp, createRealProcessRunner, createRealProcessTable, createRealStopSignals } from "./real.js";
import { createRealWebSocket } from "./slack-real.js";
import type { ServiceDeps, SupervisorDeps } from "./service.js";
import type { StartDeps, StopSignals } from "./start.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

/** 入口が外から受け取るもの。省けば本物（ホームのフォルダ・node:fs）を使う。テストが差し替える。 */
export interface CliEnv {
  home?: string;
  initFs?: InitFs;
  /** check が使う口（設定のフォルダを読む口はホームのフォルダから作る）。省けば本物。 */
  check?: Partial<Omit<CheckDeps, "store">> & {
    /** オフライン診断が確かめる Node.js の版。省けば spin-slackbot を動かしている Node.js の版（cli.md C4 オフライン診断）。 */
    nodeVersion?: string;
  };
  /** start が使う口（設定のフォルダを読む口とホームのフォルダは home から作る）。省けば本物。 */
  start?: Partial<Omit<StartDeps, "store" | "home">>;
  /** service（C3）が使う口。省けば本物。 */
  service?: CliServiceEnv;
  /** cloud deploy（C5）が使う口（設定のフォルダを読む口はホームのフォルダから作る）。省けば本物。 */
  cloud?: Partial<Omit<CloudDeployDeps, "store">>;
  /** update（C6）が使う口。prefix を省けば、動いているスクリプトの場所から npm のグローバルの置き場所を見つける。省けば本物。 */
  update?: {
    proc?: ProcessRunner;
    prefix?: string;
    /** 止める知らせ（Ctrl-C など）を受ける口。 */
    signals?: StopSignals;
    /** prefix を省いたとき、見分ける対象にするスクリプトの場所（realpath 済み）。 */
    script?: string;
    /** 見分け方が使う OS（既定は動いている OS）。 */
    platform?: NodeJS.Platform;
    /** Windows で、npm のグローバルの置き場所のしるし（コマンドの shim）があるかを見る口。 */
    exists?: (path: string) => boolean | Promise<boolean>;
  };
}

/** service（C3）の install・uninstall・見張り役（run）・常駐の bot（bot）が使う口。省けば本物。 */
export interface CliServiceEnv extends Partial<Omit<ServiceDeps, "store" | "home">> {
  /** 見張り役（service run）の口。 */
  supervisor?: Partial<SupervisorDeps>;
  /** 常駐の bot（service bot）で、捕まえていない例外を異常終了の値で終わらせる受け手を置く。 */
  installCrashExit?: () => void;
}

/** 使い方の誤り（引数なし・知らないサブコマンド・知らない指定）の終了コード。値は実装で決める（cli.md「共通」）。 */
export const EXIT_USAGE = 2;

/** コマンドが止まった（使い方の誤りでない）ときの終了コード。値は実装で決める（cli.md「共通」）。 */
export const EXIT_FAILURE = 1;

export const USAGE = `使い方: spin-slackbot <コマンド> [指定]

Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる。

コマンド:
  init            PC の形の設定の雛形（.env・channels.yml）を ~/.config/slackbot/ に作る
  init --cloud    クラウドの形の設定の雛形を ~/.config/slackbot/cloud/ に作る
  check           PC の形の設定を 1 項目ずつ確かめる（読むだけで、設定・Slack・GitHub を書き換えない）
  check --cloud   クラウドの形の設定（~/.config/slackbot/cloud/）を確かめる
  check --offline [--cloud]  設定の形式と前提コマンドを確認する（外部サービスへの認証・疎通は未確認）
  start           PC の形の bot を動かす（設定を確かめ、Slack につないで依頼を待つ。止めるときは Ctrl-C）
  update <vX.Y.Z>  指定したリリースに更新する
  service install    ログインしたら bot が起動する常駐の設定を作り、bot を起動する（macOS）
  service uninstall  常駐を止めて、常駐の設定を消す（.env・channels.yml は残す）
  cloud deploy    クラウドの形の設定を確かめ、受付（Cloudflare Workers）に設定と秘密を載せて deploy する（wrangler を使う）

指定:
  -h, --help    この使い方を表示する
`;

/** Slack につながらずに止まった（start）ときの終了コード（つながらない値。cli.md「共通」・Q-S-033。値は実装で決める）。 */
export const EXIT_UNREACHABLE = 3;

/** 入口。check・start は Slack・GitHub に問い合わせるので Promise を返す。ほかは数を返す。 */
export function main(argv: readonly string[], io: CliIo, env: CliEnv = {}): number | Promise<number> {
  const [first, ...rest] = argv;
  if (first === "-h" || first === "--help") {
    io.stdout(USAGE);
    return 0;
  }
  if (first === undefined) {
    io.stderr(USAGE);
    return EXIT_USAGE;
  }
  if (first === "init") return init(rest, io, env);
  if (first === "check") return check(rest, io, env);
  if (first === "start") return start(rest, io, env);
  if (first === "update") return update(rest, io, env);
  if (first === "service") return service(rest, io, env);
  if (first === "cloud") return cloud(rest, io, env);
  io.stderr(`知らないコマンドか指定: ${first}\n\n${USAGE}`);
  return EXIT_USAGE;
}

async function update(args: readonly string[], io: CliIo, env: CliEnv): Promise<number> {
  const [tag] = args;
  if (args.length !== 1 || tag === undefined || !/^v\d+\.\d+\.\d+$/.test(tag)) {
    io.stderr("使い方: spin-slackbot update <vX.Y.Z>\n");
    return EXIT_USAGE;
  }
  const u = env.update;
  // 止める知らせ（Ctrl-C など）が npm の終わる前に届いたか。届いたら成功として終えない（C6-13）。
  let interrupted = false;
  const interruptedMessage = () => {
    io.stderr(`更新の途中で止められました。Slackbot ${tag} に入れ直せたかは分かりません。もう一度 spin-slackbot update ${tag} を実行してください。\n`);
    return EXIT_FAILURE;
  };
  let result: RunResult;
  try {
    const prefix =
      u?.prefix ??
      (await installedNpmPrefix(u?.script ?? (await realpath(fileURLToPath(import.meta.url))), u?.platform ?? process.platform, u?.exists ?? pathExists));
    if (prefix === undefined) {
      io.stderr("npm でグローバルにインストールした Slackbot から update を実行してください。\n");
      return EXIT_FAILURE;
    }
    const npm = u?.proc ?? createRealProcessRunner();
    const controller = new AbortController();
    const unsubscribe = (u?.signals ?? createRealStopSignals())(() => {
      interrupted = true;
      controller.abort();
    });
    try {
      result = await npm.run("npm", ["install", "--global", "--prefix", prefix, `github:spin-dd/slackbot#${tag}`], { signal: controller.signal });
    } finally {
      unsubscribe();
    }
  } catch {
    if (interrupted) return interruptedMessage();
    io.stderr("npm を実行できませんでした。npm のインストールと PATH を確認してください。\n");
    return EXIT_FAILURE;
  }
  if (interrupted) return interruptedMessage();
  if (result.code !== 0) {
    io.stderr(`Slackbot ${tag} に更新できませんでした。公開タグと npm の設定を確認してください。\n`);
    return EXIT_FAILURE;
  }
  io.stdout(`Slackbot ${tag} に更新しました。動作中のボットは再起動すると反映されます。\n`);
  return 0;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 動いているスクリプトが npm のグローバルの置き場所に入っているなら、その置き場所（--prefix に渡す値）を返す。入っていなければ undefined（npx のキャッシュなど）。
 * POSIX は `<prefix>/lib/node_modules/slackbot/dist/…`。Windows は `<prefix>\node_modules\slackbot\dist\…` で `lib` が無いので、
 * npx のキャッシュ（`…\_npx\<hash>\node_modules\…`）と見分けるのに、npm がグローバルの置き場所の直下に置くコマンドの shim（spin-slackbot.cmd）を見る。
 */
export async function installedNpmPrefix(
  script: string,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean | Promise<boolean> = pathExists,
): Promise<string | undefined> {
  const path = platform === "win32" ? win32 : posix;
  const dist = path.dirname(script);
  const pkg = path.dirname(dist);
  const modules = path.dirname(pkg);
  if (path.basename(dist) !== "dist" || path.basename(pkg) !== "slackbot" || path.basename(modules) !== "node_modules") return undefined;
  const dir = path.dirname(modules);
  if (platform === "win32") return (await exists(path.join(dir, "spin-slackbot.cmd"))) ? dir : undefined;
  return path.basename(dir) === "lib" ? path.dirname(dir) : undefined;
}

function init(args: readonly string[], io: CliIo, env: CliEnv): number {
  let form: InitForm = "pc";
  for (const arg of args) {
    if (arg === "--cloud" && form === "pc") {
      form = "cloud";
      continue;
    }
    io.stderr(`知らないコマンドか指定: init ${arg}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  let home: string;
  try {
    home = env.home ?? homedir();
  } catch (error) {
    io.stderr(`ホームのフォルダが分からないので、設定の雛形を作れない: ${String(error)}\n`);
    return EXIT_FAILURE;
  }
  let result;
  try {
    result = createTemplates(home, form, env.initFs ?? nodeInitFs);
  } catch (error) {
    // ホームのフォルダが絶対パスでない、など（configDir が止める）。まだ何も作っていない。
    io.stderr(`設定の雛形を作れない: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
  if (!result.ok) {
    let text = `設定のフォルダに書けないので、何も作らずに止まった: ${result.path}（${result.reason}）\n`;
    if (result.leftovers.length > 0) {
      text += `途中で作ったものを消せなかった。手で消す:\n${result.leftovers.map((p) => `  ${p}\n`).join("")}`;
    }
    io.stderr(text);
    return EXIT_FAILURE;
  }
  const lines = [`設定のフォルダ: ${result.dir}`];
  for (const p of result.created) lines.push(`作った: ${p}`);
  for (const p of result.kept) lines.push(`既にあるので残した（上書きしていない）: ${p}`);
  for (const p of result.leftovers) lines.push(`途中の一時のファイルを消せなかった。手で消す: ${p}`);
  lines.push(
    form === "cloud"
      ? "設定を入力したら、spin-slackbot check --cloud --offline で診断する。"
      : "設定を入力したら、spin-slackbot check --offline で診断する。",
  );
  io.stdout(`${lines.join("\n")}\n`);
  return 0;
}

function check(args: readonly string[], io: CliIo, env: CliEnv): number | Promise<number> {
  let form: CheckForm = "pc";
  let offline = false;
  for (const arg of args) {
    if (arg === "--cloud" && form === "pc") {
      form = "cloud";
      continue;
    }
    if (arg === "--offline" && !offline) {
      offline = true;
      continue;
    }
    io.stderr(`知らないコマンドか指定: check ${arg}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  let deps: CheckDeps;
  try {
    deps = {
      store: createConfigStore({ home: env.home ?? homedir() }),
      proc: env.check?.proc ?? createRealProcessRunner(),
      http: env.check?.http ?? createRealHttp(),
      realpath: env.check?.realpath ?? ((p: string) => realpath(p)),
    };
  } catch (error) {
    io.stderr(`設定を確かめる準備ができない: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
  return runCheckCommand(form, deps, io, offline ? (env.check?.nodeVersion ?? process.versions.node) : undefined);
}

/** nodeVersion を渡せばオフライン診断（その Node.js の版を確かめる）、省けば外のサービスに問い合わせる確かめ。 */
async function runCheckCommand(form: CheckForm, deps: CheckDeps, io: CliIo, nodeVersion: string | undefined): Promise<number> {
  try {
    // check.ts（と YAML を読む部品）は check のときだけ読み込む。init などは部品が無くても動く。
    const { formatResult, runCheck } = await import("./check.js");
    const result = await runCheck(form, deps, nodeVersion !== undefined ? { offline: { nodeVersion } } : {});
    io.stdout(formatResult(result, form, nodeVersion !== undefined));
    return result.ok ? 0 : EXIT_FAILURE;
  } catch (error) {
    io.stderr(`設定を確かめている途中で止まった: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

function start(args: readonly string[], io: CliIo, env: CliEnv): number | Promise<number> {
  if (args.length > 0) {
    io.stderr(`知らないコマンドか指定: start ${args[0]}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  let deps: StartDeps;
  try {
    const s = env.start ?? {};
    const home = env.home ?? homedir();
    deps = {
      store: createConfigStore({ home }),
      home,
      clock: s.clock ?? createRealClock(),
      proc: s.proc ?? createRealProcessRunner(),
      http: s.http ?? createRealHttp(),
      realpath: s.realpath ?? ((p: string) => realpath(p)),
      webSocket: s.webSocket ?? createRealWebSocket(),
      table: s.table ?? createRealProcessTable(),
      signals: s.signals ?? createRealStopSignals(),
      pid: s.pid ?? process.pid,
      exit: s.exit ?? createRealExit(),
      processEnv: s.processEnv ?? process.env,
    };
    if (s.openFile !== undefined) deps.openFile = s.openFile;
  } catch (error) {
    io.stderr(`bot を動かす準備ができない: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
  return runStartCommand(deps, io);
}

async function runStartCommand(deps: StartDeps, io: CliIo): Promise<number> {
  try {
    // start.ts（と YAML を読む部品）は start のときだけ読み込む。
    const { runStart } = await import("./start.js");
    return await runStart(io, deps);
  } catch (error) {
    io.stderr(`bot が途中で止まった: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

// ---- C3 slackbot service（#38）。上の塊を書き換えずに、末尾に別の塊で置く。----

function service(args: readonly string[], io: CliIo, env: CliEnv): number | Promise<number> {
  const [sub, ...rest] = args;
  if (rest.length > 0 || (sub !== "install" && sub !== "uninstall" && sub !== "run" && sub !== "bot")) {
    io.stderr(`知らないコマンドか指定: service${args.length > 0 ? ` ${args.join(" ")}` : ""}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (sub === "bot") return serviceBot(io, env);
  if (sub === "run") return serviceRun(io, env);
  return serviceInstallOrUninstall(sub, io, env);
}

/** 入れた slackbot の場所（このプロセスの入口のファイルの realpath）。 */
async function scriptLocation(): Promise<string> {
  const entry = process.argv[1];
  if (entry === undefined || entry === "") throw new Error("slackbot の場所が分からない");
  return realpath(entry);
}

async function serviceInstallOrUninstall(sub: "install" | "uninstall", io: CliIo, env: CliEnv): Promise<number> {
  try {
    const s = env.service ?? {};
    const home = env.home ?? homedir();
    const { createNodeServiceFs } = await import("./service-real.js");
    const deps: ServiceDeps = {
      platform: s.platform ?? process.platform,
      home,
      uid: s.uid ?? process.getuid?.() ?? -1,
      store: createConfigStore({ home }),
      proc: s.proc ?? createRealProcessRunner(),
      realpath: s.realpath ?? ((p: string) => realpath(p)),
      fs: s.fs ?? createNodeServiceFs(),
      table: s.table ?? createRealProcessTable(),
      clock: s.clock ?? createRealClock(),
      nodePath: s.nodePath ?? process.execPath,
      scriptPath: s.scriptPath ?? (await scriptLocation()),
      pathEnv: "pathEnv" in s ? s.pathEnv : process.env.PATH,
    };
    const { runInstall, runUninstall } = await import("./service.js");
    return await (sub === "install" ? runInstall(io, deps) : runUninstall(io, deps));
  } catch (error) {
    io.stderr(`spin-slackbot service ${sub} が途中で止まった: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

/** 見張り役（launchd が起こす。使い方の文には出さない）。 */
async function serviceRun(io: CliIo, env: CliEnv): Promise<number> {
  try {
    const s = env.service?.supervisor ?? {};
    let spawner: Pick<SupervisorDeps, "spawnBot" | "terminate"> | undefined;
    if (s.spawnBot === undefined || s.terminate === undefined) {
      const { createRealBotSpawner } = await import("./service-real.js");
      spawner = createRealBotSpawner(env.service?.nodePath ?? process.execPath, env.service?.scriptPath ?? (await scriptLocation()));
    }
    const deps: SupervisorDeps = {
      spawnBot: s.spawnBot ?? spawner!.spawnBot,
      terminate: s.terminate ?? spawner!.terminate,
      signals: s.signals ?? createRealStopSignals(),
      clock: s.clock ?? createRealClock(),
      log: s.log ?? ((line: string) => io.stderr(`${line}\n`)),
    };
    const { runSupervisor } = await import("./service.js");
    return await runSupervisor(deps);
  } catch (error) {
    io.stderr(`spin-slackbot service: 見張り役が途中で止まった: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

/** 常駐の bot（見張り役が起こす。使い方の文には出さない）: 捕まえていない例外を異常終了の値にしてから start と同じに動く。 */
async function serviceBot(io: CliIo, env: CliEnv): Promise<number> {
  try {
    if (env.service?.installCrashExit !== undefined) env.service.installCrashExit();
    else (await import("./service-real.js")).installRealCrashExit();
  } catch (error) {
    io.stderr(`bot を動かす準備ができない: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
  return start([], io, env);
}

// ---- C5 spin-slackbot cloud deploy（#108）。上の塊を書き換えずに、末尾に別の塊で置く。----

function cloud(args: readonly string[], io: CliIo, env: CliEnv): number | Promise<number> {
  if (args.length !== 1 || args[0] !== "deploy") {
    io.stderr(`知らないコマンドか指定: cloud${args.length > 0 ? ` ${args.join(" ")}` : ""}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  return cloudDeploy(io, env);
}

async function cloudDeploy(io: CliIo, env: CliEnv): Promise<number> {
  try {
    const c = env.cloud ?? {};
    const { createNodeDeployFs, runCloudDeploy } = await import("./cloud-deploy.js");
    const deps: CloudDeployDeps = {
      store: createConfigStore({ home: env.home ?? homedir() }),
      proc: c.proc ?? createRealProcessRunner(),
      http: c.http ?? createRealHttp(),
      realpath: c.realpath ?? ((p: string) => realpath(p)),
      fs: c.fs ?? (await createNodeDeployFs()),
      tmpRoot: c.tmpRoot ?? tmpdir(),
      // 入れた先の dist/cli.js から見た worker/（package.json の files に入れてある）。
      workerDir: c.workerDir ?? fileURLToPath(new URL("../worker", import.meta.url)),
      signals: c.signals ?? createRealStopSignals(),
    };
    return await runCloudDeploy(io, deps);
  } catch (error) {
    io.stderr(`spin-slackbot cloud deploy が途中で止まった: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

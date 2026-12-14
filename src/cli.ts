// slackbot のコマンドの入口。サブコマンド（init・start など）は機能の Issue が足す。
import { homedir } from "node:os";
import { realpath } from "node:fs/promises";
import type { CheckDeps, CheckForm } from "./check.js";
import { createConfigStore } from "./config.js";
import { createTemplates, nodeInitFs, type InitForm, type InitFs } from "./init.js";
import { createRealClock, createRealExit, createRealHttp, createRealProcessRunner, createRealProcessTable, createRealStopSignals } from "./real.js";
import { createRealWebSocket } from "./slack-real.js";
import type { StartDeps } from "./start.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

/** 入口が外から受け取るもの。省けば本物（ホームのフォルダ・node:fs）を使う。テストが差し替える。 */
export interface CliEnv {
  home?: string;
  initFs?: InitFs;
  /** check が使う口（設定のフォルダを読む口はホームのフォルダから作る）。省けば本物。 */
  check?: Partial<Omit<CheckDeps, "store">>;
  /** start が使う口（設定のフォルダを読む口とホームのフォルダは home から作る）。省けば本物。 */
  start?: Partial<Omit<StartDeps, "store" | "home">>;
}

/** 使い方の誤り（引数なし・知らないサブコマンド・知らない指定）の終了コード。値は実装で決める（cli.md「共通」）。 */
export const EXIT_USAGE = 2;

/** コマンドが止まった（使い方の誤りでない）ときの終了コード。値は実装で決める（cli.md「共通」）。 */
export const EXIT_FAILURE = 1;

export const USAGE = `使い方: slackbot <コマンド> [指定]

Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる。

コマンド:
  init            PC の形の設定の雛形（.env・channels.yml）を ~/.config/slackbot/ に作る
  init --cloud    クラウドの形の設定の雛形を ~/.config/slackbot/cloud/ に作る
  check           PC の形の設定を 1 項目ずつ確かめる（読むだけで、設定・Slack・GitHub を書き換えない）
  check --cloud   クラウドの形の設定（~/.config/slackbot/cloud/）を確かめる
  start           PC の形の bot を動かす（設定を確かめ、Slack につないで依頼を待つ。止めるときは Ctrl-C）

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
  io.stderr(`知らないコマンドか指定: ${first}\n\n${USAGE}`);
  return EXIT_USAGE;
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
      ? "雛形の欄を書いてから、slackbot cloud deploy を走らせる。"
      : "雛形の欄を書いてから、slackbot check で確かめ、slackbot start で動かす。",
  );
  io.stdout(`${lines.join("\n")}\n`);
  return 0;
}

function check(args: readonly string[], io: CliIo, env: CliEnv): number | Promise<number> {
  let form: CheckForm = "pc";
  for (const arg of args) {
    if (arg === "--cloud" && form === "pc") {
      form = "cloud";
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
  return runCheckCommand(form, deps, io);
}

async function runCheckCommand(form: CheckForm, deps: CheckDeps, io: CliIo): Promise<number> {
  try {
    // check.ts（と YAML を読む部品）は check のときだけ読み込む。init などは部品が無くても動く。
    const { formatResult, runCheck } = await import("./check.js");
    const result = await runCheck(form, deps);
    io.stdout(formatResult(result, form));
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

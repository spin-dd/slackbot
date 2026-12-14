// slackbot のコマンドの入口。サブコマンド（init・start など）は機能の Issue が足す。
import { homedir } from "node:os";
import { createTemplates, nodeInitFs, type InitForm, type InitFs } from "./init.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

/** 入口が外から受け取るもの。省けば本物（ホームのフォルダ・node:fs）を使う。テストが差し替える。 */
export interface CliEnv {
  home?: string;
  initFs?: InitFs;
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

指定:
  -h, --help    この使い方を表示する
`;

export function main(argv: readonly string[], io: CliIo, env: CliEnv = {}): number {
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

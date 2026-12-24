// C5 spin-slackbot cloud deploy: クラウドの形の設定を確かめ、通れば受付（Worker）に設定と秘密を載せて deploy し、
// Slack と GitHub に登録する URL を知らせる。振る舞いは docs/v1/spec/cli.md の「C5 spin-slackbot cloud deploy」を正とする。
//
// - 読むのは ~/.config/slackbot/cloud/ の .env と channels.yml だけで、書き換えない。Slack に発言せず、GitHub に課題・コメント・webhook を作らない。
// - 受付のコード・秘密・チャンネルの設定は、wrangler deploy の 1 回で一緒に載せる（--secrets-file と、wrangler の設定の vars）。
//   秘密を wrangler secret put で別に載せない——途中で失敗すると、新しい秘密と古いコードが混ざる（cli.md C5「エラー」）。
// - 秘密は OS の一時のフォルダに権限 0600 の JSON で書き、wrangler に渡したら成否に依らず消す。コマンドの引数・wrangler の設定・出力に秘密の値を書かない（原則 P-1）。
// - wrangler は依存に入れず、利用者の PATH の wrangler を使う（仕様が「wrangler が無い」を誤りに挙げる）。
import { formatLine, parseChannels, parseEnv, ROUTINE_TOKEN_NAMES, ROUTINE_URL_NAMES, runCheck, trimSpace, type CheckDeps, type CheckLine } from "./check.js";
import { EXIT_FAILURE, type CliIo } from "./cli.js";
import type { ProcessRunner, RunResult } from "./deps.js";
import { redact } from "./redact.js";
import type { StopSignals } from "./start.js";
import { MIN_WRANGLER, parseWranglerVersion, supportedWranglerVersion } from "./wrangler-version.js";

/** 受付が env から読む秘密の名前（worker/src/env.ts の SECRET_NAMES と同じ。test/cloud-deploy.test.ts が一致を見る）。 */
export const DEPLOY_SECRET_NAMES = ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET"] as const;

/** Routines を使うチャンネルがあるときだけ載せる欄の名前（worker/src/env.ts の ROUTINE_ENV_NAMES と同じ）。 */
export const DEPLOY_ROUTINE_NAMES = [...ROUTINE_URL_NAMES, ...ROUTINE_TOKEN_NAMES] as const;

/** 受付が読むチャンネルの設定と許可リストの、平文の変数の名前（#103 G1 と合わせた）。 */
export const SETTINGS_VAR = "SLACKBOT_SETTINGS";

/** 受付のソースの中で、wrangler の設定の元と入口の場所（workerDir から）。 */
export const WRANGLER_BASE = "wrangler.json";
export const WORKER_ENTRY = "src/index.ts";

/** deploy が使う一時のフォルダの口。本物は node:fs、テストは一時のフォルダか偽物を渡す。 */
export interface DeployFs {
  /** tmpRoot の下に新しい空のフォルダを作り、その絶対パスを返す。 */
  makeTempDir(tmpRoot: string): Promise<string>;
  /** ファイルを書く（mode はファイルの権限）。 */
  writeFile(path: string, text: string, mode: number): Promise<void>;
  /** ファイルを読む。無ければ undefined。 */
  readFile(path: string): Promise<string | undefined>;
  /** ファイルがあるか。 */
  exists(path: string): Promise<boolean>;
  /** フォルダを中身ごと消す。 */
  removeDir(path: string): Promise<void>;
}

/** cloud deploy が外から受け取るもの。本物は CLI の入口が作り、テストは偽物を渡す。 */
export interface CloudDeployDeps extends CheckDeps {
  fs: DeployFs;
  /** 一時のフォルダを作る場所（OS の一時の場所。入れた先のフォルダと cwd ではない）。 */
  tmpRoot: string;
  /** 配った受付のソースのフォルダ（入れた先の worker/）の絶対パス。 */
  workerDir: string;
  /**
   * 止める知らせ（Ctrl-C の SIGINT・SIGTERM・SIGHUP）を受ける口。runCloudDeploy の始めから終わりまで受け、node の既定の止め方（すぐ終わり、後片付けをしない）をさせない。
   * wrangler deploy を呼ぶ前に受けたら、呼ばずに何も載せずに止まる。呼んだ後に受けたら、deploy の結果に依らず成功として終えない（cli.md C5「エラー」・Q-D-104）。
   * Ctrl-C は前面の wrangler にも届くので、wrangler が終わってから一時のフォルダ（秘密を含む）を消して止まる。
   * 起動の検査（Slack・GitHub への問い合わせ）の最中に受けたら、問い合わせを打ち切り、返るのを待たずに止まる（#174）。
   */
  signals: StopSignals;
}

function join(dir: string, name: string): string {
  return `${dir.replace(/\/+$/, "")}/${name}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** wrangler の出力から、deploy した受付の URL（workers.dev）を拾う。 */
export function findWorkerUrl(text: string): string | undefined {
  return /https:\/\/[A-Za-z0-9.-]+\.workers\.dev\b/.exec(text)?.[0];
}

/** 出力の中の受付の URL（workers.dev）の全部。 */
const WORKER_URL_ALL = /https:\/\/[A-Za-z0-9.-]+\.workers\.dev\b/g;

/** 受付に載せるチャンネルの設定と許可リスト（channels.yml の欄の名前のまま）。 */
export interface DeployedSettings {
  auth?: string;
  allowed_users: string[];
  denied_users?: string[];
  channels: DeployedChannel[];
}

interface DeployedChannel {
  id: string;
  repo: string;
  routine_approvers?: string[];
}

/** 起動の検査を通った channels.yml から、受付に載せる設定を作る。値の前後の空白は除く。 */
export function settingsFromChannels(text: string): DeployedSettings | undefined {
  const parsed = parseChannels(text);
  if (!parsed.ok) return undefined;
  const { auth, allowedUsers, deniedUsers = [], channels } = parsed.file;
  if (!Array.isArray(allowedUsers) || !Array.isArray(deniedUsers) || !Array.isArray(channels)) return undefined;
  if (![...allowedUsers, ...deniedUsers].every((u) => typeof u === "string")) return undefined;
  const ids = (list: readonly unknown[]) => list.map((u) => trimSpace(String(u)));
  const list: DeployedChannel[] = [];
  for (const c of channels) {
    if (c.wrongType || typeof c.id !== "string" || typeof c.repo !== "string") return undefined;
    const approvers = c.routineApprovers;
    if (approvers !== undefined && !(Array.isArray(approvers) && approvers.every((a) => typeof a === "string"))) return undefined;
    list.push({ id: trimSpace(c.id), repo: trimSpace(c.repo), ...(approvers === undefined ? {} : { routine_approvers: approvers.map(trimSpace) }) });
  }
  return { ...(typeof auth === "string" ? { auth: trimSpace(auth) } : {}), allowed_users: ids(allowedUsers), ...(deniedUsers.length > 0 ? { denied_users: ids(deniedUsers) } : {}), channels: list };
}

/** 載せる wrangler の設定を作る。元の設定に、入口の絶対パスとチャンネルの設定の変数を足す（秘密は入れない）。 */
export function deployConfig(base: Record<string, unknown>, workerDir: string, settings: DeployedSettings): Record<string, unknown> {
  const main = typeof base.main === "string" ? base.main : WORKER_ENTRY;
  const vars = typeof base.vars === "object" && base.vars !== null && !Array.isArray(base.vars) ? (base.vars as Record<string, unknown>) : {};
  return { ...base, main: join(workerDir, main.replace(/^\.\//, "")), vars: { ...vars, [SETTINGS_VAR]: JSON.stringify(settings) } };
}

async function runTool(proc: ProcessRunner, args: readonly string[], cwd?: string): Promise<RunResult | { notFound: string }> {
  try {
    return await proc.run("wrangler", args, cwd !== undefined ? { cwd } : undefined);
  } catch (error) {
    return { notFound: errorText(error) };
  }
}

/**
 * wrangler deploy の出力に、版を上げて切り替えた印があるか（#114）。wrangler は版を上げると `Uploaded <名前>`、切り替えると `Current Version ID:` を出し、
 * その後に Cron の更新を別に呼ぶ——そこで落ちると、0 以外で終わっても新しい版が動いていることがある。`Uploading` は印に数えない（上げる前）。
 */
export function mayHaveSwitched(output: string): boolean {
  return /\bUploaded\b|Current Version ID:/.test(output);
}

/** 起動の検査の結果のうち、通らなかった行。届かなかった項目は誤りとして名指す（cli.md C5「エラー」）。 */
function failedLines(lines: readonly CheckLine[]): CheckLine[] {
  return lines
    .filter((l) => l.status === "誤り" || l.status === "届かなかった")
    .map((l) => (l.status === "届かなかった" ? { ...l, status: "誤り" as const, detail: `届かなかったので確かめられなかった（誤りに数える）: ${l.detail}` } : l));
}

/**
 * C5 の本体。止める知らせは始めから終わりまで受ける——受けたら、wrangler deploy を呼ぶ前なら呼ばずに止まり、
 * 呼んだ後なら deploy の結果に依らず成功として終えない（cli.md C5「エラー」・Q-D-104）。
 */
export async function runCloudDeploy(io: CliIo, deps: CloudDeployDeps): Promise<number> {
  let stopped: string | undefined;
  // 受けたら起動の検査の問い合わせも打ち切る——返らない問い合わせ（届かないネットワーク）を待たずに止まる（#174）。
  const abort = new AbortController();
  const unsubscribe = deps.signals((signal) => {
    stopped = signal;
    abort.abort();
  });
  try {
    return await deployOnce(io, deps, () => stopped, abort.signal);
  } finally {
    unsubscribe();
  }
}

async function deployOnce(io: CliIo, deps: CloudDeployDeps, stoppedBy: () => string | undefined, stopSignal: AbortSignal): Promise<number> {
  const secretsOf = (envText: string): string[] => {
    const env = parseEnv(envText);
    return [...DEPLOY_SECRET_NAMES, ...DEPLOY_ROUTINE_NAMES].map((n) => env.values.get(n) ?? "").filter((v) => v !== "");
  };
  let secretValues: string[] = [];
  const err = (text: string) => io.stderr(redact(text, secretValues));
  // wrangler deploy を呼ぶ前に止める知らせを受けていたら、呼ばずに止まる（何も載せていないので「分からない」とは知らせない）。
  const halted = (): boolean => {
    const signal = stoppedBy();
    if (signal === undefined) return false;
    err(`止める知らせ（${signal}）を受けたので、wrangler deploy を呼ばずに、受付に何も載せずに止まった。続けるなら、もう一度 spin-slackbot cloud deploy を走らせる。\n`);
    return true;
  };

  // 1. 起動の検査（cli.md「共通」の「設定の検査の項目」の「起動の検査 ○」）。通らなければ何も載せない。
  const result = await runCheck("cloud", deps, { startupOnly: true, signal: stopSignal });
  if (halted()) return EXIT_FAILURE;
  const notes = result.lines.filter((l) => l.status === "注意");
  if (notes.length > 0) err(`${notes.map(formatLine).join("\n")}\n`);
  if (!result.ok) {
    const bad = failedLines(result.lines);
    const noFile = bad.some((l) => l.item === "設定のファイル");
    err(
      `起動の検査に通らない項目があるので、受付に何も載せずに止まった。\n${bad.map(formatLine).join("\n")}\n` +
        (noFile
          ? "spin-slackbot init --cloud を走らせて設定の雛形を作り、欄を書いてから、もう一度 spin-slackbot cloud deploy を走らせる。\n"
          : "直してから spin-slackbot check --cloud で確かめ、もう一度 spin-slackbot cloud deploy を走らせる。\n"),
    );
    return EXIT_FAILURE;
  }

  // 2. 確かめた設定を読み直して、載せる中身を作る。
  const envText = await deps.store.read("cloud/.env");
  const channelsText = await deps.store.read("cloud/channels.yml");
  if (halted()) return EXIT_FAILURE;
  if (envText === undefined || channelsText === undefined) {
    err("設定のファイルが起動の検査の後に消えたので、受付に何も載せずに止まった。spin-slackbot check --cloud で確かめてから、もう一度走らせる。\n");
    return EXIT_FAILURE;
  }
  secretValues = secretsOf(envText);
  const env = parseEnv(envText);
  const secrets: Record<string, string> = {};
  for (const name of DEPLOY_SECRET_NAMES) secrets[name] = env.values.get(name) ?? "";
  const settings = settingsFromChannels(channelsText);
  if (settings?.channels.some((c) => c.routine_approvers !== undefined)) for (const name of DEPLOY_ROUTINE_NAMES) secrets[name] = env.values.get(name) ?? "";
  if (settings === undefined || Object.values(secrets).some((v) => v === "")) {
    err("設定のファイルが起動の検査の後に変わったので、受付に何も載せずに止まった。spin-slackbot check --cloud で確かめてから、もう一度走らせる。\n");
    return EXIT_FAILURE;
  }

  // 3. 配った受付のソース（wrangler の設定の元と入口）。
  let base: Record<string, unknown> | undefined;
  try {
    const baseText = await deps.fs.readFile(join(deps.workerDir, WRANGLER_BASE));
    const parsed: unknown = baseText === undefined ? undefined : JSON.parse(baseText);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) base = parsed as Record<string, unknown>;
  } catch {
    base = undefined;
  }
  const entry = base !== undefined && typeof base.main === "string" ? base.main : WORKER_ENTRY;
  const hasEntry = base !== undefined && (await deps.fs.exists(join(deps.workerDir, entry.replace(/^\.\//, ""))));
  if (halted()) return EXIT_FAILURE;
  if (base === undefined || !hasEntry) {
    err(
      `入れた spin-slackbot に受付のソースが無いので、何も載せずに止まった（${deps.workerDir} の ${WRANGLER_BASE} と ${entry}）。` +
        "受付を含む版の spin-slackbot を入れ直してから、もう一度走らせる。\n",
    );
    return EXIT_FAILURE;
  }

  // 4. wrangler があり、十分に新しく、Cloudflare にログインしているか。
  const version = await runTool(deps.proc, ["--version"]);
  if (halted()) return EXIT_FAILURE;
  if ("notFound" in version || version.code !== 0) {
    err("wrangler（Cloudflare の CLI）を走らせられないので、何も載せずに止まった。npm install -g wrangler で入れ、wrangler login でログインしてから、もう一度走らせる。\n");
    return EXIT_FAILURE;
  }
  const v = parseWranglerVersion(`${version.stdout}\n${version.stderr}`);
  if (v === undefined || !supportedWranglerVersion(v)) {
    err(
      `wrangler の版が古い（${v === undefined ? "版が読めない" : v.join(".")}。${MIN_WRANGLER.join(".")} 以上が要る）ので、何も載せずに止まった。` +
        "npm install -g wrangler@latest で入れ直してから、もう一度走らせる。\n",
    );
    return EXIT_FAILURE;
  }
  const who = await runTool(deps.proc, ["whoami", "--json"]);
  if (halted()) return EXIT_FAILURE;
  let loggedIn = false;
  if (!("notFound" in who) && who.code === 0) {
    try {
      loggedIn = (JSON.parse(who.stdout) as { loggedIn?: unknown }).loggedIn === true;
    } catch {
      loggedIn = false;
    }
  }
  if (!loggedIn) {
    err("wrangler が Cloudflare にログインしていない（か、Cloudflare に届かない）ので、何も載せずに止まった。wrangler login でログインしてから、もう一度走らせる。\n");
    return EXIT_FAILURE;
  }

  // 5. 一時のフォルダに設定と秘密を書き、1 回の wrangler deploy で一緒に載せる。成否に依らず一時のフォルダを消す。
  let dir: string;
  try {
    dir = await deps.fs.makeTempDir(deps.tmpRoot);
  } catch (error) {
    // 作っているあいだに止める知らせを受けていたら、呼ぶ前に止まったと知らせる（Q-D-104）。
    if (halted()) return EXIT_FAILURE;
    err(`一時のフォルダを作れないので、何も載せずに止まった（${errorText(error)}）。\n`);
    return EXIT_FAILURE;
  }
  let deploy: RunResult | { notFound: string } | undefined;
  let prepareError: string | undefined;
  let leftover: string | undefined;
  let wrote = false;
  try {
    const configPath = join(dir, "wrangler.json");
    const secretsPath = join(dir, "secrets.json");
    if (stoppedBy() === undefined) {
      wrote = true;
      await deps.fs.writeFile(configPath, `${JSON.stringify(deployConfig(base, deps.workerDir, settings), null, 2)}\n`, 0o600);
      await deps.fs.writeFile(secretsPath, `${JSON.stringify(secrets)}\n`, 0o600);
    }
    // 呼ぶ直前にもう一度見る——書いているあいだに受けたら呼ばない（Q-D-104）。
    if (stoppedBy() === undefined) deploy = await runTool(deps.proc, ["deploy", "--config", configPath, "--secrets-file", secretsPath], dir);
  } catch (error) {
    prepareError = errorText(error);
  } finally {
    try {
      await deps.fs.removeDir(dir);
    } catch (error) {
      leftover = `一時のフォルダ（秘密を含む）を消せなかった。手で消す: ${dir}（${errorText(error)}）\n`;
    }
  }
  const stopped = stoppedBy();
  if (stopped !== undefined && wrote) err(`止める知らせ（${stopped}）を受けたので、一時のフォルダ（秘密を含む）を消してから止まった。\n`);
  if (leftover !== undefined) err(leftover);
  if (deploy === undefined) {
    if (halted()) return EXIT_FAILURE;
    err(`載せる設定を一時のフォルダに書けないので、何も載せずに止まった（${prepareError ?? "分からない"}）。\n`);
    return EXIT_FAILURE;
  }
  // 版を切り替えた後（Cron の更新など）で落ちたときと、止める知らせを受けたときは、新しい版が動いているかもしれないので言い切らない（#114・Q-D-103・Q-D-104）。
  // 案内する wrangler deployments list は、cwd の wrangler の設定か --name から名前を取る（設定は消した一時のフォルダにあり、利用者の cwd には無い）ので、名前を付ける。
  const workerName = typeof base.name === "string" && base.name !== "" ? base.name : "spin-slackbot";
  const unsure =
    `受付が前の版（前のコード・前の秘密・前のチャンネルの設定）のままかは分からない——新しい版が動いているかもしれない。` +
    `wrangler deployments list --name ${workerName}（か Cloudflare の画面の Workers の ${workerName}）で、いま動いている版を確かめる。\n`;
  if ("notFound" in deploy || deploy.code !== 0) {
    const output = "notFound" in deploy ? deploy.notFound : `${deploy.stdout}\n${deploy.stderr}`;
    const last = output.trim().split("\n").slice(-15).join("\n");
    // 止める知らせを受けたときは、wrangler の出力の終わりを見せるときも受付の URL を出さない（Q-D-104）。
    const tail = stopped !== undefined ? last.replace(WORKER_URL_ALL, "（受付の URL は伏せた——止める知らせを受けたので）") : last;
    const state =
      stopped !== undefined || (!("notFound" in deploy) && mayHaveSwitched(output))
        ? unsure
        : `受付は前のコード・前の秘密・前のチャンネルの設定のまま動いている（はじめての deploy なら、受付はまだ無い）。\n`;
    err(`wrangler deploy に失敗した。${state}wrangler の出力の終わり:\n${tail}\n直してから、もう一度 spin-slackbot cloud deploy を走らせる。\n`);
    return EXIT_FAILURE;
  }
  // wrangler deploy を呼んだ後に止める知らせを受けたら、wrangler が 0 で終わっても成功として終えない（受付の URL を出さない。Q-D-104）。
  if (stopped !== undefined) {
    err(`wrangler deploy は 0 で終わったが、止める知らせ（${stopped}）を受けたので、成功として扱わない。${unsure}続けるなら、もう一度 spin-slackbot cloud deploy を走らせる。\n`);
    return EXIT_FAILURE;
  }

  // 6. 登録する URL を知らせる（Slack と GitHub への登録は利用者が README の手順で行う）。
  const url = findWorkerUrl(`${deploy.stdout}\n${deploy.stderr}`);
  const lines = ["受付を deploy した（コード・秘密・チャンネルの設定を 1 回で載せた）。"];
  if (url !== undefined) {
    lines.push(`Slack のアプリの送信先（Event Subscriptions の Request URL）: ${url}`);
    lines.push(`GitHub の webhook（作業のリポジトリの Payload URL）: ${url}`);
  } else {
    lines.push("wrangler の出力に受付の URL（workers.dev）が見つからなかった。Cloudflare の画面の Workers の spin-slackbot で URL を見て、Slack のアプリの送信先と GitHub の webhook に登録する。");
  }
  io.stdout(redact(`${lines.join("\n")}\n`, secretValues));
  // 秘密を含む一時のフォルダを消せなかったなら、deploy が通っても成功として返さない（呼ぶ側が 0 だけを見て見落とさないように）。
  return leftover === undefined ? 0 : EXIT_FAILURE;
}

/** 本物の一時のフォルダの口（node:fs）。一時のフォルダは mkdtemp が持ち主だけ読めるもの（0700）で作る。 */
export async function createNodeDeployFs(): Promise<DeployFs> {
  const fs = await import("node:fs/promises");
  return {
    makeTempDir: (tmpRoot) => fs.mkdtemp(join(tmpRoot, "spin-slackbot-deploy-")),
    async writeFile(path, text, mode) {
      await fs.writeFile(path, text, { mode, flag: "wx" });
    },
    async readFile(path) {
      try {
        return await fs.readFile(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
    async exists(path) {
      try {
        await fs.access(path);
        return true;
      } catch {
        return false;
      }
    },
    removeDir: (path) => fs.rm(path, { recursive: true, force: true }),
  };
}

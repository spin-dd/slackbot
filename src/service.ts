// C3 slackbot service install・uninstall（docs/v1/spec/cli.md の「C3 slackbot service install・uninstall」と「共通」）。
// 常駐の仕組みは macOS の launchd（ログインの単位の LaunchAgent）。常駐の設定は ~/Library/LaunchAgents/<LABEL>.plist の 1 つだけ。
// launchd の KeepAlive は終了コードで「起動し直すか」を分けられない（0 か 0 以外か）ので、常駐は見張り役（slackbot service run）を動かし、
// 見張り役が bot（slackbot service bot = 異常終了を別の値にした slackbot start）を子として起こし、子の終了コードで起動し直すかを決める:
//   0 → 0 で終わる / 1（設定の誤り・同じ PC で既に動いている・トークンを拒まれた）→ 起動し直さずに 1 / ほか（つながらない値・異常終了）→ 待って起動し直す。
// 止めるシグナル（uninstall の launchctl bootout が送る SIGTERM）は子に渡し、子が止める処理（依頼の打ち切り・claude -p を止める）を終えるのを待つ。
// 外の世界（launchctl・ファイル・プロセス表・時計・子のプロセス）は ServiceDeps・SupervisorDeps の口で受け、本物は CLI の入口が作る。
import { join } from "node:path";
import { formatLine, runCheck, type CheckDeps, type HttpClient } from "./check.js";
import { EXIT_FAILURE, type CliIo } from "./cli.js";
import type { ConfigStore } from "./config.js";
import type { Clock, ProcessRunner } from "./deps.js";
import { lockPath, ownerAlive, type LockOwner, type ProcessTable } from "./lock.js";
import type { StopSignals } from "./start.js";

/** launchd の job のラベル（1 つのホームに 1 つ）。 */
export const SERVICE_LABEL = "com.github.spin-dd.slackbot";

/** 常駐の bot が捕まえていない例外・拒否で終わったときの終了コード（設定の誤りの 1 と分ける。値は実装で決める）。 */
export const EXIT_CRASH = 70;

/** 見張り役が bot を起動し直すまでの待ち（ミリ秒）。内部の値。 */
export const RESTART_DELAY_MS = 10_000;

/** uninstall が、bootout の後に見張り役が終わるのを待つ上限と、見る間隔（ミリ秒）。内部の値。 */
export const STOP_WAIT_MS = 60_000;
export const STOP_POLL_MS = 200;

/** launchd が SIGTERM の後に SIGKILL を送るまでの待ち（秒。plist の ExitTimeOut）。bot の止める処理の時間を見込む。内部の値。 */
export const EXIT_TIMEOUT_SECONDS = 60;

/** 常駐の設定のファイル（LaunchAgent の plist）。 */
export function plistPath(home: string): string {
  return join(home, "Library", "LaunchAgents", `${SERVICE_LABEL}.plist`);
}

/** 常駐の bot のログのファイル（仕様の穴 Q-D-080 で推奨の A に決めた: macOS のログの置き場所）。 */
export function logPath(home: string): string {
  return join(home, "Library", "Logs", "slackbot.log");
}

/** 常駐の設定のファイルを読み書きする口。本物は service-real.ts。 */
export interface ServiceFs {
  /** 読む。無ければ undefined。ほかの失敗は投げる。 */
  read(path: string): Promise<string | undefined>;
  /** 一時のファイルに書いてから置き換える（作りかけを残さない。失敗したら前のファイルはそのまま）。親のフォルダが無ければ作る。 */
  write(path: string, text: string): Promise<void>;
  /** 消す。無ければ何もしない。ほかの失敗は投げる。 */
  remove(path: string): Promise<void>;
}

/** install・uninstall が外から受け取るもの。本物は CLI の入口が作り、テストは偽物を渡す。 */
export interface ServiceDeps {
  /** OS（process.platform）。macOS は "darwin"。 */
  platform: string;
  home: string;
  /** ログインしている利用者の uid（launchd の gui/<uid> の領域）。 */
  uid: number;
  /** 設定のフォルダ（~/.config/slackbot/）を読む口。 */
  store: ConfigStore;
  /** launchctl と、設定の確かめの git を走らせる口。 */
  proc: ProcessRunner;
  realpath(path: string): Promise<string>;
  fs: ServiceFs;
  /** プロセス表（同じ設定の bot が動いているか・見張り役が終わったか）。 */
  table: ProcessTable;
  clock: Clock;
  /** いま動いている node の場所（process.execPath。版つきの場所のことがある）。常駐の設定に書く場所は stableNodePath で選ぶ。 */
  nodePath: string;
  /** 入れた slackbot の場所（process.argv[1] の realpath）。 */
  scriptPath: string;
  /** install を打った環境の PATH（常駐の bot が gh・claude・git を見つけるため）。 */
  pathEnv: string | undefined;
}

function errorText(error: unknown): string {
  const e = error as NodeJS.ErrnoException;
  const text = (error instanceof Error ? error.message : String(error)).trim().replace(/\s*\r?\n\s*/g, " / ");
  return e?.code !== undefined && !text.includes(e.code) ? `${e.code}: ${text}` : text;
}

function xml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** 常駐の設定の中身（launchd.plist）。 */
export function plistText(options: { nodePath: string; scriptPath: string; pathEnv: string | undefined; logPath: string }): string {
  const s = (v: string) => `<string>${xml(v)}</string>`;
  const env = options.pathEnv !== undefined && options.pathEnv !== "" ? `\t<key>EnvironmentVariables</key>\n\t<dict>\n\t\t<key>PATH</key>\n\t\t${s(options.pathEnv)}\n\t</dict>\n` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n` +
    `<plist version="1.0">\n<dict>\n` +
    `\t<key>Label</key>\n\t${s(SERVICE_LABEL)}\n` +
    `\t<key>ProgramArguments</key>\n\t<array>\n` +
    [options.nodePath, options.scriptPath, "service", "run"].map((a) => `\t\t${s(a)}\n`).join("") +
    `\t</array>\n` +
    `\t<key>RunAtLoad</key>\n\t<true/>\n` +
    `\t<key>KeepAlive</key>\n\t<false/>\n` +
    `\t<key>ExitTimeOut</key>\n\t<integer>${EXIT_TIMEOUT_SECONDS}</integer>\n` +
    env +
    `\t<key>StandardOutPath</key>\n\t${s(options.logPath)}\n` +
    `\t<key>StandardErrorPath</key>\n\t${s(options.logPath)}\n` +
    `</dict>\n</plist>\n`
  );
}

/**
 * 常駐の設定に書く node の場所（#87）。process.execPath は実体の場所で、Homebrew では版つき（<prefix>/Cellar/node/<版>/bin/node）になり、
 * 版の更新でその場所が消えると launchd が見張り役を起こせない。だから install を打った PATH の上の `node` のうち、いま動いている node と
 * 同じ実体を指す最初のものを、リンクを解かない形のまま使う（<prefix>/bin/node は版の更新の後も在り、新しい版を指す）。
 * PATH の相対のフォルダは launchd の cwd で意味が変わるので見ない。同じ実体が PATH に無ければ（別の node を選ばない）、nodePath をそのまま返す。
 */
export async function stableNodePath(nodePath: string, pathEnv: string | undefined, realpath: (path: string) => Promise<string>): Promise<string> {
  if (pathEnv === undefined || pathEnv === "") return nodePath;
  let real: string;
  try {
    real = await realpath(nodePath);
  } catch {
    return nodePath;
  }
  for (const dir of pathEnv.split(":")) {
    if (!dir.startsWith("/")) continue;
    const candidate = join(dir, "node");
    try {
      if ((await realpath(candidate)) === real) return candidate;
    } catch {
      // 無い・壊れたリンク: 次の項を見る。
    }
  }
  return nodePath;
}

/** npx で取得した slackbot か（npm の npx の置き場所 ~/.npm/_npx/<hash>/ の下にある）。 */
export function fromNpx(scriptPath: string): boolean {
  return /[\\/]_npx[\\/]/.test(scriptPath);
}

/** 入れる前の確かめで使う HTTP の口: 呼ばれたら投げる（Slack・GitHub に届かせない。Q-S-057）。 */
const offlineHttp: HttpClient = {
  request: () => Promise.reject(new Error("install の確かめでは Slack に問い合わせない")),
};

/** 同じ設定の bot が動いているか（錠を読むだけで、取らない）。 */
async function botRunning(deps: ServiceDeps): Promise<boolean> {
  let text: string | undefined;
  try {
    text = await deps.fs.read(lockPath(deps.store.dir));
  } catch {
    // 錠を読めない: 動いている側に倒す（動いている bot に触れないほうがよい）。
    return true;
  }
  if (text === undefined) return false;
  let owner: LockOwner | undefined;
  try {
    const v = JSON.parse(text) as Partial<LockOwner>;
    if (typeof v.pid === "number" && Number.isInteger(v.pid) && typeof v.startedAt === "string" && !Number.isNaN(new Date(v.startedAt).getTime())) {
      owner = { pid: v.pid, startedAt: v.startedAt };
    }
  } catch {
    owner = undefined;
  }
  // 形の違う錠は持ち主がいない（lock.ts と同じ読み方）。
  if (owner === undefined) return false;
  return ownerAlive(owner, deps.table);
}

function launchctl(deps: ServiceDeps, args: readonly string[]) {
  return deps.proc.run("launchctl", args);
}

const domain = (deps: ServiceDeps) => `gui/${deps.uid}`;
const target = (deps: ServiceDeps) => `${domain(deps)}/${SERVICE_LABEL}`;

/** launchd に読み込まれているか。読み込まれていれば、見張り役の pid（動いていれば）を返す。 */
async function loadedJob(deps: ServiceDeps): Promise<{ loaded: false } | { loaded: true; pid: number | undefined }> {
  const r = await launchctl(deps, ["print", target(deps)]);
  if (r.code !== 0) return { loaded: false };
  const m = /^\s*pid = (\d+)\s*$/m.exec(r.stdout);
  return { loaded: true, pid: m === null ? undefined : Number(m[1]) };
}

/** launchd から外した見張り役（pid）が終わるのを待つ（bootout が job の終わりを待たずに返っても、止める処理を終えてから先へ進む）。終わったら真。 */
async function waitGone(deps: ServiceDeps, pid: number | undefined): Promise<boolean> {
  if (pid === undefined) return true;
  for (let waited = 0; deps.table.alive(pid); waited += STOP_POLL_MS) {
    if (waited >= STOP_WAIT_MS) return false;
    await deps.clock.sleep(STOP_POLL_MS);
  }
  return true;
}

const failText = (r: { code: number; stdout: string; stderr: string }) => (r.stderr.trim() || r.stdout.trim() || `終了コード ${r.code}`).replace(/\s*\r?\n\s*/g, " / ");

/** slackbot service install。 */
export async function runInstall(io: CliIo, deps: ServiceDeps): Promise<number> {
  const err = (text: string) => io.stderr(text);
  // 確かめる順は macOS か → npx で取得したか → 設定の値の誤りで、先に当たったものだけを知らせる（cli.md C3 入出力・C3-25・C3-26）。
  // 1. macOS か（Q-S-007）。入れ直しても常駐を作れないので、npx の案内（入れ直し）より先に知らせる。
  if (deps.platform !== "darwin") {
    err(`spin-slackbot service は macOS だけに対応している（この PC は ${deps.platform}）。何も作らずに止まった。手で spin-slackbot start を動かす。\n`);
    return EXIT_FAILURE;
  }
  // 2. npx で取得したか（Q-S-015）。
  if (fromNpx(deps.scriptPath)) {
    err(
      "npx で取得した slackbot からは常駐の設定を作らない（npx の置き場所は消えることがある）。何も作らずに止まった。\n" +
        "npm install -g github:spin-dd/slackbot#<タグ> で入れてから、spin-slackbot service install を走らせる。\n",
    );
    return EXIT_FAILURE;
  }
  // 3. 設定の値の誤り（Q-S-057）: 起動の検査の項目のうち Slack への接続を除いたもの。Slack・GitHub には届かせない。
  const checkDeps: CheckDeps = { store: deps.store, proc: deps.proc, http: offlineHttp, realpath: deps.realpath };
  let lines;
  try {
    lines = (await runCheck("pc", checkDeps, { startupOnly: true })).lines.filter((l) => l.item !== "Slack への接続");
  } catch (error) {
    err(`設定を確かめている途中で止まった。常駐の設定は作っていない: ${errorText(error)}\n`);
    return EXIT_FAILURE;
  }
  const notes = lines.filter((l) => l.status === "注意");
  if (notes.length > 0) err(`${notes.map(formatLine).join("\n")}\n`);
  const bad = lines.filter((l) => l.status !== "通った" && l.status !== "注意");
  if (bad.length > 0) {
    const noFile = bad.some((l) => l.item === "設定のファイル");
    err(
      `設定に誤りがあるので、常駐の設定を作らずに止まった（既に入っている常駐の設定と動いている bot には触れていない）。\n${bad.map(formatLine).join("\n")}\n` +
        (noFile
          ? "spin-slackbot init を走らせて設定の雛形を作り、欄を書いてから、もう一度 spin-slackbot service install を走らせる。\n"
          : "直してから spin-slackbot check で確かめ、もう一度 spin-slackbot service install を走らせる。\n"),
    );
    return EXIT_FAILURE;
  }

  // 4. 常駐の設定を作る（作り直す）。書けなければ前のファイルがそのまま残る。
  const path = plistPath(deps.home);
  const log = logPath(deps.home);
  let before: string | undefined;
  try {
    before = await deps.fs.read(path);
  } catch (error) {
    err(`常駐の設定を読めないので、作り直さずに止まった: ${path}（${errorText(error)}）\n`);
    return EXIT_FAILURE;
  }
  const running = await botRunning(deps);
  const nodePath = await stableNodePath(deps.nodePath, deps.pathEnv, deps.realpath);
  const text = plistText({ nodePath, scriptPath: deps.scriptPath, pathEnv: deps.pathEnv, logPath: log });
  try {
    await deps.fs.write(path, text);
  } catch (error) {
    err(
      `常駐の設定を${before === undefined ? "作れない" : "作り直せない"}ので止まった: ${path}（${errorText(error)}）。` +
        `${before === undefined ? "" : "前の常駐の設定は残した。"}動いている bot には触れていない。\n`,
    );
    return EXIT_FAILURE;
  }

  // 5. 同じ設定の bot が動いていれば、止めず起動し直さない（Q-S-061）。作り直した設定は次のログインから効く。
  if (running) {
    io.stdout(
      `常駐の設定を${before === undefined ? "作った" : "作り直した"}: ${path}\n` +
        "同じ設定の bot が動いているので、止めずに残した。この設定は次のログインから効く。\n" +
        `常駐の bot のログ: ${log}\n`,
    );
    return 0;
  }

  // 6. 動いていなければ、作り直した設定でその場で起動する（Q-S-064）。読み込まれていれば外してから読み込ませる。
  const restore = async (): Promise<string> => {
    try {
      if (before === undefined) await deps.fs.remove(path);
      else await deps.fs.write(path, before);
      return before === undefined ? "作りかけの設定は消した。" : "前の常駐の設定に戻した。";
    } catch (error) {
      return `設定を戻せなかった（${errorText(error)}）。`;
    }
  };
  const job = await loadedJob(deps);
  if (job.loaded) {
    const out = await launchctl(deps, ["bootout", target(deps)]);
    if (out.code !== 0) {
      const restored = await restore();
      err(`launchd から前の常駐を外せないので止まった（${failText(out)}）。${restored}\n`);
      return EXIT_FAILURE;
    }
    // 起動し直しを待っている見張り役（bot は動いていない）が残っていれば、終わるのを待ってから読み込ませる。
    if (!(await waitGone(deps, job.pid))) {
      const restored = await restore();
      err(`launchd から外した前の常駐（pid ${job.pid}）が終わらないので止まった。${restored}もう一度 spin-slackbot service install を走らせる。\n`);
      return EXIT_FAILURE;
    }
  }
  const boot = await launchctl(deps, ["bootstrap", domain(deps), path]);
  if (boot.code !== 0) {
    const restored = await restore();
    err(`launchd に常駐の設定を読み込ませられないので止まった（${failText(boot)}）。${restored}\n`);
    return EXIT_FAILURE;
  }
  io.stdout(
    `常駐の設定を${before === undefined ? "作った" : "作り直した"}: ${path}\n` +
      "bot を起動した（ログインのたびに起動し、つながらずに止まったときと異常終了したときは起動し直す）。\n" +
      `起動した bot が止まった理由は、ログと spin-slackbot check で分かる。常駐の bot のログ: ${log}\n`,
  );
  return 0;
}

/** slackbot service uninstall。 */
export async function runUninstall(io: CliIo, deps: ServiceDeps): Promise<number> {
  const err = (text: string) => io.stderr(text);
  // macOS 以外（仕様の穴 Q-D-081 で推奨の A に決めた: install と同じく対応していないと知らせて 0 以外）。
  if (deps.platform !== "darwin") {
    err(`spin-slackbot service は macOS だけに対応している（この PC は ${deps.platform}）。何もせずに止まった。\n`);
    return EXIT_FAILURE;
  }
  const path = plistPath(deps.home);
  let exists: boolean;
  try {
    exists = (await deps.fs.read(path)) !== undefined;
  } catch {
    // 読めない（権限が無い、など）: ファイルはある。消すところで知らせる。
    exists = true;
  }
  const job = await loadedJob(deps);
  if (!exists && !job.loaded) {
    io.stdout(`常駐の設定は無い（${path}）。何もしなかった。\n`);
    return 0;
  }
  // 1. 常駐を止める（launchd が見張り役に SIGTERM を送り、見張り役は bot に渡して止まるのを待つ）。
  if (job.loaded) {
    const out = await launchctl(deps, ["bootout", target(deps)]);
    if (out.code !== 0) {
      err(`常駐を止められなかった（launchd から外せない: ${failText(out)}）。常駐の設定は残した: ${path}\nもう一度 spin-slackbot service uninstall を走らせる。\n`);
      return EXIT_FAILURE;
    }
    if (!(await waitGone(deps, job.pid))) {
      err(
        `常駐を止められなかった（launchd から外したが、常駐の bot（pid ${job.pid}）がまだ動いている）。常駐の設定は残した: ${path}\n` +
          "止まるのを待ってから、もう一度 spin-slackbot service uninstall を走らせる。\n",
      );
      return EXIT_FAILURE;
    }
  }
  // 2. 常駐の設定だけを消す（.env と channels.yml は消さない）。
  try {
    await deps.fs.remove(path);
  } catch (error) {
    err(
      `常駐の設定を消せなかった: ${path}（${errorText(error)}）。${job.loaded ? "常駐は止めた。" : ""}` +
        "消せるようにしてから、もう一度 spin-slackbot service uninstall を走らせる。設定のフォルダ（.env・channels.yml）は消していない。\n",
    );
    return EXIT_FAILURE;
  }
  io.stdout(
    `${job.loaded ? "常駐を止め、" : ""}常駐の設定を消した: ${path}\n` + `設定のフォルダ（${deps.store.dir} の .env・channels.yml）は残した。\n`,
  );
  return 0;
}

/** 見張り役が起こした bot の子。 */
export interface BotChild {
  pid: number;
  /** 子が終わったときの終了コード（シグナルで終わったら 0 以外）。 */
  exited: Promise<number>;
}

/** 見張り役（slackbot service run）が外から受け取るもの。 */
export interface SupervisorDeps {
  /** bot（slackbot service bot）を子として起こす。 */
  spawnBot(): BotChild;
  /** 子に SIGTERM を送る（止める処理を通させる）。 */
  terminate(pid: number): void;
  signals: StopSignals;
  clock: Clock;
  log(line: string): void;
}

/** slackbot service run（launchd が起こす見張り役）。返す値は終了コード。 */
export async function runSupervisor(deps: SupervisorDeps): Promise<number> {
  let stopping = false;
  let child: BotChild | undefined;
  let wake: (() => void) | undefined;
  const unsubscribe = deps.signals((signal) => {
    // 2 回目からは何もしない: 子への SIGTERM は 1 回だけ（bot は 2 回目のシグナルで止める処理を待たずに終わる）。
    if (stopping) {
      deps.log(`spin-slackbot service: もう一度 ${signal} を受けたが、bot は止める途中なので、もう送らない`);
      return;
    }
    deps.log(`spin-slackbot service: ${signal} を受けたので、bot を止めて終わる`);
    stopping = true;
    if (child !== undefined) deps.terminate(child.pid);
    wake?.();
  });
  try {
    for (;;) {
      if (stopping) return 0;
      child = deps.spawnBot();
      const code = await child.exited;
      child = undefined;
      if (stopping) return 0;
      if (code === 0) return 0;
      if (code === EXIT_FAILURE) {
        deps.log("spin-slackbot service: bot が設定の誤りか、同じ PC で既に動いていることで止まったので、起動し直さない（理由は上のログと spin-slackbot check で分かる）");
        return EXIT_FAILURE;
      }
      deps.log(`spin-slackbot service: bot が終了コード ${code} で止まったので、${RESTART_DELAY_MS / 1000} 秒後に起動し直す`);
      await Promise.race([deps.clock.sleep(RESTART_DELAY_MS), new Promise<void>((resolve) => (wake = resolve))]);
      wake = undefined;
    }
  } finally {
    unsubscribe();
  }
}

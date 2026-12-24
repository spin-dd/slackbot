// 本物の口。テストでは作れない（SLACKBOT_NO_REAL=1 のとき作ると投げる）。
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { win32 } from "node:path";
import { createClaude, createGitHub, } from "./deps.js";
import { runWindowsCommand, windowsStartedAt } from "./windows-process.js";
import { WINDOWS_JOB_REQUEST, WINDOWS_POWERSHELL, windowsJobArgs, windowsJobRequest, writeWindowsJobInput } from "./windows-job.js";
/** この環境変数が "1" のとき、本物の口を作らない。npm test が付ける。 */
export const NO_REAL_ENV = "SLACKBOT_NO_REAL";
export class RealDepsForbiddenError extends Error {
    constructor(what) {
        super(`${NO_REAL_ENV}=1 のときは本物の${what}を作らない（テストは偽物を渡す）`);
        this.name = "RealDepsForbiddenError";
    }
}
function assertRealAllowed(env, what) {
    if (env[NO_REAL_ENV] === "1")
        throw new RealDepsForbiddenError(what);
}
export function createRealClock(env = process.env) {
    assertRealAllowed(env, "時計");
    return {
        now: () => new Date(),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        // setTimeout と同じ単調時計（libuv の hrtime）で数える。
        monotonic: () => performance.now(),
    };
}
export function createRealProcessRunner(env = process.env, platform = process.platform) {
    assertRealAllowed(env, "プロセスの呼び出し");
    return {
        run(command, args, options = {}) {
            return new Promise((resolve, reject) => {
                const windowsJob = platform === "win32" && options.processGroup === true;
                const environment = childEnv(options.unsetEnv);
                const resolved = platform === "win32" ? resolveWindowsCommand(command, args, process.execPath, existsSync, env) : { command, args };
                if (resolved === undefined) {
                    reject(Object.assign(new Error(`${command} を起動できない（Windows では ${command}.cmd を shell なしで起こせず、中の実行するファイルも見つからない）`), { code: "ENOENT" }));
                    return;
                }
                const child = spawn(windowsJob ? WINDOWS_POWERSHELL : resolved.command, windowsJob ? windowsJobArgs : [...resolved.args], {
                    cwd: options.cwd,
                    env: windowsJob
                        ? { ...(environment ?? process.env), [WINDOWS_JOB_REQUEST]: windowsJobRequest(resolved.command, resolved.args) }
                        : environment,
                    shell: false,
                    stdio: ["pipe", "pipe", "pipe"],
                    detached: options.processGroup === true && !windowsJob,
                    windowsHide: platform === "win32",
                });
                const requestStop = () => child.stdin.end();
                if (child.pid !== undefined)
                    options.onSpawn?.(child.pid, windowsJob ? requestStop : undefined);
                let stdout = "";
                let stderr = "";
                child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
                child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
                child.on("error", reject);
                child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
                // 子が標準入力を読まずに終わると、書き込みが EPIPE になる。受け手が無いと node ごと落ちるので受ける。
                // EPIPE は子の側の都合なので、結果（終了コードと標準エラー）は close で返す。ほかの失敗は reject する。
                child.stdin.on("error", (error) => {
                    if (error.code !== "EPIPE" && !(platform === "win32" && error.code === "EOF"))
                        reject(error);
                });
                if (windowsJob) {
                    const signal = options.signal;
                    child.once("close", () => signal?.removeEventListener("abort", requestStop));
                    if (signal?.aborted)
                        requestStop();
                    else if (!child.stdin.writableEnded) {
                        writeWindowsJobInput(child.stdin, options.input ?? "");
                        signal?.addEventListener("abort", requestStop, { once: true });
                    }
                }
                else {
                    child.stdin.end(options.input ?? "");
                    if (options.signal !== undefined) {
                        stopOnAbort(child, options.signal, (code) => resolve({ code: code ?? 1, stdout, stderr }), options.processGroup === true);
                    }
                }
            });
        },
    };
}
/** npm・pnpm・yarn が作る .cmd の、実行するファイルを起こす部分（`"%dp0%\\…\\wrangler.js" %*`）。 */
const CMD_SHIM_TARGET = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|[cm]?js))"\s+%\*/i;
/**
 * Windows で起こすコマンドを決める。npm で入れたコマンドは .cmd（バッチ）で、shell なしでは起こせない。
 * npm は、node で npm-cli.js を動かす形に直す: 環境変数 npm_execpath（npm の下で動いているとき）か、node.exe の隣の node_modules\npm\bin\npm-cli.js。
 * ほかは PATH の順に探し、.exe が先にあればその絶対パスを返し、.cmd が先にあれば中の実行するファイルを直に動かす形に直す（cmd.exe を通さないので、引数の記号・改行が変わらない）。
 * 起こせる形に直せなければ undefined。
 */
export function resolveWindowsCommand(command, args, nodePath, exists, env = process.env) {
    if (command === "npm") {
        const candidates = [env.npm_execpath, win32.join(win32.dirname(nodePath), "node_modules", "npm", "bin", "npm-cli.js")];
        const cli = candidates.find((path) => path !== undefined && path.toLowerCase().endsWith(".js") && exists(path));
        return cli === undefined ? undefined : { command: nodePath, args: [cli, ...args] };
    }
    if (win32.basename(command) !== command || win32.extname(command) !== "")
        return { command, args };
    const path = Object.entries(env).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
    let unusable = false;
    for (const entry of path.split(";")) {
        const cleaned = entry.replaceAll('"', "").trim();
        if (cleaned === "")
            continue;
        const dir = win32.resolve(cleaned);
        const exe = win32.join(dir, `${command}.exe`);
        if (exists(exe))
            return { command: exe, args };
        const shim = win32.join(dir, `${command}.cmd`);
        if (!exists(shim))
            continue;
        const relative = CMD_SHIM_TARGET.exec(readFileSync(shim, "utf8"))?.[1];
        const target = relative === undefined ? undefined : win32.join(dir, relative);
        if (target !== undefined && exists(target)) {
            return target.toLowerCase().endsWith(".exe") ? { command: target, args } : { command: nodePath, args: [target, ...args] };
        }
        unusable = true;
    }
    return unusable ? undefined : { command, args };
}
/** 子に渡す環境。外す変数が無ければ undefined（親の環境をそのまま渡す）。 */
function childEnv(unset) {
    if (unset === undefined || unset.length === 0)
        return undefined;
    const env = { ...process.env };
    for (const name of unset)
        delete env[name];
    return env;
}
export function createRealSlack(env = process.env) {
    assertRealAllowed(env, "Slack の口");
    return {
        async postMessage() {
            throw new Error("Slack への接続はまだ無い（機能の Issue で足す）");
        },
        async permalink() {
            throw new Error("Slack への接続はまだ無い（機能の Issue で足す）");
        },
        async readMessage() {
            throw new Error("Slack への接続はまだ無い（機能の Issue で足す）");
        },
    };
}
/** 本物の口の全部。CLI の入口だけが呼ぶ。 */
export function createRealDeps(env = process.env) {
    const proc = createRealProcessRunner(env);
    return {
        clock: createRealClock(env),
        proc,
        slack: createRealSlack(env),
        github: createGitHub(proc),
        claude: createClaude(proc),
    };
}
// ---- 本物の HTTP の口（C4 slackbot check が Slack・GitHub の API を呼ぶ）。並行の周の変更と重ならないよう末尾に別の塊で置く。----
/** 1 回の問い合わせを待つ上限（ミリ秒）。超えたら届かなかったとして投げる。 */
export const HTTP_TIMEOUT_MS = 15_000;
export function createRealHttp(env = process.env) {
    assertRealAllowed(env, "HTTP の口");
    return {
        async request(req) {
            // 時間の上限と、呼ぶ側の打ち切りの合図（C5 の止める知らせ。#174）の、先に立ったほうで打ち切る。
            const timeout = AbortSignal.timeout(HTTP_TIMEOUT_MS);
            const init = { method: req.method, headers: { ...req.headers }, signal: req.signal === undefined ? timeout : AbortSignal.any([timeout, req.signal]) };
            if (req.body !== undefined)
                init.body = req.body;
            const res = await fetch(req.url, init);
            return { status: res.status, body: await res.text() };
        },
    };
}
// ---- 止める指定（F5 の時間の上限で local の claude -p を止める）。並行の周の変更と重ならないよう末尾に別の塊で置く。----
/** SIGTERM を送ってから SIGKILL を送るまでの待ち（ミリ秒）。 */
export const STOP_KILL_AFTER_MS = 5_000;
/**
 * 止める指定が出たら子を止める: SIGTERM を送り、STOP_KILL_AFTER_MS たっても終わらなければ SIGKILL を送る。
 * 止まったかは呼び出しの Promise で分かる: 止める指定の後は、子が終わった（exit）時点で返す——孫が標準出力を握っていて close が来なくても、
 * 子が止まったことを「止められなかった」と読まない。子が終わったら待ちを外す。
 */
function stopOnAbort(child, signal, onStoppedExit, group = false) {
    let timer;
    const stop = () => {
        if (child.exitCode !== null || child.signalCode !== null) {
            // 止める指定の前に子はもう終わっていた（孫が標準出力を握っていて close が来ていない）。グループなら残った孫を止める。
            if (group && child.pid !== undefined)
                killGroup(child.pid, "SIGKILL");
            onStoppedExit(child.exitCode);
            return;
        }
        if (group && child.pid !== undefined)
            killGroup(child.pid, "SIGTERM");
        else
            child.kill("SIGTERM");
        timer = setTimeout(() => {
            // グループなら、子が終わっていても残った孫に SIGKILL を送る（孫が SIGTERM を無視していても止める）。
            if (group && child.pid !== undefined)
                killGroup(child.pid, "SIGKILL");
            else if (child.exitCode === null && child.signalCode === null)
                child.kill("SIGKILL");
        }, STOP_KILL_AFTER_MS);
        timer.unref();
    };
    child.on("exit", (code) => {
        signal.removeEventListener("abort", stop);
        if (timer !== undefined && !group)
            clearTimeout(timer);
        if (signal.aborted)
            onStoppedExit(code);
        else
            signal.addEventListener("abort", () => {
                // 終わった後に止める指定が出ても、close を待たずに返す。グループなら、子が残した孫（標準出力を握る）も止める（Q-D-070 の A）。
                if (group && child.pid !== undefined)
                    killGroup(child.pid, "SIGKILL");
                onStoppedExit(code);
            }, { once: true });
    });
    if (signal.aborted)
        stop();
    else
        signal.addEventListener("abort", stop, { once: true });
}
// ---- プロセスグループと本物のプロセス表（C2 slackbot start・#36）。並行の周の変更と重ならないよう末尾に別の塊で置く。----
/**
 * プロセスグループ（先頭の pid が pgid）にシグナルを送る。グループが無い（ESRCH）・送る権限が無い（EPERM）ときは何もしない——
 * 止まったかは呼ぶ側が生きているかで見る（投げると、時間の上限の見張りから受け手の無い例外になって bot が落ちる）。
 */
function killGroup(pgid, sig) {
    try {
        process.kill(-pgid, sig);
    }
    catch {
        // 止まったかは呼ぶ側が見る
    }
}
/** シグナル 0 で、そのプロセス（group なら -pid のグループ）が生きているかを見る。権限が無い（EPERM）ときは生きているとする。 */
function signalZero(target) {
    try {
        process.kill(target, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}
/** ps -o etime= の出力（[[dd-]hh:]mm:ss）を秒にする。形が違えば undefined。 */
export function parseEtime(text) {
    const m = /^\s*(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s*$/.exec(text);
    if (!m)
        return undefined;
    const [, d, h, mi, s] = m;
    return Number(d ?? 0) * 86_400 + Number(h ?? 0) * 3_600 + Number(mi) * 60 + Number(s);
}
export function createRealProcessTable(env = process.env, platform = process.platform, windows = runWindowsCommand) {
    assertRealAllowed(env, "プロセス表");
    return {
        alive: (pid) => pid > 0 && signalZero(pid),
        groupAlive: (pgid) => platform !== "win32" && pgid > 0 && signalZero(-pgid),
        startedAt(pid) {
            if (platform === "win32")
                return windowsStartedAt(windows, pid);
            return new Promise((resolve) => {
                if (!(pid > 0)) {
                    resolve(undefined);
                    return;
                }
                execFile("ps", ["-o", "etime=", "-p", String(pid)], { timeout: 5_000 }, (error, stdout) => {
                    const seconds = error ? undefined : parseEtime(String(stdout));
                    resolve(seconds === undefined ? undefined : new Date(Date.now() - seconds * 1000));
                });
            });
        },
        kill(pid, sig, group) {
            if (!(pid > 0))
                return;
            if (platform === "win32" && group)
                return;
            try {
                process.kill(group ? -pid : pid, sig);
            }
            catch {
                // 無い（ESRCH）・権限が無い（EPERM。別の利用者のプロセス）: 止まったかは呼ぶ側が生きているかで見る
            }
        },
    };
}
/** 止めるシグナル（SIGINT・SIGTERM）を受ける本物の口。受けている間は、node の既定の止め方（すぐ終わる）をしない。 */
export function createRealStopSignals(env = process.env) {
    assertRealAllowed(env, "止めるシグナルの口");
    return (handler) => {
        const onInt = () => handler("SIGINT");
        const onTerm = () => handler("SIGTERM");
        // 端末を閉じた（SIGHUP）: claude -p（Q-D-070 の A）と受付の gh（#89）は別のプロセスグループで起こすので端末からは届かない。bot が止める処理を通して止める。
        // 端末はもう無いので、出力の書き込みの誤り（EIO・EPIPE）で落ちないよう受けておく。
        const ignore = () => undefined;
        const onHup = () => {
            process.stdout.on("error", ignore);
            process.stderr.on("error", ignore);
            handler("SIGHUP");
        };
        process.on("SIGINT", onInt);
        process.on("SIGTERM", onTerm);
        // SIGHUP も受ける。`nohup` で起こしても、node は起動のときにシグナルの扱いを既定に戻すので（この PC で、受け手の無い node が
        // nohup の下でも SIGHUP で終わるのを見た）、受け手を置かなければ止める処理を通らずに終わる。受けて、止める処理を通す。
        process.on("SIGHUP", onHup);
        return () => {
            process.off("SIGINT", onInt);
            process.off("SIGTERM", onTerm);
            process.off("SIGHUP", onHup);
        };
    };
}
/** プロセスを終える本物の口。 */
export function createRealExit(env = process.env) {
    assertRealAllowed(env, "終わる口");
    return (code) => process.exit(code);
}

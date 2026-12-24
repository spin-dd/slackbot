// C3 slackbot service の本物の口（常駐の設定のファイル・bot の子・異常終了の終了コード）。
// launchctl は本物のプロセスの口（real.ts の createRealProcessRunner）で走らせる。
import { spawn } from "node:child_process";
import { constants } from "node:os";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { NO_REAL_ENV, RealDepsForbiddenError } from "./real.js";
import { EXIT_CRASH } from "./service.js";
function assertRealAllowed(env, what) {
    if (env[NO_REAL_ENV] === "1")
        throw new RealDepsForbiddenError(what);
}
/** 常駐の設定のファイルを読み書きする本物の口。書くときは同じフォルダの一時のファイルに書いてから rename で置き換える。 */
export function createNodeServiceFs() {
    return {
        async read(path) {
            try {
                return await readFile(path, "utf8");
            }
            catch (error) {
                if (error.code === "ENOENT")
                    return undefined;
                throw error;
            }
        },
        async write(path, text) {
            await mkdir(dirname(path), { recursive: true });
            const tmp = `${path}.${process.pid}.tmp`;
            try {
                await writeFile(tmp, text, { encoding: "utf8", mode: 0o644 });
                await rename(tmp, path);
            }
            catch (error) {
                await rm(tmp, { force: true }).catch(() => undefined);
                throw error;
            }
        },
        async remove(path) {
            await rm(path, { force: true });
        },
    };
}
/** 子の終わり方から終了コードを作る（シグナルで終わったら 128 + シグナルの番号。起こせなかったら 127）。 */
export function exitCodeOf(code, signal) {
    if (code !== null)
        return code;
    const n = signal === null ? undefined : constants.signals[signal];
    return 128 + (n ?? 0);
}
/** 見張り役が bot（slackbot service bot）を子として起こす本物の口。出力は見張り役のもの（launchd がログのファイルに向けたもの）をそのまま使う。 */
export function createRealBotSpawner(nodePath, scriptPath, env = process.env) {
    assertRealAllowed(env, "bot の子");
    return {
        spawnBot() {
            const child = spawn(nodePath, [scriptPath, "service", "bot"], { stdio: "inherit", shell: false });
            const exited = new Promise((resolve) => {
                child.on("error", (error) => {
                    process.stderr.write(`spin-slackbot service: bot を起こせなかった（${error.message}）\n`);
                    resolve(127);
                });
                child.on("exit", (code, signal) => resolve(exitCodeOf(code, signal)));
            });
            return { pid: child.pid ?? -1, exited };
        },
        terminate(pid) {
            if (pid <= 0)
                return;
            try {
                process.kill(pid, "SIGTERM");
            }
            catch {
                // もう終わっている
            }
        },
    };
}
/** 常駐の bot（service bot）で、捕まえていない例外・拒否を EXIT_CRASH で終わらせる（node の既定の 1 は設定の誤りと区別できない）。 */
export function installRealCrashExit(env = process.env) {
    assertRealAllowed(env, "異常終了の受け手");
    // 例外の文はトークンの値を含みうる（原則 P-1）ので出さない。名前と、文を除いた呼び出しの位置だけを出す。
    const describe = (error) => {
        if (!(error instanceof Error))
            return typeof error;
        const frames = (error.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
        return [error.name, ...frames].join("\n");
    };
    const crash = (what, error) => {
        try {
            process.stderr.write(`spin-slackbot service: bot が異常終了した（${what}: ${describe(error)}）\n`);
        }
        finally {
            process.exit(EXIT_CRASH);
        }
    };
    process.on("uncaughtException", (error) => crash("捕まえていない例外", error));
    process.on("unhandledRejection", (reason) => crash("捕まえていない拒否", reason));
}

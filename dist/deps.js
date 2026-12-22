// 外の世界（Slack・GitHub の gh・Claude Code の claude -p・時計・プロセス）への口。
// 機能のコードはここの型だけを受け取り、本物か偽物かを知らない。
// 本物は real.ts の createRealDeps が作り、テストは偽物を渡す。
/** 単調時計の読み（口が monotonic を持たなければ壁の時計のミリ秒）。 */
export function monotonicNow(clock) {
    return clock.monotonic?.() ?? clock.now().getTime();
}
/** gh を、渡されたプロセスの口の上で走らせる。 */
export function createGitHub(proc) {
    return {
        gh(args, options) {
            return proc.run("gh", args, options);
        },
    };
}
/** bot が claude を起動するときに環境から外す変数（共通「許す操作」）。 */
export const CLAUDE_UNSET_ENV = ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"];
/**
 * claude を、渡されたプロセスの口の上で走らせる。-p の依頼の文は標準入力で渡す。
 * どちらの起動でも、Slack のトークンを環境から外す（共通「許す操作」）。
 */
export function createClaude(proc) {
    return {
        print(prompt, options = {}) {
            const runOptions = { input: prompt, unsetEnv: CLAUDE_UNSET_ENV };
            if (options.cwd !== undefined)
                runOptions.cwd = options.cwd;
            if (options.signal !== undefined)
                runOptions.signal = options.signal;
            return proc.run("claude", ["-p", ...(options.args ?? [])], runOptions);
        },
        cloud(prompt, options = {}) {
            const runOptions = { unsetEnv: CLAUDE_UNSET_ENV };
            if (options.cwd !== undefined)
                runOptions.cwd = options.cwd;
            return proc.run("claude", ["--cloud", prompt], runOptions);
        },
    };
}
/**
 * Slack が応答を返して返信を断った（chat.postMessage の ok: false）。本物の口が投げる。
 * status は HTTP の状態、error は Slack のエラーの名前（invalid_arguments・ratelimited など）。
 * 応答が届かなかった（つながらない・時間切れ）ときは、これでない例外を投げる。
 */
export class SlackApiError extends Error {
    error;
    status;
    constructor(error, status) {
        super(`Slack が断った: ${error}（${status}）`);
        this.error = error;
        this.status = status;
        this.name = "SlackApiError";
    }
}
/**
 * Slack が通信の失敗・混雑でない理由で断ったか（F3 のエラー・Q-S-053）。
 * 通信の失敗・混雑は、応答が届かないこと（SlackApiError でない例外）と、混雑を理由に断ること（状態が 429）である。
 */
export function isSlackRefusal(error) {
    return error instanceof SlackApiError && error.status !== 429;
}

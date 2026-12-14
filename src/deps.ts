// 外の世界（Slack・GitHub の gh・Claude Code の claude -p・時計・プロセス）への口。
// 機能のコードはここの型だけを受け取り、本物か偽物かを知らない。
// 本物は real.ts の createRealDeps が作り、テストは偽物を渡す。

/** 時計。いまの時刻と、待つこと。 */
export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export interface RunOptions {
  /** 走らせるフォルダ。 */
  cwd?: string;
  /** 標準入力に渡す文字列。 */
  input?: string;
}

export interface RunResult {
  /** 終了コード。シグナルで終わったときは 0 以外。 */
  code: number;
  stdout: string;
  stderr: string;
}

/** プロセスの呼び出し。シェルを通さずにコマンドと引数を渡す。 */
export interface ProcessRunner {
  run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult>;
}

export interface SlackMessage {
  channel: string;
  text: string;
  /** スレッドに返すときの親のメッセージの ts。 */
  threadTs?: string;
}

/** Slack への口。中身（接続・受け取り）は機能の Issue が足す。 */
export interface SlackClient {
  postMessage(message: SlackMessage): Promise<{ ts: string }>;
  /** 発言（チャンネルの ID と発言の時刻）へのリンク（chat.getPermalink）。F1 が課題の本文に書く。 */
  permalink(channel: string, ts: string): Promise<string>;
}

/** GitHub への口。gh コマンドを走らせる。 */
export interface GitHubCli {
  gh(args: readonly string[], options?: RunOptions): Promise<RunResult>;
}

export interface ClaudePrintOptions {
  cwd?: string;
  /** -p の後ろに足す指定。 */
  args?: readonly string[];
}

/** Claude Code への口。claude -p を走らせる。 */
export interface ClaudeCode {
  print(prompt: string, options?: ClaudePrintOptions): Promise<RunResult>;
}

/** 機能のコードが受け取る口の全部。 */
export interface Deps {
  clock: Clock;
  proc: ProcessRunner;
  slack: SlackClient;
  github: GitHubCli;
  claude: ClaudeCode;
}

/** gh を、渡されたプロセスの口の上で走らせる。 */
export function createGitHub(proc: ProcessRunner): GitHubCli {
  return {
    gh(args, options) {
      return proc.run("gh", args, options);
    },
  };
}

/** claude -p を、渡されたプロセスの口の上で走らせる。依頼の文は標準入力で渡す。 */
export function createClaude(proc: ProcessRunner): ClaudeCode {
  return {
    print(prompt, options = {}) {
      const runOptions: RunOptions = { input: prompt };
      if (options.cwd !== undefined) runOptions.cwd = options.cwd;
      return proc.run("claude", ["-p", ...(options.args ?? [])], runOptions);
    },
  };
}

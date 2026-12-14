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
  /** 親の環境から外して子に渡す環境変数の名前（無ければ親の環境をそのまま渡す）。 */
  unsetEnv?: readonly string[];
  /** 止める指定（F5）。止める指定が出たら子を止める。止まったかは run の終わりで分かる。 */
  signal?: AbortSignal;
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
  /** 止める指定（F5 の時間の上限）。 */
  signal?: AbortSignal;
}

export interface ClaudeCloudOptions {
  /** 走らせるフォルダ。claude --cloud はこのフォルダのリポジトリを対象にする。 */
  cwd?: string;
}

/** Claude Code への口。claude -p と claude --cloud を走らせる。 */
export interface ClaudeCode {
  print(prompt: string, options?: ClaudePrintOptions): Promise<RunResult>;
  /** claude --cloud <頼み文>: cwd のリポジトリを対象にクラウドのセッションを作る（F2）。 */
  cloud(prompt: string, options?: ClaudeCloudOptions): Promise<RunResult>;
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

/** bot が claude を起動するときに環境から外す変数（共通「許す操作」）。 */
export const CLAUDE_UNSET_ENV: readonly string[] = ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"];

/**
 * claude を、渡されたプロセスの口の上で走らせる。-p の依頼の文は標準入力で渡す。
 * どちらの起動でも、Slack のトークンを環境から外す（共通「許す操作」）。
 */
export function createClaude(proc: ProcessRunner): ClaudeCode {
  return {
    print(prompt, options = {}) {
      const runOptions: RunOptions = { input: prompt, unsetEnv: CLAUDE_UNSET_ENV };
      if (options.cwd !== undefined) runOptions.cwd = options.cwd;
      if (options.signal !== undefined) runOptions.signal = options.signal;
      return proc.run("claude", ["-p", ...(options.args ?? [])], runOptions);
    },
    cloud(prompt, options = {}) {
      const runOptions: RunOptions = { unsetEnv: CLAUDE_UNSET_ENV };
      if (options.cwd !== undefined) runOptions.cwd = options.cwd;
      return proc.run("claude", ["--cloud", prompt], runOptions);
    },
  };
}

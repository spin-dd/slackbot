// 外の世界（Slack・GitHub の gh・Claude Code の claude -p・時計・プロセス）への口。
// 機能のコードはここの型だけを受け取り、本物か偽物かを知らない。
// 本物は real.ts の createRealDeps が作り、テストは偽物を渡す。

/** 時計。いまの時刻と、待つこと。 */
export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
  /**
   * 単調時計の読み（ミリ秒。起点は口ごとに決まる）。sleep と同じ時計で数え、PC のスリープ・時刻の補正では飛ばない。
   * 無い口（テストの偽物の一部）では、壁の時計（now）で代える（monotonicNow）。
   */
  monotonic?(): number;
}

/** 単調時計の読み（口が monotonic を持たなければ壁の時計のミリ秒）。 */
export function monotonicNow(clock: Clock): number {
  return clock.monotonic?.() ?? clock.now().getTime();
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
export function createClaude(proc: ProcessRunner, connection: ClaudeConnection = {}): ClaudeCode {
  return {
    print(prompt, options = {}) {
      const runOptions: RunOptions = { input: prompt, unsetEnv: CLAUDE_UNSET_ENV };
      if (connection.apiKey !== undefined) {
        runOptions.unsetEnv = [...CLAUDE_UNSET_ENV, ...HIGHER_PRIORITY_AUTH_ENV];
        runOptions.setEnv = { [API_KEY_ENV]: connection.apiKey, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" };
      }
      if (options.cwd !== undefined) runOptions.cwd = options.cwd;
      if (options.signal !== undefined) runOptions.signal = options.signal;
      return proc.run("claude", ["-p", ...(options.args ?? [])], runOptions);
    },
    cloud(prompt, options = {}) {
      const runOptions: RunOptions = { unsetEnv: connection.apiKey === undefined ? CLAUDE_UNSET_ENV : [...CLAUDE_UNSET_ENV, API_KEY_ENV, ...HIGHER_PRIORITY_AUTH_ENV] };
      if (options.cwd !== undefined) runOptions.cwd = options.cwd;
      return proc.run("claude", ["--cloud", prompt], runOptions);
    },
  };
}

// ---- F3 結果を返す（#33）が足す口の決まり。並行の周の変更と重ならないよう、上の塊を書き換えずに末尾に別の塊で置く。----

/**
 * 上の SlackMessage に足す項目（同じ名前の interface は 1 つに合わさる）。
 * format が "markdown" なら、本物の口は text を chat.postMessage の markdown_text として渡し、text の引数は渡さない
 * （markdown_text は text・blocks と一緒に使えない。F3 の入出力・Q-S-048）。無ければ今までどおり text で渡す。
 */
export interface SlackMessage {
  format?: "markdown";
}

/**
 * Slack が応答を返して返信を断った（chat.postMessage の ok: false）。本物の口が投げる。
 * status は HTTP の状態、error は Slack のエラーの名前（invalid_arguments・ratelimited など）。
 * 応答が届かなかった（つながらない・時間切れ）ときは、これでない例外を投げる。
 */
export class SlackApiError extends Error {
  constructor(
    readonly error: string,
    readonly status: number,
  ) {
    super(`Slack が断った: ${error}（${status}）`);
    this.name = "SlackApiError";
  }
}

/**
 * Slack が通信の失敗・混雑でない理由で断ったか（F3 のエラー・Q-S-053）。
 * 通信の失敗・混雑は、応答が届かないこと（SlackApiError でない例外）と、混雑を理由に断ること（状態が 429）である。
 */
export function isSlackRefusal(error: unknown): boolean {
  return error instanceof SlackApiError && error.status !== 429;
}

// ---- C2 slackbot start（#36）が足す口の決まり。並行の周の変更と重ならないよう、上の塊を書き換えずに末尾に別の塊で置く。----

/**
 * 上の RunOptions に足す項目（同じ名前の interface は 1 つに合わさる）。
 * processGroup が真なら、本物の口は子を別のプロセスグループで起こし（子がグループの先頭になる）、止める指定ではグループごと止める
 * ——claude -p が起こした子（ツールの実行。孫）まで止める（仕様の穴 Q-D-070 で推奨の A に決めた）。
 * onSpawn は子を起こした直後に、その pid（processGroup ならグループの番号と同じ）を受ける。起こせなかったときは呼ばない。
 */
export interface RunOptions {
  onSpawn?: (pid: number, requestStop?: () => void) => void;
  processGroup?: boolean;
}

// ---- F8 報告スレッドの指示（#220）が足す口の決まり。上の塊を書き換えずに末尾に別の塊で置く。----

/** Slack から読んだ発言 1 件。 */
export interface SlackPost {
  /** 発言の本文（Slack の書式のまま。リンクは `<URL>` か `<URL|文>` の形）。 */
  text: string;
}

/**
 * 上の SlackClient に足す項目（同じ名前の interface は 1 つに合わさる）。
 * readMessage はチャンネルの発言 1 件（チャンネルの ID と発言の時刻）を読む——F8 がスレッドの親投稿を読む
 * （本物は conversations.history。公開のチャンネルは channels:history、非公開のチャンネルは groups:history の権限が要る）。
 * 読めなければ（権限が無い・発言が無い・届かない）投げる。
 */
export interface SlackClient {
  readMessage(channel: string, ts: string): Promise<SlackPost>;
}

// ---- API 接続モードと許可リストの "*"（#269）が足す口の決まり。上の塊を書き換えずに末尾に別の塊で置く。----

/** claude -p の接続。apiKey があれば API 接続モードで、その起動にだけ API キーを渡す。 */
export interface ClaudeConnection {
  apiKey?: string | undefined;
}

export const API_KEY_ENV = "ANTHROPIC_API_KEY";

/** ANTHROPIC_API_KEY より優先される認証の変数（code.claude.com/docs/en/authentication の Authentication precedence・env-vars）。 */
export const HIGHER_PRIORITY_AUTH_ENV: readonly string[] = [
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_MANTLE",
  "CLAUDE_CODE_USE_ANTHROPIC_AWS",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
  "CLAUDE_CODE_USE_FOUNDRY",
];

/** 上の RunOptions に足す項目。setEnv は unsetEnv で外した後に子の環境へ足す。 */
export interface RunOptions {
  setEnv?: Readonly<Record<string, string>>;
}

/** 上の SlackClient に足す項目。userInfo は users.info の user をそのまま返し、読めなければ投げる（users:read の権限が要る）。 */
export interface SlackClient {
  userInfo(user: string): Promise<Readonly<Record<string, unknown>>>;
}

/** 渡した名前の環境変数を、どの子にも渡さないプロセスの口。 */
export function withoutEnv(proc: ProcessRunner, names: readonly string[]): ProcessRunner {
  return { run: (command, args, options) => proc.run(command, args, { ...options, unsetEnv: [...(options?.unsetEnv ?? []), ...names] }) };
}

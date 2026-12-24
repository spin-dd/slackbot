// C1 slackbot init: 設定の雛形（.env・channels.yml）を設定の置き場所に作る。
// 既にあるファイルは上書きしない。フォルダを作れない・書けないときは、この実行で作ったものを全部消して止まる（何も作らない）。
import { closeSync, linkSync, mkdirSync, openSync, rmdirSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { configDir } from "./config.js";

/** 雛形の形。PC の形は ~/.config/slackbot/、クラウドの形は ~/.config/slackbot/cloud/ に作る（Q-S-018）。 */
export type InitForm = "pc" | "cloud";

/** 雛形の中身。欄の名前は雛形・.env.example・README の 3 つで同じにする（Q-S-037。test/init.test.ts の C1-7 が比べる）。 */
export const TEMPLATES: Readonly<Record<InitForm, { readonly env: string; readonly channels: string }>> = {
  pc: {
    env: `# Slack の bot のトークン（xoxb- で始まる）。Slack のアプリの「OAuth & Permissions」で取る
SLACK_BOT_TOKEN=
# Slack のアプリのトークン（xapp- で始まる）。Socket Mode でつなぐのに使う。「Basic Information」の App-Level Tokens で取る
SLACK_APP_TOKEN=
# 時間の上限（分）: Claude Code に対応を頼んだときから数え、超えたら依頼を打ち切る時間。1 以上 1440 以下の整数
TIME_LIMIT_MINUTES=30
# Anthropic の API キー。channels.yml に auth: api_key と書くとき（API 接続モード）だけ要る。Claude Console の API Keys で取る
ANTHROPIC_API_KEY=
`,
    channels: `# 許可リスト: 依頼できる人の Slack のメンバー ID の並び（例: [U0123456789]）。全チャンネルで共通で、載っていない人の依頼には反応しない。["*"] は正式メンバーの全員（auth: api_key などの条件がある。README の「API 接続モード」）
allowed_users:
# 拒否リスト: 依頼を受けない人の Slack のメンバー ID の並び。許可リストより優先する。要らなければ空のままにする
denied_users:
# 接続: api_key と書くと Anthropic の API キーで接続する（API 接続モード）。空なら今のログインで接続する
auth:
# 同時に動かす数: API 接続モードで、実行の方法が local の依頼を同時に動かす数（bot 全体。1 人 1 件まで）。空なら 3
max_parallel:
# チャンネルの設定の並び: チャンネルの ID ごとに、作業のリポジトリ・実行の方法・作業フォルダを書く
channels:
  # チャンネルの ID: bot が依頼を受ける Slack のチャンネルの ID（例: C0123456789）。チャンネルの名前（#…）ではなく ID を書く
  - id:
    # 作業のリポジトリ: チャンネルに対応する GitHub のリポジトリを owner/name の形で書く（例: octo-org/octo-repo）
    repo:
    # 実行の方法: cloud（claude --cloud で Claude Code on the web のセッションを作る）か local（作業フォルダで claude -p を実行する）のどちらかを書く（例: mode: local）
    mode:
    # 作業フォルダ: claude -p か claude --cloud を実行するフォルダの絶対パス。作業のリポジトリを clone したフォルダに限る
    workdir:
    # local 専用の追加引数。権限モードを省くと bypassPermissions。確認を有効にする例: [--permission-mode, manual]
    claude_args:
`,
  },
  cloud: {
    env: `# Slack の bot のトークン（xoxb- で始まる）。クラウドの形の Slack のアプリの「OAuth & Permissions」で取る
SLACK_BOT_TOKEN=
# Slack の署名の鍵。Slack から届いた知らせを確かめるのに使う。「Basic Information」の Signing Secret で取る
SLACK_SIGNING_SECRET=
# GitHub のトークン: 作業のリポジトリの課題を読み書きできる、GitHub の個人のアクセストークン
GITHUB_TOKEN=
# GitHub の webhook の鍵: 作業のリポジトリの webhook に登録する Secret と同じ値
GITHUB_WEBHOOK_SECRET=
# Routines で起動するチャンネルがあるときだけ書く: 参照用と書き込み用の Routine の、起動の URL とトークン
ROUTINE_REFERENCE_URL=
ROUTINE_REFERENCE_TOKEN=
ROUTINE_WRITE_URL=
ROUTINE_WRITE_TOKEN=
`,
    channels: `# 許可リスト: 依頼できる人の Slack のメンバー ID の並び（例: [U0123456789]）。全チャンネルで共通で、載っていない人の依頼には反応しない。["*"] は正式メンバーの全員（auth: api_key などの条件がある。README の「API 接続モード」）
allowed_users:
# 拒否リスト: 依頼を受けない人の Slack のメンバー ID の並び。許可リストより優先する。要らなければ空のままにする
denied_users:
# 接続: api_key と書くと Anthropic の API キーで接続する（API 接続モード）。空なら今のログインで接続する
auth:
# チャンネルの設定の並び: チャンネルの ID ごとに、作業のリポジトリを書く（クラウドの形では実行の方法と作業フォルダを書かない）
channels:
  # チャンネルの ID: bot が依頼を受ける Slack のチャンネルの ID（例: C0123456789）。チャンネルの名前（#…）ではなく ID を書く
  - id:
    # 作業のリポジトリ: チャンネルに対応する GitHub のリポジトリを owner/name の形で書く（例: octo-org/octo-repo）
    repo:
    # Routines で起動するなら、次の行の # を消して、登録案を承認できる人のメンバー ID の並びを書く（書かなければ GitHub Actions で起動する）
    # routine_approvers: [U0123456789]
`,
  },
};

/** 雛形を作る先のフォルダ。 */
export function initDir(home: string, form: InitForm): string {
  const base = configDir(home);
  return form === "cloud" ? join(base, "cloud") : base;
}

/** init が使うファイルの操作。テストは失敗を差し込むために差し替える。 */
export interface InitFs {
  /** パスが何であるか。無ければ undefined。 */
  kind(path: string): "dir" | "other" | undefined;
  /** フォルダを 1 段だけ作る（親は作らない）。 */
  mkdir(path: string): void;
  /** `path` と同じフォルダに、他から見えない一時の名前でファイルを作って書き切る。作ったら書く前に onTmp(一時のファイル) で知らせる。 */
  prepare(path: string, text: string, onTmp: (tmp: string) => void): void;
  /** 書き切った一時のファイルを `path` に置く。既にあれば code が EEXIST のエラーを投げる（上書きしない）。 */
  publish(tmp: string, path: string): void;
  removeFile(path: string): void;
  removeDir(path: string): void;
}

export interface NodeInitFsOptions {
  /** 書く処理。テストが「開けたが書けない」を差し込むためだけに差し替える。 */
  write?: (fd: number, text: string) => void;
  /** ファイルを消す処理。テストが「消せない」を差し込むためだけに差し替える。 */
  unlink?: (path: string) => void;
}

/** 本物のファイルの操作。 */
export function createNodeInitFs(options: NodeInitFsOptions = {}): InitFs {
  const write = options.write ?? ((fd: number, text: string) => void writeSync(fd, text));
  const unlink = options.unlink ?? unlinkSync;
  return {
    kind(path) {
      try {
        return statSync(path).isDirectory() ? "dir" : "other";
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
    mkdir(path) {
      mkdirSync(path, { mode: 0o700 });
    },
    prepare(path, text, onTmp) {
      // 秘密を書くので、持ち主だけが読み書きできる形で作る。名前は同じフォルダの一時の名前で、本来の名前には publish が link で置く。
      const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      const fd = openSync(tmp, "wx", 0o600);
      onTmp(tmp);
      try {
        write(fd, text);
      } finally {
        closeSync(fd);
      }
    },
    publish(tmp, path) {
      // link は既にある名前を上書きしない（EEXIST）。確かめてから書く形にしない。
      linkSync(tmp, path);
    },
    removeFile(path) {
      unlink(path);
    },
    removeDir(path) {
      rmdirSync(path);
    },
  };
}

export const nodeInitFs: InitFs = createNodeInitFs();

export type InitResult =
  | { ok: true; dir: string; created: string[]; kept: string[]; leftovers: string[] }
  | { ok: false; dir: string; path: string; reason: string; leftovers: string[] };

function describe(error: unknown): string {
  const e = error as NodeJS.ErrnoException;
  return e.code ? `${e.code}: ${e.message}` : String(error);
}

/**
 * 雛形を作る。2 つのファイルを一時の名前で書き切ってから、本来の名前に置く——書く段の失敗では、まだ何も見えていない。
 * 失敗したら、この呼び出しで作ったファイルとフォルダを全部消してから返す。一時のファイルは成功でも失敗でも消し、消せなければ leftovers に入れる。
 */
export function createTemplates(home: string, form: InitForm, fs: InitFs = nodeInitFs): InitResult {
  const dir = initDir(home, form);
  const createdFiles: string[] = [];
  const createdDirs: string[] = [];
  const kept: string[] = [];
  const tmps: string[] = [];
  let current = dir;
  const discardTmps = (): string[] => {
    const left: string[] = [];
    for (const tmp of tmps.splice(0)) {
      try {
        fs.removeFile(tmp);
      } catch {
        left.push(tmp);
      }
    }
    return left;
  };
  try {
    // 無いフォルダを上から順に 1 段ずつ作り、作ったものだけを覚える（後で消すため）。
    const missing: string[] = [];
    for (let p = dir; ; p = dirname(p)) {
      const kind = fs.kind(p);
      if (kind === "dir") break;
      if (kind === "other") throw Object.assign(new Error(`フォルダでないものがある: ${p}`), { code: "ENOTDIR" });
      missing.unshift(p);
      if (dirname(p) === p) break;
    }
    for (const p of missing) {
      current = p;
      try {
        fs.mkdir(p);
      } catch (error) {
        // 見た後で他（同時に走らせた init など）が作ったなら、それを使う。作ったのはこの実行でないので消す側に入れない。
        if ((error as NodeJS.ErrnoException).code === "EEXIST" && fs.kind(p) === "dir") continue;
        throw error;
      }
      createdDirs.push(p);
    }
    const files: [string, string][] = [
      [join(dir, ".env"), TEMPLATES[form].env],
      [join(dir, "channels.yml"), TEMPLATES[form].channels],
    ];
    const prepared: string[] = [];
    for (const [path, text] of files) {
      current = path;
      fs.prepare(path, text, (tmp) => tmps.push(tmp));
      prepared.push(tmps[tmps.length - 1] as string);
    }
    files.forEach(([path], i) => {
      current = path;
      try {
        fs.publish(prepared[i] as string, path);
        createdFiles.push(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        kept.push(path);
      }
    });
    return { ok: true, dir, created: createdFiles, kept, leftovers: discardTmps() };
  } catch (error) {
    const leftovers: string[] = discardTmps();
    for (const p of [...createdFiles].reverse()) {
      try {
        fs.removeFile(p);
      } catch {
        leftovers.push(p);
      }
    }
    for (const p of [...createdDirs].reverse()) {
      try {
        fs.removeDir(p);
      } catch (error) {
        // 中に他（同時の init・ほかのアプリ）が置いたものがあるフォルダは、使われているので残す（手で消すよう案内しない）。
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOTEMPTY" || code === "EEXIST") continue;
        leftovers.push(p);
      }
    }
    return { ok: false, dir, path: current, reason: describe(error), leftovers };
  }
}

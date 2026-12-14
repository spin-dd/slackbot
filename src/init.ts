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
`,
    channels: `# 許可リスト: 依頼できる人の Slack のメンバー ID の並び（例: [U0123456789]）。全チャンネルで共通で、載っていない人の依頼には反応しない
allowed_users:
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
`,
    channels: `# 許可リスト: 依頼できる人の Slack のメンバー ID の並び（例: [U0123456789]）。全チャンネルで共通で、載っていない人の依頼には反応しない
allowed_users:
# チャンネルの設定の並び: チャンネルの ID ごとに、作業のリポジトリを書く（クラウドの形では実行の方法と作業フォルダを書かない）
channels:
  # チャンネルの ID: bot が依頼を受ける Slack のチャンネルの ID（例: C0123456789）。チャンネルの名前（#…）ではなく ID を書く
  - id:
    # 作業のリポジトリ: チャンネルに対応する GitHub のリポジトリを owner/name の形で書く（例: octo-org/octo-repo）
    repo:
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
  /**
   * 無いときだけ、書き切ったファイルを `path` に置く。既にあれば code が EEXIST のエラーを投げる。
   * `path` に置いたら onCreated(path) で知らせる。途中の一時のファイルを消せなかったときも onCreated(その一時のファイル) で知らせる（巻き戻しが消す）。
   */
  createNew(path: string, text: string, onCreated: (created: string) => void): void;
  removeFile(path: string): void;
  removeDir(path: string): void;
}

/** 本物のファイルの操作。`write` はテストが「開けたが書けない」を差し込むためだけに差し替える。 */
export function createNodeInitFs(write: (fd: number, text: string) => void = (fd, text) => void writeSync(fd, text)): InitFs {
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
    createNew(path, text, onCreated) {
      // 同じフォルダの一時の名前に書き切ってから、本来の名前に link する——書きかけのファイルを他（同時の init・C2）に見せず、
      // 既にあるファイルは link の EEXIST で残す（確かめてから書く形にしない）。秘密を書くので、持ち主だけが読み書きできる形で作る。
      const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      const fd = openSync(tmp, "wx", 0o600);
      try {
        try {
          write(fd, text);
        } finally {
          closeSync(fd);
        }
        linkSync(tmp, path);
        onCreated(path);
      } finally {
        try {
          unlinkSync(tmp);
        } catch {
          // 一時のファイルを消せなかったら、巻き戻しに任せる（消せなければ残ったものとして知らせる）。
          onCreated(tmp);
        }
      }
    },
    removeFile(path) {
      unlinkSync(path);
    },
    removeDir(path) {
      rmdirSync(path);
    },
  };
}

export const nodeInitFs: InitFs = createNodeInitFs();

export type InitResult =
  | { ok: true; dir: string; created: string[]; kept: string[] }
  | { ok: false; dir: string; path: string; reason: string; leftovers: string[] };

function describe(error: unknown): string {
  const e = error as NodeJS.ErrnoException;
  return e.code ? `${e.code}: ${e.message}` : String(error);
}

/** 雛形を作る。失敗したら、この呼び出しで作ったファイルとフォルダを全部消してから返す。 */
export function createTemplates(home: string, form: InitForm, fs: InitFs = nodeInitFs): InitResult {
  const dir = initDir(home, form);
  const createdFiles: string[] = [];
  const createdDirs: string[] = [];
  const kept: string[] = [];
  let current = dir;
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
    for (const [path, text] of files) {
      current = path;
      try {
        fs.createNew(path, text, (created) => createdFiles.push(created));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          kept.push(path);
          continue;
        }
        throw error;
      }
    }
    return { ok: true, dir, created: createdFiles, kept };
  } catch (error) {
    const leftovers: string[] = [];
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

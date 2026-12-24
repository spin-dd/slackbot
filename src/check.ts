// C4 slackbot check: 設定を 1 項目ずつ確かめ、足りないもの・誤りを、用語の説明とどこを直すかつきで知らせる。
// 項目は docs/v1/spec/cli.md の「共通」の「設定の検査の項目」、振る舞いは「C4 slackbot check」を正とする。
// 確かめは読むだけで行い、Slack に発言せず、GitHub に課題・コメントを作らず、設定のファイルを書き換えない。
// 例外は GitHub のトークン（クラウドの形）の「課題を書けるか」で、題の無い本文で課題の作成を頼み、断られ方で見る
// （課題は作られない。仕様の穴 Q-D-002 で推奨の A に決めた）。
//
// .env・channels.yml の読み方と、ここで使う口（HTTP・realpath）は、並行の周（#31 F1）と同じものを作りうるので、
// 共有のモジュールにせずこのファイルに閉じる（後で寄せる）。本物の HTTP は real.ts の createRealHttp が作る。
import { isAbsolute, resolve } from "node:path";
import { parseDocument, isMap, isSeq, isScalar, type Node as YamlNode } from "yaml";
import type { ConfigStore } from "./config.js";
import { API_KEY_ENV, type ProcessRunner, type RunResult } from "./deps.js";
import { MIN_WRANGLER, parseWranglerVersion, supportedWranglerVersion } from "./wrangler-version.js";
import { EVERYONE, allowsEveryone } from "./access.js";
import { claudeArgumentValue, parseClaudeArguments, type ClaudeArguments } from "./claude-args.js";

/** channels.yml の max_parallel の値か（1 以上の整数）。 */
export function isMaxParallel(value: unknown): boolean {
  return typeof value === "string" && /^[1-9][0-9]{0,2}$/.test(value);
}

export type CheckForm = "pc" | "cloud";

/** channels.yml の auth の値（API 接続モード）。 */
export const API_AUTH = "api_key";

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  headers: Readonly<Record<string, string>>;
  body?: string;
  /** 打ち切りの合図。立ったら問い合わせを打ち切って投げる（C5 の止める知らせ。#174）。無ければ時間の上限だけで打ち切る。 */
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  body: string;
}

/** HTTP の口。届かない（通信の失敗）ときは投げる。 */
export interface HttpClient {
  request(req: HttpRequest): Promise<HttpResponse>;
}

/** check が外から受け取るもの。本物は CLI の入口が作り、テストは偽物を渡す。 */
export interface CheckDeps {
  /** 設定のフォルダ（~/.config/slackbot/）を読む口。 */
  store: ConfigStore;
  /** gh・claude・git を走らせる口。 */
  proc: ProcessRunner;
  /** Slack と GitHub の API を呼ぶ口。 */
  http: HttpClient;
  /** シンボリックリンクを解いた絶対パス。無ければ投げる。 */
  realpath(path: string): Promise<string>;
}

/** 注意は、止めずに知らせる（誤りに数えない）。 */
export type CheckStatus = "通った" | "注意" | "誤り" | "届かなかった";

export interface CheckLine {
  status: CheckStatus;
  /** 項目の名前（cli.md「設定の検査の項目」の表の 1 列目）。 */
  item: string;
  /** 何が誤りか・何に届かなかったか。通ったときは空。 */
  detail: string;
  /** 直し方。 */
  fix: string;
}

export interface CheckResult {
  lines: CheckLine[];
  /** 誤りと届かなかった項目が無いか。 */
  ok: boolean;
}

/** 項目ごとの説明（用語集の意味）と、Slack の画面のどこで値を取るか（要求「設定のわかりやすさ」）。 */
const HELP: Readonly<Record<string, string>> = {
  設定のファイル: "説明: .env はトークンと時間の上限、channels.yml は許可リストとチャンネルの設定を書くファイル",
  設定のファイルの読み方: "説明: channels.yml は YAML、.env は 1 行に「名前=値」を書くファイル",
  "Slack のトークン": "説明: bot のトークン（xoxb-）とアプリのトークン（xapp-）。Slack の画面: bot のトークンは Slack のアプリの「OAuth & Permissions」、アプリのトークンは「Basic Information」の App-Level Tokens で取る",
  "Slack のトークンと署名の鍵": "説明: bot のトークン（xoxb-）と、Slack から届いた知らせを確かめる署名の鍵。Slack の画面: トークンは「OAuth & Permissions」、署名の鍵は「Basic Information」の Signing Secret で取る",
  "GitHub の webhook の鍵": "説明: 作業のリポジトリの webhook に登録する Secret と同じ値",
  チャンネルの数: "説明: チャンネルの設定（channels.yml の channels）は、bot が依頼を受けるチャンネルごとの設定の並び",
  時間の上限: "説明: Claude Code に対応を頼んだときから数え、超えたら依頼を打ち切る時間（分）。.env の TIME_LIMIT_MINUTES に 1 以上 1440 以下の整数を書く",
  許可リスト: "説明: 依頼できる人の Slack のメンバー ID の一覧（channels.yml の allowed_users）。Slack の画面: その人のプロフィールの「︙」→「メンバー ID をコピー」で取る（名前や @ の付いた値ではない）",
  接続: "説明: Claude Code の接続（channels.yml の auth）。api_key なら Anthropic の API キーで接続し、書かなければ今のログインで接続する",
  "API キー": "説明: API 接続モードの PC の形で claude -p に渡す Anthropic の API キー（.env の ANTHROPIC_API_KEY）。Claude Console の API Keys で取る",
  同時に動かす数: "説明: API 接続モードの PC の形で、実行の方法が local の依頼を同時に動かす数（channels.yml の max_parallel）。省くと 3",
  拒否リスト: "説明: 依頼を受けない人の Slack のメンバー ID の一覧（channels.yml の denied_users）。許可リストより優先する",
  全員の許可: "説明: 許可リストの \"*\" は、ワークスペースの正式メンバーの全員を許可する。ほかの人の依頼が PC と費用に及ぼす影響を抑える設定がそろったときだけ使える",
  "Slack のメンバーの確認": "説明: 許可リストの \"*\" で、依頼した人が正式メンバーかを確かめる（users.info）のに使う bot の権限",
  "チャンネルの ID": "説明: bot が依頼を受ける Slack のチャンネルの ID（channels.yml の id）。Slack の画面: チャンネルの名前を押した詳細の一番下の「チャンネル ID」で取る（#名前ではない）",
  作業のリポジトリ: "説明: チャンネルに対応する GitHub のリポジトリ（channels.yml の repo）。owner/name の形で書く（例: octo-org/octo-repo）",
  実行の方法: "説明: PC の形で Claude Code に課題を対応させる方法（channels.yml の mode）。cloud（claude --cloud）か local（作業フォルダで claude -p）のどちらか",
  実行の方法と作業フォルダ: "説明: クラウドの形では実行の方法（mode）と作業フォルダ（workdir）を書かない",
  作業フォルダ: "説明: PC の形で claude -p か claude --cloud を実行するフォルダ（channels.yml の workdir）。作業のリポジトリを clone したフォルダの絶対パスを書く",
  同じ作業フォルダ: "説明: チャンネルごとに別の作業フォルダを書く",
  "Slack への接続": "説明: .env のトークンで Slack につながるか",
  チャンネルへの参加: "説明: bot が設定したチャンネルに加わっているか",
  "GitHub のログイン": "説明: PC の形の bot は gh コマンドのログインで課題を立て・読む",
  "Claude Code のログイン": "説明: PC の形の bot は claude コマンドのログインで Claude Code に対応を頼む",
  "Claude Code のログインの種類": "説明: 実行の方法が cloud のチャンネル（claude --cloud）は、claude.ai のアカウントでログインしていないと動かない（API キーでは使えない）",
  "Routines の設定": "説明: routine_approvers（登録案を承認できる人のメンバー ID の並び）を書いたチャンネルは、GitHub Actions の代わりに claude.ai の Routines で作業を起動する。.env の ROUTINE_ で始まる 4 つの欄に、参照用と書き込み用の Routine の起動の URL とトークンを書く",
  "Routines のリポジトリ": "説明: コネクタから取得した内容が課題のコメントに残るため、Routines を使うチャンネルの作業のリポジトリは非公開に限る",
  "GitHub のトークン": "説明: クラウドの形の Worker が課題を立て・コメントするのに使う、作業のリポジトリの課題（Issues）を読み書きできる個人のアクセストークン（.env の GITHUB_TOKEN）",
};

/** 1 行にする。トークンの値は detail・fix に入れない（原則 P-1）——呼ぶ側は値を渡さない。 */
export function formatLine(line: CheckLine): string {
  if (line.status === "通った") return `[通った] ${line.item}`;
  const help = HELP[line.item];
  const parts = [`[${line.status}] ${line.item}: ${line.detail}`];
  if (line.fix !== "") parts.push(`直し方: ${line.fix}`);
  if (help !== undefined) parts.push(`（${help}）`);
  return parts.join("　");
}

/** Unicode の White_Space（request.md の「空白」。U+200B・U+FEFF は含まない）。 */
const SPACE = /\p{White_Space}/u;
const TRIM = /^\p{White_Space}+|\p{White_Space}+$/gu;
export function trimSpace(s: string): string {
  return s.replace(TRIM, "");
}

// ---- .env ----

export interface EnvFile {
  values: Map<string, string>;
  /** `=` の無い行の番号（1 から）。 */
  badLines: number[];
}

export function parseEnv(text: string): EnvFile {
  const values = new Map<string, string>();
  const badLines: number[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    let line = trimSpace(raw);
    if (line === "" || line.startsWith("#")) return;
    // 行頭の `export ` は無視する（cli.md C1「入出力」の .env の読み方）。
    line = line.replace(/^export\p{White_Space}+/u, "");
    const eq = line.indexOf("=");
    if (eq < 0) {
      badLines.push(i + 1);
      return;
    }
    const name = trimSpace(line.slice(0, eq));
    let value = trimSpace(line.slice(eq + 1));
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    values.set(name, value);
  });
  return { values, badLines };
}

// ---- channels.yml ----

/** 欄の値。無い・空（null）は undefined、文字列か数値は文字列、それ以外は "型" 。 */
type Field = string | undefined | { wrongType: true };

export interface ChannelEntry {
  /** 何番目か（1 から）。 */
  index: number;
  /** 並びの要素が対応表でない。 */
  wrongType: boolean;
  id: Field;
  repo: Field;
  mode: Field;
  workdir: Field;
  /** 欄があれば入れる。並びでなければ wrongType。 */
  routineApprovers?: Field[] | { wrongType: true };
  claudeArgs?: ClaudeArguments;
}

export interface ChannelsFile {
  /** auth。無い・空は undefined。 */
  auth: Field;
  /** max_parallel。無い・空は undefined。 */
  maxParallel: Field;
  /** denied_users。無い・空は undefined、並びでなければ wrongType。 */
  deniedUsers: Field[] | undefined | { wrongType: true };
  /** allowed_users。無い・空は undefined、並びでなければ wrongType。 */
  allowedUsers: Field[] | undefined | { wrongType: true };
  /** channels。無い・空は []、並びでなければ wrongType。 */
  channels: ChannelEntry[] | { wrongType: true };
}

export type ChannelsParse = { ok: true; file: ChannelsFile } | { ok: false; reason: string };

function scalarField(node: unknown): Field {
  if (node === null || node === undefined) return undefined;
  if (isScalar(node)) {
    const v = node.value;
    if (v === null || v === undefined) return undefined;
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
    return { wrongType: true };
  }
  return { wrongType: true };
}

function isWrong(f: unknown): f is { wrongType: true } {
  return typeof f === "object" && f !== null && "wrongType" in f;
}

export function parseChannels(text: string): ChannelsParse {
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length > 0) {
    const e = doc.errors[0]!;
    const where = e.linePos?.[0] ? `${e.linePos[0].line} 行目` : "";
    const bareAsterisk = e.code === "BAD_ALIAS" && text.slice(e.pos[0], e.pos[1]) === EVERYONE;
    const hint = bareAsterisk ? "。* は引用符で囲んで \"*\" と書く" : "";
    return { ok: false, reason: `YAML として読めない${where !== "" ? `（${where}）` : ""}${hint}` };
  }
  const root = doc.contents as YamlNode | null;
  if (root === null || (isScalar(root) && (root.value === null || root.value === undefined))) {
    return { ok: true, file: { auth: undefined, maxParallel: undefined, allowedUsers: undefined, deniedUsers: undefined, channels: [] } };
  }
  if (!isMap(root)) return { ok: false, reason: "一番上が「名前: 値」の対応表でない" };
  const get = (key: string): unknown => root.get(key, true);

  const userList = (key: string): ChannelsFile["allowedUsers"] => {
    const list = get(key);
    if (list === undefined || list === null || (isScalar(list) && (list.value === null || list.value === undefined))) return undefined;
    return isSeq(list) ? list.items.map((n) => scalarField(n)) : { wrongType: true };
  };
  const allowedUsers = userList("allowed_users");
  const deniedUsers = userList("denied_users");

  let channels: ChannelsFile["channels"];
  const ch = get("channels");
  if (ch === undefined || ch === null || (isScalar(ch) && (ch.value === null || ch.value === undefined))) channels = [];
  else if (isSeq(ch)) {
    channels = ch.items.map((n, i): ChannelEntry => {
      if (!isMap(n)) return { index: i + 1, wrongType: true, id: undefined, repo: undefined, mode: undefined, workdir: undefined };
      const f = (k: string) => scalarField(n.get(k, true));
      const entry: ChannelEntry = { index: i + 1, wrongType: false, id: f("id"), repo: f("repo"), mode: f("mode"), workdir: f("workdir") };
      if (n.has("routine_approvers")) {
        const approvers = n.get("routine_approvers", true);
        entry.routineApprovers = isSeq(approvers) ? approvers.items.map((a) => scalarField(a)) : { wrongType: true };
      }
      const args = n.get("claude_args", true);
      if (args !== undefined && !(isScalar(args) && args.value === null)) {
        entry.claudeArgs = isSeq(args)
          ? parseClaudeArguments(args.items.map((arg) => isScalar(arg) ? arg.value : undefined))
          : { error: "claude_args は文字列の並びにする" };
      }
      return entry;
    });
  } else channels = { wrongType: true };
  const optional = (name: string): Field => {
    const value = scalarField(get(name));
    return typeof value === "string" && trimSpace(value) === "" ? undefined : value;
  };
  return { ok: true, file: { auth: optional("auth"), maxParallel: optional("max_parallel"), allowedUsers, deniedUsers, channels } };
}

// ---- 値の形 ----

/** 時間の上限: 半角数字だけの 1 以上 1440 以下の整数（cli.md C2「境界の細部」）。前後の空白は除く。 */
export function validTimeLimit(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = trimSpace(value);
  if (!/^[1-9][0-9]*$/.test(v)) return false;
  return Number(v) <= 1440;
}

/** owner/name の形。 */
export function validRepo(value: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/.test(value) && !/\/\.\.?$/.test(value);
}

/** remote の URL から、ホストと owner/name を取り出す（取り出せなければ undefined）。 */
export function parseRemote(url: string): { host: string; path: string } | undefined {
  const u = trimSpace(url);
  let host: string;
  let path: string;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(u);
  if (scheme) {
    try {
      const parsed = new URL(u);
      host = parsed.hostname;
      path = decodeURIComponent(parsed.pathname);
    } catch {
      return undefined;
    }
  } else {
    // scp の形: [user@]host:path
    const m = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(u);
    if (!m) return undefined;
    host = m[1]!;
    path = m[2]!;
  }
  path = path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  return { host: host.toLowerCase(), path };
}

// ---- 確かめる ----

export const ROUTINE_URL_NAMES = ["ROUTINE_REFERENCE_URL", "ROUTINE_WRITE_URL"] as const;
export const ROUTINE_TOKEN_NAMES = ["ROUTINE_REFERENCE_TOKEN", "ROUTINE_WRITE_TOKEN"] as const;
const ROUTINE_FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]+\/fire$/;

const ENV_NAMES: Readonly<Record<CheckForm, { env: string; channels: string }>> = {
  pc: { env: ".env", channels: "channels.yml" },
  cloud: { env: "cloud/.env", channels: "cloud/channels.yml" },
};

const SLACK_REJECTED = new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive", "not_allowed_token_type"]);
const GH_UNREACHABLE = /error connecting to|dial tcp|could not resolve host|timeout|timed out|connection refused|connection reset|network is unreachable|no such host|tls handshake/i;

type SlackCall = { kind: "ok"; data: Record<string, unknown> } | { kind: "rejected"; error: string } | { kind: "error"; error: string } | { kind: "unreachable"; why: string };

async function slackCall(http: HttpClient, method: string, token: string, params: Record<string, string> = {}): Promise<SlackCall> {
  const query = new URLSearchParams(params).toString();
  let res: HttpResponse;
  try {
    res = await http.request({
      method: "POST",
      url: `https://slack.com/api/${method}`,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: query,
    });
  } catch {
    // 通信の誤りの文は出さない——ヘッダに置けない文字を含むトークンでは、文にトークンの値が入る（原則 P-1）。
    return { kind: "unreachable", why: "Slack に届かなかった（通信に失敗した）" };
  }
  if (res.status === 429 || res.status >= 500) return { kind: "unreachable", why: `Slack が応えなかった（HTTP ${res.status}）` };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    return { kind: "unreachable", why: `Slack の応えが読めなかった（HTTP ${res.status}）` };
  }
  if (data.ok === true) return { kind: "ok", data };
  const error = typeof data.error === "string" ? data.error : "unknown";
  if (SLACK_REJECTED.has(error)) return { kind: "rejected", error };
  if (error === "ratelimited" || error === "fatal_error" || error === "service_unavailable" || error === "request_timeout") {
    return { kind: "unreachable", why: `Slack が応えなかった（${error}）` };
  }
  return { kind: "error", error };
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function runTool(proc: ProcessRunner, command: string, args: readonly string[], cwd?: string): Promise<RunResult | { notFound: string }> {
  try {
    return await proc.run(command, args, cwd !== undefined ? { cwd } : undefined);
  } catch (error) {
    return { notFound: errorText(error) };
  }
}

function lower(s: string): string {
  return s.toLowerCase();
}

/** 入れ替え（rotation）を有効にした Slack のアプリのトークンの接頭辞（cli.md C4 オフライン診断・Q-S-071）。 */
const ROTATED_APP_TOKEN = "xoxe.xapp-";

/** runCheck の任意の指定。 */
export interface CheckOptions {
  offline?: { nodeVersion: string };
  /**
   * 真なら起動の検査（cli.md「設定の検査の項目」の「起動の検査 ○」の項目）だけを確かめる（C2・C5）:
   * チャンネルへの参加と、GitHub・Claude Code のログイン（とログインの種類）を確かめない（呼びもしない）。
   */
  startupOnly?: boolean;
  /**
   * 打ち切りの合図（C5 の止める知らせ。#174）。立ったら、出ている問い合わせを待たずに届かなかったものとして扱い、新しい問い合わせを始めない
   * （呼ぶ側は合図を見て止まる）。HTTP の口が合図を見なくても待たない。
   */
  signal?: AbortSignal;
}

/** 合図が立ったら待たずに投げる HTTP の口。合図は本物の口にも渡す（fetch を打ち切る）。 */
function abortable(http: HttpClient, signal: AbortSignal): HttpClient {
  return {
    request(req) {
      if (signal.aborted) return Promise.reject(new Error("打ち切った"));
      let onAbort: (() => void) | undefined;
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error("打ち切った"));
        signal.addEventListener("abort", onAbort, { once: true });
      });
      return Promise.race([http.request({ ...req, signal }), aborted]).finally(() => {
        if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
      });
    },
  };
}

/** 設定を確かめる。lines の順は項目の表の順。 */
export async function runCheck(form: CheckForm, checkDeps: CheckDeps, options: CheckOptions = {}): Promise<CheckResult> {
  const deps: CheckDeps =
    options.signal === undefined
      ? checkDeps
      : { store: checkDeps.store, proc: checkDeps.proc, http: abortable(checkDeps.http, options.signal), realpath: (path) => checkDeps.realpath(path) };
  const startupOnly = options.startupOnly === true;
  const offline = options.offline;
  const lines: CheckLine[] = [];
  const pass = (item: string) => lines.push({ status: "通った", item, detail: "", fix: "" });
  const fail = (item: string, detail: string, fix: string) => lines.push({ status: "誤り", item, detail, fix });
  const note = (item: string, detail: string, fix: string) => lines.push({ status: "注意", item, detail, fix });
  const unreachable = (item: string, detail: string, fix: string) => lines.push({ status: "届かなかった", item, detail, fix });
  const names = ENV_NAMES[form];
  const initCommand = initCommandOf(form);
  const recheck = `ネットワークがつながってから、もう一度 ${checkCommand(form)} を走らせる`;
  const where = (name: string) => `${deps.store.dir}/${name}`;

  // git が無いとして誤りにしたら、git に依る作業フォルダは確かめず名指さない（cli.md C4 オフライン診断・C4-37）。
  let gitMissing = false;
  const checkVersion = async (command: string, fix: string): Promise<RunResult | undefined> => {
    const result = await runTool(deps.proc, command, ["--version"]);
    if (!("notFound" in result) && result.code === 0) return result;
    fail(command, `${command} --version の実行に失敗した`, fix);
    return undefined;
  };
  if (offline !== undefined) {
    if (Number(offline.nodeVersion.split(".")[0]) >= 22) pass("Node.js");
    else fail("Node.js", "22 以上が必要", "Node.js 22 以上をインストールする");
    if (await checkVersion("git", "git をインストールして PATH に追加する")) pass("git");
    else gitMissing = true;
    if (form === "pc") {
      if (await checkVersion("gh", "GitHub CLI をインストールして PATH に追加する")) pass("gh");
      if (await checkVersion("claude", "Claude Code をインストールして PATH に追加する")) pass("claude");
    }
  }
  // cloud deploy（起動の検査）は、設定を確かめた後に自分で wrangler の版とログインを確かめる（C5）。
  if (form === "cloud" && !startupOnly) {
    const min = MIN_WRANGLER.join(".");
    const fix = `npm view wrangler engines.node の要件を満たさなければ Node.js を更新し、npm install -g --engine-strict wrangler で wrangler ${min} 以上をインストールする。Node.js の切り替えで spin-slackbot が見つからない場合は、同じリビジョンを再インストールして診断を再実行する`;
    const result = await checkVersion("wrangler", fix);
    if (result !== undefined) {
      const version = parseWranglerVersion(`${result.stdout}\n${result.stderr}`);
      if (version !== undefined && supportedWranglerVersion(version)) pass("wrangler");
      else fail("wrangler", `${min} 以上が必要`, fix);
    }
  }

  // 1. 設定のファイル・読み方
  const readFile = async (name: string): Promise<{ text: string } | "missing" | { error: string }> => {
    try {
      const text = await deps.store.read(name);
      return text === undefined ? "missing" : { text };
    } catch (error) {
      return { error: (error as NodeJS.ErrnoException).code ?? errorText(error) };
    }
  };
  const envRead = await readFile(names.env);
  const chRead = await readFile(names.channels);
  const missing = [envRead === "missing" ? where(names.env) : undefined, chRead === "missing" ? where(names.channels) : undefined].filter(
    (p): p is string => p !== undefined,
  );
  if (missing.length > 0) fail("設定のファイル", `無い: ${missing.join("、")}`, `${initCommand} を走らせて雛形を作り、欄を書く`);
  else pass("設定のファイル");

  let env: EnvFile | undefined;
  let channels: ChannelsFile | undefined;
  let invalidClaudeArgs = false;
  const readErrors: string[] = [];
  if (envRead !== "missing") {
    if ("error" in envRead) readErrors.push(`${where(names.env)} を読めない（${envRead.error}）`);
    else {
      env = parseEnv(envRead.text);
      if (env.badLines.length > 0) readErrors.push(`${where(names.env)} の ${env.badLines.map((n) => `${n} 行目`).join("・")} に「=」が無い`);
    }
  }
  if (chRead !== "missing") {
    if ("error" in chRead) readErrors.push(`${where(names.channels)} を読めない（${chRead.error}）`);
    else {
      const parsed = parseChannels(chRead.text);
      if (!parsed.ok) readErrors.push(`${where(names.channels)} が ${parsed.reason}`);
      else {
        channels = parsed.file;
        if (isWrong(channels.auth)) readErrors.push(`${where(names.channels)} の auth（接続）が 1 つの値でない`);
        if (isWrong(channels.deniedUsers)) readErrors.push(`${where(names.channels)} の denied_users（拒否リスト）が並びでない`);
        if (Array.isArray(channels.deniedUsers) && channels.deniedUsers.some(isWrong)) {
          readErrors.push(`${where(names.channels)} の denied_users の値に 1 つの値でないものがある`);
        }
        if (isWrong(channels.allowedUsers)) readErrors.push(`${where(names.channels)} の allowed_users（許可リスト）が並びでない`);
        if (isWrong(channels.channels)) readErrors.push(`${where(names.channels)} の channels が並びでない`);
        else {
          for (const c of channels.channels) {
            if (c.wrongType) readErrors.push(`${where(names.channels)} の ${c.index} 番目のチャンネルが「名前: 値」の対応表でない`);
            for (const [k, v] of [["id", c.id], ["repo", c.repo], ["mode", c.mode], ["workdir", c.workdir]] as const) {
              if (isWrong(v)) readErrors.push(`${where(names.channels)} の ${c.index} 番目のチャンネルの ${k} が 1 つの値でない`);
            }
            if (c.claudeArgs !== undefined) {
              const local = form === "pc" && typeof c.mode === "string" && lower(trimSpace(c.mode)) === "local";
              const reason = !local ? "claude_args は mode: local のチャンネルにだけ指定できる"
                : "error" in c.claudeArgs ? c.claudeArgs.error : undefined;
              if (reason !== undefined) {
                invalidClaudeArgs = true;
                readErrors.push(`${where(names.channels)} の ${c.index} 番目のチャンネル: ${reason}`);
              }
            }
          }
        }
        if (Array.isArray(channels.allowedUsers) && channels.allowedUsers.some(isWrong)) {
          readErrors.push(`${where(names.channels)} の allowed_users の値に 1 つの値でないものがある`);
        }
      }
    }
  }
  if (envRead !== "missing" || chRead !== "missing") {
    if (readErrors.length > 0) fail("設定のファイルの読み方", readErrors.join("。"), "名指したファイル・行・欄を雛形の形に直す");
    else pass("設定のファイルの読み方");
  }

  const envValue = (name: string): string | undefined => {
    const v = env?.values.get(name);
    return v === undefined || v === "" ? undefined : v;
  };

  // 2. .env の項目
  if (env !== undefined) {
    if (offline !== undefined) {
      // トークンの形は C1 の読み方の後の値で、接頭辞（大文字小文字を区別する）の後ろに 1 文字以上続くかだけを見る。
      // 後ろの文字の種類は見ない（cli.md C4 オフライン診断・Q-S-070）。値は出さない（原則 P-1）。
      const checkToken = (name: string, prefix: string, fix: string): void => {
        const value = envValue(name);
        if (value !== undefined && value.startsWith(prefix) && value.length > prefix.length) pass(name);
        else fail(name, `${names.env} の ${name} が無いか空か、${prefix} で始まり後ろに 1 文字以上続く値でない`, fix);
      };
      checkToken("SLACK_BOT_TOKEN", "xoxb-", "Slack アプリの OAuth & Permissions で発行した xoxb- で始まる bot のトークンを入力する");
      if (form === "pc") {
        if (envValue("SLACK_APP_TOKEN")?.startsWith(ROTATED_APP_TOKEN) === true) {
          // 入れ替え（rotation）を有効にしたアプリのトークンは誤りにし、Q-S-072 の直し方を添える（Q-S-071・Q-S-072）。
          fail(
            "SLACK_APP_TOKEN",
            `${names.env} の SLACK_APP_TOKEN が、入れ替え（rotation）を有効にしたアプリのトークン（${ROTATED_APP_TOKEN} で始まる）`,
            "入れ替えを有効にする前に作った xapp- で始まるアプリのトークンがあれば、それを書く。無ければ、入れ替えを有効にしていない Slack のアプリを配る manifest からアプリを作り直し、bot のトークン（SLACK_BOT_TOKEN）とアプリのトークン（SLACK_APP_TOKEN）を書き直して、bot をチャンネルに招き直す",
          );
        } else checkToken("SLACK_APP_TOKEN", "xapp-", "Slack アプリの Basic Information の App-Level Tokens で発行した xapp- で始まるアプリのトークンを入力する");
      } else {
        checkToken("GITHUB_TOKEN", "github_pat_", "GitHub で発行した github_pat_ で始まる fine-grained personal access token を入力する");
        if (envValue("SLACK_SIGNING_SECRET") === undefined) {
          fail("SLACK_SIGNING_SECRET", `${names.env} の SLACK_SIGNING_SECRET が無いか空`, "Slack アプリの Basic Information にある Signing Secret を入力する");
        } else pass("SLACK_SIGNING_SECRET");
      }
    } else if (form === "pc") {
      const lack = ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"].filter((n) => envValue(n) === undefined);
      if (lack.length > 0) fail("Slack のトークン", `.env の ${lack.join("・")} が無いか空`, `.env の ${lack.join("・")} に値を書く`);
      else pass("Slack のトークン");
    } else {
      const lack = ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET"].filter((n) => envValue(n) === undefined);
      if (lack.length > 0) fail("Slack のトークンと署名の鍵", `${names.env} の ${lack.join("・")} が無いか空`, `${names.env} の ${lack.join("・")} に値を書く`);
      else pass("Slack のトークンと署名の鍵");
    }
    if (form === "cloud") {
      if (envValue("GITHUB_WEBHOOK_SECRET") === undefined) fail("GitHub の webhook の鍵", `${names.env} の GITHUB_WEBHOOK_SECRET が無いか空`, `${names.env} の GITHUB_WEBHOOK_SECRET に値を書く`);
      else pass("GitHub の webhook の鍵");
    }
  }

  // 3. channels.yml の項目
  const chList: ChannelEntry[] | undefined = channels !== undefined && Array.isArray(channels.channels) ? channels.channels.filter((c) => !c.wrongType) : undefined;
  const str = (f: Field): string | undefined => (typeof f === "string" && f !== "" ? f : undefined);
  const label = (c: ChannelEntry): string => {
    const id = str(c.id);
    return offline === undefined && id !== undefined ? `チャンネル ${id}（${c.index} 番目）` : `${c.index} 番目のチャンネル`;
  };
  if (channels !== undefined && Array.isArray(channels.channels)) {
    if (channels.channels.length === 0) fail("チャンネルの数", `${names.channels} にチャンネルが 1 つも無い`, `${names.channels} の channels に、チャンネルの ID と作業のリポジトリを書いた設定を足す`);
    else pass("チャンネルの数");
  }
  if (form === "pc" && env !== undefined) {
    if (!validTimeLimit(envValue("TIME_LIMIT_MINUTES"))) {
      fail("時間の上限", ".env の TIME_LIMIT_MINUTES が無いか、1 以上 1440 以下の整数（半角数字だけ）でない", ".env の TIME_LIMIT_MINUTES に分の数を書く（例: TIME_LIMIT_MINUTES=30）");
    } else pass("時間の上限");
  }
  if (channels !== undefined && !isWrong(channels.allowedUsers)) {
    const au = channels.allowedUsers;
    if (au === undefined || au.length === 0) fail("許可リスト", `${names.channels} の allowed_users が書いていないか空`, "allowed_users に依頼できる人のメンバー ID を並びで書く（例: [U0123456789]）");
    else {
      const bad = au.filter((v): v is string | undefined => !isWrong(v)).filter((v) => v === undefined || v === "" || v.startsWith("@") || SPACE.test(v));
      // 表の誤りの条件のほかに形（先頭の文字）を見ない。オフライン診断でも同じ（cli.md C4 オフライン診断・Q-S-070）。
      if (bad.length > 0) fail("許可リスト", `${names.channels} の allowed_users に、空の値か、@ で始まるか空白を含む値（名前の書き間違い）がある`, "名前ではなくメンバー ID を書く");
      else pass("許可リスト");
    }
  }
  const everyone = channels !== undefined && Array.isArray(channels.allowedUsers) && allowsEveryone(channels.allowedUsers.filter((u) => typeof u === "string"));
  const apiAuth = channels?.auth === API_AUTH;
  if (channels !== undefined && !isWrong(channels.auth) && channels.auth !== undefined) {
    if (apiAuth) pass("接続");
    else fail("接続", `${names.channels} の auth が ${API_AUTH} でない`, `API キーで接続するなら auth: ${API_AUTH} と書き、ログインで接続するなら auth の値を消す`);
    if (apiAuth && form === "pc" && env !== undefined) {
      if (envValue(API_KEY_ENV) === undefined) fail("API キー", `.env の ${API_KEY_ENV} が無いか空`, `.env の ${API_KEY_ENV} に API キーを書く`);
      else pass("API キー");
    }
  }
  if (form === "pc" && channels?.maxParallel !== undefined) {
    if (isMaxParallel(channels.maxParallel)) pass("同時に動かす数");
    else fail("同時に動かす数", `${names.channels} の max_parallel が 1 以上 999 以下の整数でない`, "同時に動かす数を整数で書く（例: max_parallel: 3）");
  }
  if (channels !== undefined && Array.isArray(channels.deniedUsers)) {
    const denied = channels.deniedUsers.filter((v): v is string | undefined => !isWrong(v));
    const allowed = new Set((Array.isArray(channels.allowedUsers) ? channels.allowedUsers : []).filter((v) => typeof v === "string").map(lower));
    const both = denied.filter((v): v is string => typeof v === "string" && allowed.has(lower(v)));
    if (denied.includes(EVERYONE)) {
      fail("拒否リスト", `${names.channels} の denied_users に "*" がある`, "全員を拒否する指定は無い。denied_users から \"*\" を消し、依頼を受けない人のメンバー ID を書く");
    } else if (denied.some((v) => v === undefined || v === "" || v.startsWith("@") || SPACE.test(v))) {
      fail("拒否リスト", `${names.channels} の denied_users に、空の値か、@ で始まるか空白を含む値（名前の書き間違い）がある`, "名前ではなくメンバー ID を書く");
    } else if (both.length > 0) {
      note("拒否リスト", `${offline === undefined ? both.join("・") : `${both.length} 人`} が許可リストと拒否リストの両方にある。拒否を優先し、依頼を受けない`, "どちらか片方から消す");
    } else pass("拒否リスト");
  }
  if (everyone) {
    const unmet: string[] = [];
    const fixes: string[] = [];
    const require = (met: boolean, detail: string, fix: string): void => {
      if (met) return;
      unmet.push(detail);
      fixes.push(fix);
    };
    require(apiAuth, `${names.channels} に auth: ${API_AUTH} が無い`, `auth: ${API_AUTH} を書く`);
    for (const c of chList ?? []) {
      require(c.routineApprovers === undefined, `${label(c)} が、保存した人の契約とコネクタで動く Routines で起動する`, `${label(c)} の routine_approvers を消す`);
    }
    if (form === "pc") {
      for (const c of chList ?? []) {
        const mode = str(c.mode);
        if (mode !== undefined && lower(trimSpace(mode)) === "cloud") {
          require(false, `${label(c)} の mode が cloud`, `${label(c)} の mode を local にする`);
          continue;
        }
        if (c.claudeArgs !== undefined && "error" in c.claudeArgs) continue;
        const args = c.claudeArgs ?? [];
        const permission = claudeArgumentValue(args, "--permission-mode");
        require(
          permission !== undefined && permission !== "bypassPermissions",
          `${label(c)} の権限モードが bypassPermissions（claude_args で省略したときも同じ）`,
          `${label(c)} の claude_args に bypassPermissions でない権限モードを書く（例: --permission-mode, dontAsk）`,
        );
        require(
          claudeArgumentValue(args, "--max-budget-usd") !== undefined,
          `${label(c)} の claude_args に --max-budget-usd が無い`,
          `${label(c)} の claude_args に 1 件の依頼の費用の上限を書く（例: --max-budget-usd, "5"）`,
        );
      }
    }
    if (unmet.length > 0) fail("全員の許可", `許可リストの "*" を使う条件を満たさない: ${unmet.join("。")}`, `${fixes.join("。")}。または "*" を消してメンバー ID を並べる`);
    else pass("全員の許可");
  }
  if (chList !== undefined) {
    // チャンネルの ID
    const idErrors: string[] = [];
    const seen = new Map<string, number>();
    for (const c of chList) {
      if (isWrong(c.id)) continue;
      const id = str(c.id);
      if (id === undefined) idErrors.push(`${c.index} 番目のチャンネルの id が書いていない`);
      else if (id.startsWith("#") || SPACE.test(id)) idErrors.push(`${c.index} 番目のチャンネルの id が # で始まるか空白を含む（チャンネルの名前の書き間違い）`);
      else {
        const key = lower(id);
        const first = seen.get(key);
        if (first !== undefined) {
          idErrors.push(offline === undefined
            ? `チャンネルの ID ${id} が 2 回ある（${first} 番目と ${c.index} 番目）`
            : `${first} 番目と ${c.index} 番目に同じチャンネル ID がある`);
        } else seen.set(key, c.index);
      }
    }
    if (idErrors.length > 0) fail("チャンネルの ID", idErrors.join("。"), "チャンネルごとに、名前ではなくチャンネルの ID を 1 回ずつ書く");
    else if (chList.length > 0) pass("チャンネルの ID");

    // 作業のリポジトリ
    const repoErrors: string[] = [];
    for (const c of chList) {
      if (isWrong(c.repo)) continue;
      const repo = str(c.repo);
      if (repo === undefined) repoErrors.push(`${label(c)} の repo が書いていない`);
      else if (!validRepo(repo)) repoErrors.push(`${label(c)} の repo が owner/name の形でない`);
    }
    if (repoErrors.length > 0) fail("作業のリポジトリ", repoErrors.join("。"), "repo に owner/name の形で書く（例: octo-org/octo-repo）");
    else if (chList.length > 0) pass("作業のリポジトリ");

    if (form === "pc") {
      const modeErrors: string[] = [];
      for (const c of chList) {
        if (isWrong(c.mode)) continue;
        const mode = str(c.mode);
        if (mode === undefined) modeErrors.push(`${label(c)} の mode（実行の方法）が書いていない`);
        else if (lower(trimSpace(mode)) !== "cloud" && lower(trimSpace(mode)) !== "local") modeErrors.push(`${label(c)} の mode が cloud・local のどちらでもない`);
      }
      if (modeErrors.length > 0) fail("実行の方法", modeErrors.join("。"), "mode に cloud か local を書く");
      else if (chList.length > 0) pass("実行の方法");
    } else {
      const written = chList.filter((c) => c.mode !== undefined || c.workdir !== undefined);
      if (written.length > 0) {
        fail("実行の方法と作業フォルダ", `${written.map(label).join("・")} に mode か workdir が書いてある`, "クラウドの形の channels.yml から mode と workdir を消す");
      } else if (chList.length > 0) pass("実行の方法と作業フォルダ");
    }
  }

  const routineChannels = (chList ?? []).filter((c) => c.routineApprovers !== undefined);
  if (chList !== undefined && env !== undefined && routineChannels.length > 0) {
    const allowed = Array.isArray(channels?.allowedUsers) ? channels.allowedUsers.map((u) => (typeof u === "string" ? lower(trimSpace(u)) : "")) : [];
    const repoOf = (c: ChannelEntry): string => (typeof c.repo === "string" ? lower(trimSpace(c.repo)) : "");
    const errs: string[] = [];
    if (form === "pc") errs.push("routine_approvers はクラウドの形だけで使える");
    for (const c of routineChannels) {
      const approvers = c.routineApprovers;
      if (!Array.isArray(approvers)) errs.push(`${label(c)} の routine_approvers がメンバー ID の並びでない（登録を許可しないなら [] と書く）`);
      else if (!approvers.every((a) => typeof a === "string" && allowed.includes(lower(trimSpace(a))))) errs.push(`${label(c)} の routine_approvers に、allowed_users に無い値がある`);
    }
    const repo = repoOf(routineChannels[0]!);
    if (routineChannels.some((c) => repoOf(c) !== repo)) errs.push("Routines を使うチャンネルの作業のリポジトリが 2 つ以上ある");
    if (chList.some((c) => c.routineApprovers === undefined && repoOf(c) === repo)) errs.push("Routines と GitHub Actions のチャンネルが、同じ作業のリポジトリを使っている");
    for (const name of ROUTINE_URL_NAMES) if (!ROUTINE_FIRE_URL.test(envValue(name) ?? "")) errs.push(`${names.env} の ${name} が Routine の起動の URL でない`);
    for (const name of ROUTINE_TOKEN_NAMES) if (!/^[\x21-\x7e]+$/.test(envValue(name) ?? "")) errs.push(`${names.env} の ${name} が無いか空か、空白か全角の文字を含む`);
    if (envValue(ROUTINE_URL_NAMES[0]) !== undefined && envValue(ROUTINE_URL_NAMES[0]) === envValue(ROUTINE_URL_NAMES[1])) errs.push("参照用と書き込み用に同じ Routine を設定している");
    if (errs.length > 0) fail("Routines の設定", errs.join("。"), "README の「Routines で起動する」のとおりに、routine_approvers と 4 つの欄を書く");
    else pass("Routines の設定");
  }

  // 4. 作業フォルダ・同じ作業フォルダ（PC）
  if (form === "pc" && chList !== undefined && chList.length > 0) {
    const wdErrors: string[] = [];
    const resolved: { c: ChannelEntry; real: string }[] = [];
    for (const c of chList) {
      if (isWrong(c.workdir)) continue;
      const wd = str(c.workdir);
      if (wd === undefined) {
        wdErrors.push(`${label(c)} の workdir（作業フォルダ）が書いていない`);
        continue;
      }
      if (!isAbsolute(wd)) {
        wdErrors.push(`${label(c)} の workdir が絶対パスでない`);
        continue;
      }
      let real: string;
      try {
        real = await deps.realpath(wd);
      } catch {
        resolved.push({ c, real: resolve(wd).replace(/\/+$/, "") || "/" });
        wdErrors.push(`${label(c)} の workdir のフォルダが無い`);
        continue;
      }
      resolved.push({ c, real });
      if (gitMissing) continue; // git に依る作業フォルダは確かめない（下で項目ごと出さない）
      const top = await runTool(deps.proc, "git", ["-C", wd, "rev-parse", "--show-toplevel"]);
      if ("notFound" in top) {
        const detail = offline === undefined ? `（${top.notFound}）` : "";
        wdErrors.push(`${label(c)} の workdir を確かめる git を走らせられない${detail}`);
        continue;
      }
      let topReal: string | undefined;
      if (top.code === 0) {
        try {
          topReal = await deps.realpath(trimSpace(top.stdout));
        } catch {
          topReal = undefined;
        }
      }
      if (top.code !== 0 || topReal !== real) {
        wdErrors.push(`${label(c)} の workdir が git のリポジトリの根（clone したフォルダ）でない`);
        continue;
      }
      const repo = str(c.repo);
      const origin = await runTool(deps.proc, "git", ["-C", wd, "remote", "get-url", "origin"]);
      if ("notFound" in origin || origin.code !== 0) {
        wdErrors.push(`${label(c)} の workdir に remote の origin が無い`);
        continue;
      }
      if (repo === undefined || !validRepo(repo)) continue; // 作業のリポジトリの項目が名指す
      const remote = parseRemote(origin.stdout);
      if (remote === undefined || remote.host !== "github.com" || lower(remote.path) !== lower(repo)) {
        const target = offline === undefined ? `github.com の ${repo}` : "repo で指定した GitHub リポジトリ";
        wdErrors.push(`${label(c)} の workdir の origin が ${target} を指していない（別のリポジトリの clone）`);
      }
    }
    // git が無い（オフライン診断で git を誤りにした）ときは、作業フォルダの項目を確かめず、重ねて名指さない（cli.md C4 オフライン診断・C4-37）。
    if (!gitMissing) {
      if (wdErrors.length > 0) fail("作業フォルダ", wdErrors.join("。"), "workdir に、作業のリポジトリを github.com から clone したフォルダの絶対パスを書く");
      else pass("作業フォルダ");
    }

    const byPath = new Map<string, ChannelEntry[]>();
    for (const r of resolved) byPath.set(r.real, [...(byPath.get(r.real) ?? []), r.c]);
    const dup = [...byPath.values()].filter((cs) => cs.length > 1);
    if (dup.length > 0) fail("同じ作業フォルダ", dup.map((cs) => `${cs.map(label).join("と")} が同じ作業フォルダを指す`).join("。"), "チャンネルごとに別の作業フォルダを書く");
    else pass("同じ作業フォルダ");
  }

  if (offline !== undefined || (startupOnly && lines.some((line) => line.status === "誤り"))) {
    return { lines, ok: allPassed(lines) };
  }

  // 5. Slack への接続・チャンネルへの参加
  const botToken = envValue("SLACK_BOT_TOKEN");
  let botAuth: SlackCall | undefined;
  if (env !== undefined && !invalidClaudeArgs) {
    const tokens: { name: string; token: string; method: string }[] = [];
    if (botToken !== undefined) tokens.push({ name: "SLACK_BOT_TOKEN", token: botToken, method: "auth.test" });
    const appToken = envValue("SLACK_APP_TOKEN");
    if (form === "pc" && appToken !== undefined) tokens.push({ name: "SLACK_APP_TOKEN", token: appToken, method: "apps.connections.open" });
    if (tokens.length > 0) {
      const rejected: string[] = [];
      const unreached: string[] = [];
      for (const t of tokens) {
        const r = await slackCall(deps.http, t.method, t.token);
        if (t.name === "SLACK_BOT_TOKEN") botAuth = r;
        if (r.kind === "rejected" || r.kind === "error") rejected.push(`${t.name} を Slack が受け付けない（${r.error}）`);
        else if (r.kind === "unreachable") unreached.push(`${t.name}: ${r.why}`);
      }
      if (rejected.length > 0) fail("Slack への接続", rejected.join("。"), `Slack のアプリの画面でトークンを取り直して ${names.env} に書く`);
      else if (unreached.length > 0) unreachable("Slack への接続", unreached.join("。"), recheck);
      else pass("Slack への接続");
    }
  }
  if (everyone && botToken !== undefined && botAuth?.kind === "ok") {
    const r = await slackCall(deps.http, "users.info", botToken, { user: String(botAuth.data.user_id ?? "") });
    if (r.kind === "ok") pass("Slack のメンバーの確認");
    else if (r.kind === "unreachable") unreachable("Slack のメンバーの確認", r.why, recheck);
    else fail("Slack のメンバーの確認", `users.info を呼べない（${r.error}）`, "Slack のアプリの「OAuth & Permissions」の Bot Token Scopes に users:read を足し、アプリをワークスペースに入れ直す");
  }
  if (!startupOnly && env !== undefined && chList !== undefined && chList.length > 0 && botToken !== undefined && botAuth !== undefined && botAuth.kind !== "rejected" && botAuth.kind !== "error") {
    const botName = botAuth.kind === "ok" && typeof botAuth.data.user === "string" ? botAuth.data.user : "bot の名前";
    const notJoined: string[] = [];
    const errs: string[] = [];
    const unreached: string[] = [];
    for (const c of chList) {
      const id = str(c.id);
      if (id === undefined || id.startsWith("#") || SPACE.test(id)) continue; // チャンネルの ID の項目が名指す
      if (botAuth.kind === "unreachable") {
        unreached.push(`チャンネル ${id}`);
        continue;
      }
      const r = await slackCall(deps.http, "conversations.info", botToken, { channel: id });
      if (r.kind === "ok") {
        const channel = r.data.channel as Record<string, unknown> | undefined;
        if (channel?.is_member !== true) notJoined.push(`チャンネル ${id}`);
      } else if (r.kind === "unreachable") unreached.push(`チャンネル ${id}`);
      else if (r.error === "channel_not_found") notJoined.push(`チャンネル ${id}（見つからない——bot が加わっていない非公開のチャンネルか、ID の誤り）`);
      else errs.push(`チャンネル ${id} を確かめられない（${r.error}）`);
    }
    if (notJoined.length > 0 || errs.length > 0) {
      const detail = [notJoined.length > 0 ? `bot が加わっていない: ${notJoined.join("、")}` : "", ...errs].filter((s) => s !== "").join("。");
      fail("チャンネルへの参加", detail, `Slack でそのチャンネルを開き、メッセージ欄に /invite @${botName} と送って bot を招く（チャンネルの詳細の「インテグレーション」→「アプリを追加する」でもよい）`);
    } else if (unreached.length > 0) unreachable("チャンネルへの参加", `Slack に届かず確かめられなかった: ${unreached.join("、")}`, recheck);
    else pass("チャンネルへの参加");
  }

  // 6. GitHub のログイン・Claude Code のログイン（PC）。起動の検査の項目でない。
  if (form === "pc" && !startupOnly) {
    const status = await runTool(deps.proc, "gh", ["auth", "status", "--active", "--hostname", "github.com"]);
    if ("notFound" in status) fail("GitHub のログイン", `gh を走らせられない（${status.notFound}）`, "gh（GitHub CLI）を入れ、gh auth login でログインする");
    else if (status.code !== 0 && GH_UNREACHABLE.test(status.stderr)) unreachable("GitHub のログイン", "GitHub に届かず、ログインを確かめられなかった", recheck);
    else if (status.code !== 0) fail("GitHub のログイン", "gh にログインしていない", "端末で gh auth login を走らせ、GitHub にログインする");
    else if (chList === undefined) pass("GitHub のログイン");
    else {
      const repoErr: string[] = [];
      const repoUnreached: string[] = [];
      const done = new Set<string>();
      for (const c of chList) {
        const repo = str(c.repo);
        if (repo === undefined || !validRepo(repo) || done.has(lower(repo))) continue;
        done.add(lower(repo));
        const r = await runTool(deps.proc, "gh", ["repo", "view", repo, "--json", "name"]);
        if ("notFound" in r) repoErr.push(`${label(c)} の作業のリポジトリ ${repo} を確かめられない（${r.notFound}）`);
        else if (r.code === 0) continue;
        else if (GH_UNREACHABLE.test(r.stderr)) repoUnreached.push(repo);
        else repoErr.push(`${label(c)} の作業のリポジトリ ${repo} を gh のログインで読めない`);
      }
      if (repoErr.length > 0) fail("GitHub のログイン", repoErr.join("。"), "そのリポジトリを読める GitHub のアカウントで gh auth login し直すか、repo を直す");
      else if (repoUnreached.length > 0) unreachable("GitHub のログイン", `GitHub に届かず確かめられなかった: ${repoUnreached.join("、")}`, recheck);
      else pass("GitHub のログイン");
    }

    const usesCloud = (chList ?? []).some((c) => {
      const mode = str(c.mode);
      return mode !== undefined && lower(trimSpace(mode)) === "cloud";
    });
    const claude = await runTool(deps.proc, "claude", ["auth", "status", "--json"]);
    let loggedIn = false;
    let authMethod: string | undefined;
    if ("notFound" in claude) fail("Claude Code のログイン", `claude を走らせられない（${claude.notFound}）`, "Claude Code を入れ、claude auth login でログインする");
    else if (!apiAuth || usesCloud) {
      let data: Record<string, unknown> | undefined;
      try {
        data = JSON.parse(claude.stdout) as Record<string, unknown>;
      } catch {
        data = undefined;
      }
      if (data?.loggedIn === true) {
        loggedIn = true;
        authMethod = typeof data.authMethod === "string" ? data.authMethod : undefined;
        pass("Claude Code のログイン");
      } else if (data === undefined) fail("Claude Code のログイン", "claude auth status の結果が読めない", "端末で claude auth status を走らせて確かめ、claude auth login でログインする");
      else fail("Claude Code のログイン", "claude にログインしていない", "端末で claude auth login を走らせてログインする");
    }
    if (chList !== undefined && loggedIn) {
      const cloudChannels = chList.filter((c) => {
        const m = str(c.mode);
        return m !== undefined && lower(trimSpace(m)) === "cloud";
      });
      if (cloudChannels.length > 0 && authMethod !== "claude.ai") {
        fail(
          "Claude Code のログインの種類",
          `実行の方法が cloud の ${cloudChannels.map(label).join("・")} があるのに、claude が claude.ai のアカウントでログインしていない（${authMethod ?? "種類が分からない"}）`,
          "端末で claude auth login を走らせ、claude.ai のアカウントでログインし直す",
        );
      } else pass("Claude Code のログインの種類");
    }
  }

  // 7. GitHub のトークン（クラウドの形）
  if (form === "cloud" && env !== undefined) {
    const token = envValue("GITHUB_TOKEN");
    if (token === undefined) fail("GitHub のトークン", `${names.env} の GITHUB_TOKEN が無いか空`, `${names.env} の GITHUB_TOKEN に、作業のリポジトリの Issues を読み書きできる個人のアクセストークンを書く`);
    else if (chList !== undefined) {
      const errs: string[] = [];
      const unreached: string[] = [];
      const done = new Set<string>();
      for (const c of chList) {
        const repo = str(c.repo);
        if (repo === undefined || !validRepo(repo) || done.has(lower(repo))) continue;
        done.add(lower(repo));
        const r = await githubTokenCheck(deps.http, token, repo);
        if (r === "ok") continue;
        if (r.kind === "unreachable") unreached.push(`${repo}（${r.why}）`);
        else errs.push(`${label(c)} の作業のリポジトリ ${repo} の課題を${r.what}`);
      }
      if (errs.length > 0) fail("GitHub のトークン", errs.join("。"), "作業のリポジトリの Issues を読み書きできる（Read and write）個人のアクセストークンを作り直して GITHUB_TOKEN に書く");
      else if (unreached.length > 0) unreachable("GitHub のトークン", `GitHub に届かず確かめられなかった: ${unreached.join("、")}`, recheck);
      else pass("GitHub のトークン");
      const routineRepo = routineChannels.map((c) => str(c.repo)).find((r) => r !== undefined && validRepo(r));
      if (routineRepo !== undefined) {
        const visibility = await repoVisibility(deps.http, token, routineRepo);
        if (visibility === "private") pass("Routines のリポジトリ");
        else if (visibility === "public") fail("Routines のリポジトリ", `${routineRepo} が公開されている`, "非公開のリポジトリを作り、repo に書く");
        else unreachable("Routines のリポジトリ", `${routineRepo} が非公開か確かめられなかった`, recheck);
      }
    }
  }

  return { lines, ok: allPassed(lines) };
}

function allPassed(lines: readonly CheckLine[]): boolean {
  return lines.every((l) => l.status === "通った" || l.status === "注意");
}

async function repoVisibility(http: HttpClient, token: string, repo: string): Promise<"private" | "public" | "unknown"> {
  try {
    const res = await http.request({
      method: "GET",
      url: `https://api.github.com/repos/${repo}`,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "slackbot-check" },
    });
    const isPrivate = res.status === 200 ? (JSON.parse(res.body) as { private?: unknown }).private : undefined;
    return isPrivate === true ? "private" : isPrivate === false ? "public" : "unknown";
  } catch {
    return "unknown";
  }
}

type GithubCheck = "ok" | { kind: "unreachable"; why: string } | { kind: "denied"; what: string };

/**
 * GitHub のトークンが作業のリポジトリの課題を読み書きできるか。
 * 読む: GET /repos/{owner}/{name}/issues。書く: 題の無い本文で POST /repos/{owner}/{name}/issues し、
 * 422（権限はあり、中身が足りない）なら書ける、401・403・404・410 なら書けないとする（課題は作られない。Q-D-002 の A）。
 */
async function githubTokenCheck(http: HttpClient, token: string, repo: string): Promise<GithubCheck> {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "slackbot-check",
  };
  const base = `https://api.github.com/repos/${repo}`;
  let read: HttpResponse;
  try {
    read = await http.request({ method: "GET", url: `${base}/issues?per_page=1`, headers });
  } catch {
    return { kind: "unreachable", why: "通信に失敗した" }; // 誤りの文は出さない（トークンの値が入りうる。P-1）
  }
  if (read.status >= 500 || read.status === 429) return { kind: "unreachable", why: `HTTP ${read.status}` };
  if (read.status === 401) return { kind: "denied", what: "読めない（トークンを GitHub が拒んだ）" };
  if (read.status !== 200) return { kind: "denied", what: `読めない（HTTP ${read.status}）` };
  let write: HttpResponse;
  try {
    write = await http.request({ method: "POST", url: `${base}/issues`, headers: { ...headers, "Content-Type": "application/json" }, body: "{}" });
  } catch {
    return { kind: "unreachable", why: "通信に失敗した" }; // 誤りの文は出さない（トークンの値が入りうる。P-1）
  }
  if (write.status === 422) return "ok";
  if (write.status >= 500 || write.status === 429) return { kind: "unreachable", why: `HTTP ${write.status}` };
  if (write.status === 410) return { kind: "denied", what: "書けない（リポジトリの課題が切ってある）" };
  return { kind: "denied", what: `書けない（HTTP ${write.status}）` };
}

/** その形の設定の雛形を作るコマンド（cli.md C4 境界値。Q-S-018）。 */
function initCommandOf(form: CheckForm): string {
  return form === "cloud" ? "spin-slackbot init --cloud" : "spin-slackbot init";
}

/** その形の設定を確かめるコマンド（cli.md C4 入出力。Q-S-018）。 */
function checkCommand(form: CheckForm): string {
  return form === "cloud" ? "spin-slackbot check --cloud" : "spin-slackbot check";
}

/** 結果を出す文にする。設定のファイルが無ければ、末尾も check の代わりに init を案内する（cli.md 共通「設定の検査の項目」・C4 境界値）。 */
export function formatResult(result: CheckResult, form: CheckForm, offline = false): string {
  const out = result.lines.map(formatLine);
  if (offline) out.push(`認証・疎通は未確認。外部サービスとの接続を確認するには ${checkCommand(form)} を実行する。`);
  const noFile = result.lines.some((l) => l.item === "設定のファイル" && l.status !== "通った");
  const passed = offline ? "ローカルの診断項目はすべて通過しました。" : "全部の項目が通った。";
  out.push(
    result.ok
      ? (result.lines.some((l) => l.status === "注意") ? "通らなかった項目は無い（注意がある）。" : passed)
      : noFile
        ? `設定のファイルが無い。まず ${initCommandOf(form)} を走らせて雛形を作り、欄を書く。`
        : `通らなかった項目がある。直してから、もう一度 ${checkCommand(form)}${offline ? " --offline" : ""} を走らせる。`,
  );
  return `${out.join("\n")}\n`;
}

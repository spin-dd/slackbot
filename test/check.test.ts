import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { HttpClient, HttpRequest, HttpResponse } from "../src/check.js";
import { main } from "../src/cli.js";
import type { RunResult } from "../src/deps.js";
import { FakeProcessRunner, type RecordedRun } from "./fakes.js";

// ---- 偽の世界（Slack・GitHub・gh・claude・git）----

/** 出力に出てはならない値（原則 P-1）。 */
const SECRETS = ["xoxb-secret-bot", "xapp-secret-app", "xoxb-cloud-secret", "sign-secret-value", "ghp-secret-token", "hook-secret-value"];

interface World {
  /** Slack の bot のトークン・アプリのトークンへの応え。down は通信の失敗。 */
  slack: "ok" | "rejected" | "down" | "5xx" | "throwsWithToken";
  /** bot が加わっているチャンネルの ID。 */
  members: Set<string>;
  /** Slack が channel_not_found を返すチャンネルの ID。 */
  unknownChannels: Set<string>;
  ghLoggedIn: boolean;
  /** gh のログインで読めるリポジトリ（小文字）。 */
  ghReadable: Set<string>;
  claude: { loggedIn: boolean; authMethod?: string } | "missing";
  /** git の clone の根 → origin の URL。 */
  git: Map<string, string>;
  /** クラウドの形の GitHub のトークンで、課題を読めるか・書けるか。 */
  token: { read: boolean; write: boolean };
  /** GitHub の口が、本物の fetch のようにトークンの値を含む文を投げる HTTP の方法。 */
  githubThrowsWithToken: Set<string>;
  /** gh に、使っていない別のアカウント（トークンが切れている）もログインしている。 */
  ghStaleOtherAccount: boolean;
  /** gh が GitHub に届かない（本物の gh の通信の失敗の文で 1 で終わる）。"repo" は repo view だけが届かない。 */
  ghDown: boolean | "repo";
  wranglerVersion?: string;
  /** 走らせられない（ENOENT で投げる）コマンド。 */
  missing: Set<string>;
  /** `--version` が 0 以外で終わるコマンド。 */
  versionFails: Set<string>;
  /** オフライン診断に渡す Node.js の版。 */
  nodeVersion: string;
  /** bot のトークンに users:read の権限があるか。 */
  usersRead: boolean;
  /** 作られた課題とコメントの数（増えてはならない）。 */
  created: number;
}

function newWorld(): World {
  return {
    slack: "ok",
    members: new Set(["C0000000001", "C0000000002"]),
    unknownChannels: new Set(),
    ghLoggedIn: true,
    ghReadable: new Set(["octo/one", "octo/two"]),
    claude: { loggedIn: true, authMethod: "claude.ai" },
    git: new Map([
      ["/work/one", "git@github.com:octo/one.git"],
      ["/work/two", "https://github.com/Octo/Two"],
    ]),
    token: { read: true, write: true },
    githubThrowsWithToken: new Set(),
    ghStaleOtherAccount: false,
    ghDown: false,
    missing: new Set(),
    versionFails: new Set(),
    wranglerVersion: "4.74.0",
    nodeVersion: "22.12.0",
    usersRead: true,
    created: 0,
  };
}

class FakeHttp implements HttpClient {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly world: World) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    const w = this.world;
    const json = (status: number, body: unknown): HttpResponse => ({ status, body: JSON.stringify(body) });
    if (req.url.startsWith("https://slack.com/api/")) {
      if (w.slack === "down") throw new Error("fetch failed");
      // 本物の fetch はヘッダに置けない文字のトークンで、値を含む文を投げる（Headers.append: "Bearer …" is an invalid header value.）
      if (w.slack === "throwsWithToken") throw new TypeError(`Headers.append: "${req.headers.Authorization}" is an invalid header value.`);
      if (w.slack === "5xx") return { status: 503, body: "Service Unavailable" };
      const method = req.url.slice("https://slack.com/api/".length);
      if (w.slack === "rejected") return json(200, { ok: false, error: "invalid_auth" });
      if (method === "auth.test") return json(200, { ok: true, user: "mybot", user_id: "UBOT" });
      if (method === "apps.connections.open") return json(200, { ok: true, url: "wss://example" });
      if (method === "users.info") return json(200, w.usersRead ? { ok: true, user: { id: "UBOT" } } : { ok: false, error: "missing_scope" });
      if (method === "conversations.info") {
        const channel = new URLSearchParams(req.body ?? "").get("channel") ?? "";
        if (!channel.startsWith("C") || w.unknownChannels.has(channel)) return json(200, { ok: false, error: "channel_not_found" });
        return json(200, { ok: true, channel: { id: channel, is_member: w.members.has(channel) } });
      }
      if (method.startsWith("chat.")) w.created++;
      return json(200, { ok: false, error: "unknown_method" });
    }
    if (w.githubThrowsWithToken.has(req.method) && req.url.startsWith("https://api.github.com/")) {
      throw new TypeError(`Headers.append: "${req.headers.Authorization}" is an invalid header value.`);
    }
    const m = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/issues(?:\?.*)?$/.exec(req.url);
    if (m) {
      if (req.method === "GET") return w.token.read ? json(200, []) : json(404, { message: "Not Found" });
      const body = JSON.parse(req.body ?? "{}") as { title?: string };
      if (!w.token.write) return json(403, { message: "Resource not accessible by personal access token" });
      if (body.title === undefined) return json(422, { message: "Validation Failed" });
      w.created++;
      return json(201, { number: 1 });
    }
    return json(404, {});
  }
}

function fakeProc(world: World): FakeProcessRunner {
  return new FakeProcessRunner((call: RecordedRun): RunResult => {
    const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: "" });
    const ng = (stderr: string, code = 1): RunResult => ({ code, stdout: "", stderr });
    const a = call.args;
    if (world.missing.has(call.command)) throw Object.assign(new Error(`spawn ${call.command} ENOENT`), { code: "ENOENT" });
    if (a.length === 1 && a[0] === "--version" && world.versionFails.has(call.command)) return ng(`${call.command}: broken`, 1);
    if (a.length === 1 && a[0] === "--version") {
      if (call.command === "wrangler" && world.wranglerVersion !== undefined) return ok(world.wranglerVersion);
      if (call.command === "git" || call.command === "gh") return ok("2.0.0");
      if (call.command === "claude" && world.claude !== "missing") return ok("2.1.0");
    }
    if (call.command === "gh") {
      if (world.ghDown === true || (world.ghDown === "repo" && a[0] === "repo")) return ng("error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com");
      if (a[0] === "auth" && a[1] === "status") {
        if (!world.ghLoggedIn) return ng("You are not logged into any GitHub hosts. To log in, run: gh auth login");
        // 本物の gh は --active が無いと、そのホストのどれかのアカウントに問題があれば 1 で終わる
        if (world.ghStaleOtherAccount && !a.includes("--active")) return ng("X Failed to log in to github.com account old-account (default)\n  - The token in default is invalid.");
        return ok("");
      }
      if (a[0] === "repo" && a[1] === "view") {
        if (!world.ghLoggedIn) return ng("not logged in");
        return world.ghReadable.has(String(a[2]).toLowerCase()) ? ok('{"name":"x"}') : ng("GraphQL: Could not resolve to a Repository");
      }
    }
    if (call.command === "claude") {
      if (world.claude === "missing") throw Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" });
      return ok(JSON.stringify(world.claude));
    }
    if (call.command === "git" && a[0] === "-C") {
      const dir = String(a[1]);
      const url = world.git.get(dir);
      if (url === undefined) return ng("fatal: not a git repository", 128);
      if (a[2] === "rev-parse") return ok(`${dir}\n`);
      if (a[2] === "remote") return ok(`${url}\n`);
    }
    return ng(`偽物が知らない呼び出し: ${call.command} ${a.join(" ")}`, 127);
  });
}

// ---- 設定のファイル ----

const PC_ENV = "SLACK_BOT_TOKEN=xoxb-secret-bot\nSLACK_APP_TOKEN=xapp-secret-app\nTIME_LIMIT_MINUTES=30\n";
const PC_CHANNELS = `allowed_users: [U0123456789]
channels:
  - id: C0000000001
    repo: octo/one
    mode: local
    workdir: /work/one
  - id: C0000000002
    repo: octo/two
    mode: cloud
    workdir: /work/two
`;
const CLOUD_ENV = "SLACK_BOT_TOKEN=xoxb-cloud-secret\nSLACK_SIGNING_SECRET=sign-secret-value\nGITHUB_TOKEN=ghp-secret-token\nGITHUB_WEBHOOK_SECRET=hook-secret-value\n";
const CLOUD_CHANNELS = `allowed_users:
  - U0123456789
channels:
  - id: C0000000001
    repo: octo/one
`;

function tempHome(t: { after(fn: () => void): void }, files: Record<string, string>): string {
  const home = mkdtempSync(join(tmpdir(), "slackbot-check-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const path = join(home, ".config", "slackbot", name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  }
  return home;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  http: FakeHttp;
  proc: FakeProcessRunner;
  /** [状態] 項目 の組。 */
  lines: { status: string; item: string; text: string }[];
}

async function check(home: string, world: World, argv: string[] = ["check"]): Promise<Run> {
  const http = new FakeHttp(world);
  const proc = fakeProc(world);
  const known = new Set(world.git.keys());
  const realpath = async (p: string) => {
    if (known.has(p)) return p;
    throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
  };
  let stdout = "";
  let stderr = "";
  const code = await main(argv, { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) }, { home, check: { http, proc, realpath, nodeVersion: world.nodeVersion } });
  for (const s of SECRETS) assert.ok(!stdout.includes(s) && !stderr.includes(s), `トークンの値が出た: ${s}\n${stdout}${stderr}`);
  const lines = stdout
    .split("\n")
    .map((text) => {
      const m = /^\[(通った|注意|誤り|届かなかった)\] ([^:　]+)/.exec(text);
      return m ? { status: m[1]!, item: m[2]!, text } : undefined;
    })
    .filter((l): l is { status: string; item: string; text: string } => l !== undefined);
  return { code, stdout, stderr, http, proc, lines };
}

const line = (r: Run, item: string) => r.lines.find((l) => l.item === item);
/** 末尾の案内（出力の最後の空でない行。項目の行ではない）。 */
const lastLine = (r: Run) => {
  const last = r.stdout.split("\n").filter((l) => l.trim() !== "").at(-1) ?? "";
  assert.doesNotMatch(last, /^\[(通った|誤り|届かなかった)\]/, "末尾が項目の行になっている");
  return last;
};
const errorItems = (r: Run) => r.lines.filter((l) => l.status !== "通った").map((l) => l.item).sort();

// ---- オフライン診断（docs/v1/spec/cli.md の C4「オフライン診断」・C4-20〜C4-38）----

/** PC の形のオフライン診断で、設定と前提のコマンドが正しいときに出る項目（表の順）。 */
const PC_OFFLINE_ITEMS = [
  "Node.js", "git", "gh", "claude", "設定のファイル", "設定のファイルの読み方", "SLACK_BOT_TOKEN", "SLACK_APP_TOKEN",
  "チャンネルの数", "時間の上限", "許可リスト", "チャンネルの ID", "作業のリポジトリ", "実行の方法", "作業フォルダ", "同じ作業フォルダ",
];
/** クラウドの形のオフライン診断で、設定と前提のコマンドが正しいときに出る項目（表の順）。 */
const CLOUD_OFFLINE_ITEMS = [
  "Node.js", "git", "wrangler", "設定のファイル", "設定のファイルの読み方", "SLACK_BOT_TOKEN", "GITHUB_TOKEN", "SLACK_SIGNING_SECRET",
  "GitHub の webhook の鍵", "チャンネルの数", "許可リスト", "チャンネルの ID", "作業のリポジトリ", "実行の方法と作業フォルダ",
];
/** 認証と疎通の項目（オフライン診断では確かめない）。 */
const AUTH_ITEMS = ["Slack への接続", "チャンネルへの参加", "GitHub のログイン", "Claude Code のログイン", "Claude Code のログインの種類", "GitHub のトークン"];
const CLOUD_ENV_OK = CLOUD_ENV.replace("ghp-secret-token", "github_pat_secret-token");

function cloudWorld(): World {
  const world = newWorld();
  world.wranglerVersion = "4.74.0";
  return world;
}
const pcFiles = (env = PC_ENV, channels = PC_CHANNELS) => ({ ".env": env, "channels.yml": channels });
const cloudFiles = (env = CLOUD_ENV_OK, channels = CLOUD_CHANNELS) => ({ "cloud/.env": env, "cloud/channels.yml": channels });
const items = (r: Run) => r.lines.map((l) => l.item);

/** 外のサービスに問い合わせていない: HTTP を呼ばず、走らせたのは --version と作業フォルダを見る git だけ。 */
function assertNoQueries(r: Run): void {
  assert.deepEqual(r.http.calls, []);
  for (const c of r.proc.calls) {
    const local = (c.args.length === 1 && c.args[0] === "--version") || (c.command === "git" && c.args[0] === "-C" && (c.args[2] === "rev-parse" || c.args[2] === "remote"));
    assert.ok(local, `外に問い合わせうるコマンドを走らせた: ${c.command} ${c.args.join(" ")}`);
  }
}

test("C4-20: PC の形で前提のコマンドと手元の設定が正しければ、項目ごとに通ったと出し、認証と疎通を確かめていないことと spin-slackbot check を出して 0 で終わり、外に問い合わせない", async (t) => {
  const r = await check(tempHome(t, pcFiles()), newWorld(), ["check", "--offline"]);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.deepEqual(items(r), PC_OFFLINE_ITEMS);
  assert.ok(r.lines.every((l) => l.status === "通った"), r.stdout);
  assert.match(r.stdout, /認証・疎通は未確認。.*spin-slackbot check を実行する/);
  assert.doesNotMatch(r.stdout, /spin-slackbot check --cloud/);
  assertNoQueries(r);
  assert.deepEqual(r.proc.calls.filter((c) => c.command !== "git").map((c) => [c.command, ...c.args]), [["gh", "--version"], ["claude", "--version"]]);
});

test("C4-21: PC の形で SLACK_BOT_TOKEN が xoxp-・gh が無い・チャンネルの ID が #general なら、その 3 つを名指して直し方を添え、トークンの値を出さず、0 以外で終わる", async (t) => {
  const env = PC_ENV.replace("xoxb-secret-bot", "xoxp-secret-user");
  const channels = PC_CHANNELS.replace("id: C0000000001", 'id: "#general"');
  const world = newWorld();
  world.missing.add("gh");
  const r = await check(tempHome(t, pcFiles(env, channels)), world, ["check", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["SLACK_BOT_TOKEN", "gh", "チャンネルの ID"].sort());
  for (const l of r.lines.filter((x) => x.status !== "通った")) assert.match(l.text, /直し方: \S/, l.text);
  assert.match(line(r, "SLACK_BOT_TOKEN")!.text, /xoxb-/);
  assert.ok(!(r.stdout + r.stderr).includes("xoxp-secret-user"), r.stdout);
  assert.match(lastLine(r), /spin-slackbot check --offline/);
  assertNoQueries(r);
});

test("C4-22: クラウドの形で Wrangler が 4.73.9・GITHUB_TOKEN が ghp_ なら 2 つを誤りとして 0 以外で終わり、直すと外に問い合わせずに 0 で終わる", async (t) => {
  const world = cloudWorld();
  world.wranglerVersion = "4.73.9";
  const r = await check(tempHome(t, cloudFiles(CLOUD_ENV.replace("ghp-secret-token", "ghp_secrettoken"))), world, ["check", "--cloud", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["GITHUB_TOKEN", "wrangler"].sort());
  assert.match(line(r, "wrangler")!.text, /4\.74\.0/);
  assert.match(line(r, "GITHUB_TOKEN")!.text, /github_pat_/);
  assert.ok(!(r.stdout + r.stderr).includes("ghp_secrettoken"), r.stdout);
  assertNoQueries(r);

  world.wranglerVersion = "4.74.0";
  // 指定の順は問わない（--offline を先に書いてもクラウドの形を確かめる）。
  const fixed = await check(tempHome(t, cloudFiles()), world, ["check", "--offline", "--cloud"]);
  assert.equal(fixed.code, 0, fixed.stderr + fixed.stdout);
  assert.deepEqual(items(fixed), CLOUD_OFFLINE_ITEMS);
  assert.match(fixed.stdout, /認証・疎通は未確認。.*spin-slackbot check --cloud を実行する/);
  assertNoQueries(fixed);
  assert.deepEqual(fixed.proc.calls.map((c) => [c.command, ...c.args]), [["git", "--version"], ["wrangler", "--version"]]);
});

test("C4-23: PC の形で SLACK_APP_TOKEN が xoxe.xapp- で始まれば、アプリのトークンを名指し、入れ替え前の xapp- か manifest から作り直して書き直し・招き直すよう添え、0 以外で終わる", async (t) => {
  const env = PC_ENV.replace("xapp-secret-app", "xoxe.xapp-1-abc");
  const r = await check(tempHome(t, pcFiles(env)), newWorld(), ["check", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["SLACK_APP_TOKEN"]);
  const text = line(r, "SLACK_APP_TOKEN")!.text;
  assert.match(text, /入れ替えを有効にする前に作った xapp- で始まるアプリのトークンがあれば、それを書く/);
  assert.match(text, /入れ替えを有効にしていない Slack のアプリを配る manifest からアプリを作り直し/);
  assert.match(text, /bot のトークン（SLACK_BOT_TOKEN）とアプリのトークン（SLACK_APP_TOKEN）を書き直して/);
  assert.match(text, /bot をチャンネルに招き直す/);
  assert.ok(!(r.stdout + r.stderr).includes("xoxe.xapp-1-abc"), r.stdout);
  assertNoQueries(r);
});

test("C4-24: PC の形で SLACK_APP_TOKEN が xapp-（接頭辞だけ）なら、アプリのトークンを名指して 0 以外で終わる", async (t) => {
  const r = await check(tempHome(t, pcFiles(PC_ENV.replace("xapp-secret-app", "xapp-"))), newWorld(), ["check", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["SLACK_APP_TOKEN"]);
  assert.match(line(r, "SLACK_APP_TOKEN")!.text, /xapp- で始まり後ろに 1 文字以上続く/);
});

test("C4-24: 接頭辞の後ろに 1 文字でも続けば、文字の種類（記号・空白・大文字）に依らずトークンの項目は通る", async (t) => {
  const env = PC_ENV.replace("xoxb-secret-bot", "xoxb-秘密 _!").replace("xapp-secret-app", "xapp-X");
  const r = await check(tempHome(t, pcFiles(env)), newWorld(), ["check", "--offline"]);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(line(r, "SLACK_BOT_TOKEN")?.status, "通った");
  assert.equal(line(r, "SLACK_APP_TOKEN")?.status, "通った");
  const cloud = await check(tempHome(t, cloudFiles(CLOUD_ENV.replace("ghp-secret-token", "github_pat_-"))), cloudWorld(), ["check", "--cloud", "--offline"]);
  assert.equal(cloud.code, 0, cloud.stdout);
  assert.equal(line(cloud, "GITHUB_TOKEN")?.status, "通った");
});

test("C4-25: 許可リストが ABC123・チャンネルの ID が X0123 でも、オフライン診断でも spin-slackbot check と同じく先頭の文字では誤りにしない", async (t) => {
  const channels = PC_CHANNELS.replace("U0123456789", "ABC123").replace("C0000000001", "X0123");
  const home = tempHome(t, pcFiles(PC_ENV, channels));
  const offline = await check(home, newWorld(), ["check", "--offline"]);
  assert.equal(offline.code, 0, offline.stdout);
  assert.equal(line(offline, "許可リスト")?.status, "通った");
  assert.equal(line(offline, "チャンネルの ID")?.status, "通った");
  const online = await check(home, newWorld(), ["check"]);
  assert.equal(line(online, "許可リスト")?.status, "通った", online.stdout);
  assert.equal(line(online, "チャンネルの ID")?.status, "通った", online.stdout);
});

test("C4-26: .env の SLACK_BOT_TOKEN を引用符で囲み前後に空白を置いても、C1 の読み方で除いた値で確かめて bot のトークンの項目は通る", async (t) => {
  const env = PC_ENV.replace("SLACK_BOT_TOKEN=xoxb-secret-bot", '  SLACK_BOT_TOKEN =  "xoxb-123"  ');
  const r = await check(tempHome(t, pcFiles(env)), newWorld(), ["check", "--offline"]);
  assert.equal(line(r, "SLACK_BOT_TOKEN")?.status, "通った", r.stdout);
  assert.equal(r.code, 0, r.stdout);
});

test("C4-27: Node.js 22.0.0 で動かせば Node.js の項目は通り、0 で終わる", async (t) => {
  const world = newWorld();
  world.nodeVersion = "22.0.0";
  const r = await check(tempHome(t, pcFiles()), world, ["check", "--offline"]);
  assert.equal(line(r, "Node.js")?.status, "通った");
  assert.equal(r.code, 0, r.stdout);
});

test("C4-28: Node.js 21 で動かせば Node.js の項目を名指し、0 以外で終わる", async (t) => {
  const world = newWorld();
  world.nodeVersion = "21.7.3";
  const r = await check(tempHome(t, pcFiles()), world, ["check", "--offline"]);
  assert.deepEqual(errorItems(r), ["Node.js"]);
  assert.match(line(r, "Node.js")!.text, /22 以上/);
  assert.notEqual(r.code, 0);
});

test("C4-29: クラウドの形で wrangler --version が 4.74.0 なら Wrangler の項目は通り、0 で終わる", async (t) => {
  const world = cloudWorld();
  world.wranglerVersion = " ⛅️ wrangler 4.74.0\n";
  const r = await check(tempHome(t, cloudFiles()), world, ["check", "--cloud", "--offline"]);
  assert.equal(line(r, "wrangler")?.status, "通った", r.stdout);
  assert.equal(r.code, 0, r.stdout);
});

test("C4-30: クラウドの形で gh と claude が無く .env に SLACK_APP_TOKEN が無くても、gh・claude・アプリのトークンを名指さず、0 で終わる", async (t) => {
  assert.doesNotMatch(CLOUD_ENV_OK, /SLACK_APP_TOKEN/);
  const world = cloudWorld();
  world.missing.add("gh").add("claude");
  const r = await check(tempHome(t, cloudFiles()), world, ["check", "--cloud", "--offline"]);
  assert.equal(r.code, 0, r.stdout);
  assert.ok(!items(r).includes("gh") && !items(r).includes("claude"), r.stdout);
  assert.ok(!r.stdout.includes("SLACK_APP_TOKEN"), r.stdout);
  assert.ok(r.proc.calls.every((c) => c.command !== "gh" && c.command !== "claude"));
});

test("C4-31: PC の形で Wrangler が無くても、Wrangler を名指さず、0 で終わる", async (t) => {
  const world = newWorld();
  world.missing.add("wrangler");
  const r = await check(tempHome(t, pcFiles()), world, ["check", "--offline"]);
  assert.equal(r.code, 0, r.stdout);
  assert.ok(!items(r).includes("wrangler"), r.stdout);
  assert.ok(r.proc.calls.every((c) => c.command !== "wrangler"));
});

test("C4-32: PC の形で gh・claude にログインしていない・ネットワークが切れている・bot がチャンネルに加わっていなくても、認証と疎通の項目を名指さず、0 で終わる", async (t) => {
  const world = newWorld();
  world.ghLoggedIn = false;
  world.claude = { loggedIn: false };
  world.slack = "down";
  world.ghDown = true;
  world.members.clear();
  const r = await check(tempHome(t, pcFiles()), world, ["check", "--offline"]);
  assert.equal(r.code, 0, r.stdout);
  for (const item of AUTH_ITEMS) assert.ok(!items(r).includes(item), `${item} を名指した\n${r.stdout}`);
  assertNoQueries(r);
});

test("C4-33: ~/.config/slackbot/ に設定のファイルが無ければ、spin-slackbot init を走らせるよう知らせ、0 以外で終わる", async (t) => {
  const r = await check(tempHome(t, {}), newWorld(), ["check", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.equal(line(r, "設定のファイル")?.status, "誤り");
  assert.match(line(r, "設定のファイル")!.text, /spin-slackbot init /);
  assert.match(lastLine(r), /spin-slackbot init を走らせて/);
  assert.doesNotMatch(r.stdout, /spin-slackbot init --cloud/);
  assertNoQueries(r);
});

test("C4-34: npm install -g で入れただけで設定が正しければ、パッケージを入れるよう求めずに 0 で終わる（読み込む外のパッケージは dependencies に入っている）", async (t) => {
  const r = await check(tempHome(t, pcFiles()), newWorld(), ["check", "--offline"]);
  assert.equal(r.code, 0, r.stdout);
  assert.doesNotMatch(r.stdout + r.stderr, /npm (?:install|i) |パッケージ/);
  // npm install -g で入るのは package.json の dependencies だけ。src/ が読み込む外のパッケージがすべてそこにあれば、追加で入れる物は無い。
  const root = new URL("../..", import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as { dependencies?: Record<string, string> };
  const deps = new Set(Object.keys(pkg.dependencies ?? {}));
  const srcDir = new URL("src/", root);
  const bare: string[] = [];
  for (const name of readdirSync(srcDir).filter((n) => n.endsWith(".ts"))) {
    const text = readFileSync(new URL(name, srcDir), "utf8");
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g)) {
      const spec = m[1]!;
      if (spec.startsWith(".") || spec.startsWith("node:")) continue;
      bare.push(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!);
    }
  }
  assert.ok(bare.length > 0, "src/ が読み込む外のパッケージを 1 つも見つけられない（数え方が壊れている）");
  for (const spec of bare) assert.ok(deps.has(spec), `src/ が読み込む ${spec} が dependencies に無い`);
});

test("C4-35: spin-slackbot --help の使い方に check と --offline・--cloud が出て、0 で終わる", async () => {
  let stdout = "";
  const code = await main(["--help"], { stdout: (s) => (stdout += s), stderr: () => {} });
  assert.equal(code, 0);
  assert.match(stdout, /^ {2}check\b/m);
  assert.match(stdout, /check --offline/);
  assert.match(stdout, /check --cloud/);
});

test("C4-37: PC の形で git が無く claude --version が 0 以外で終われば、git と claude を名指し、作業フォルダは確かめず名指さず、ほかは通ったと出して 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.missing.add("git");
  world.versionFails.add("claude");
  const r = await check(tempHome(t, pcFiles()), world, ["check", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["claude", "git"]);
  assert.ok(!items(r).includes("作業フォルダ"), r.stdout);
  assert.deepEqual(items(r), PC_OFFLINE_ITEMS.filter((i) => i !== "作業フォルダ"));
  assert.ok(r.proc.calls.every((c) => c.command !== "git" || (c.args.length === 1 && c.args[0] === "--version")), "git が無いのに作業フォルダを git で見に行った");
});

test("C4-38: クラウドの形で GITHUB_TOKEN が github_pat_（接頭辞だけ）・SLACK_BOT_TOKEN が XOXB-abc なら、その 2 つを名指し、トークンの値を出さず、0 以外で終わる", async (t) => {
  const env = CLOUD_ENV.replace("ghp-secret-token", "github_pat_").replace("xoxb-cloud-secret", "XOXB-abc");
  const r = await check(tempHome(t, cloudFiles(env)), cloudWorld(), ["check", "--cloud", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["GITHUB_TOKEN", "SLACK_BOT_TOKEN"]);
  assert.ok(!(r.stdout + r.stderr).includes("XOXB-abc"), r.stdout);
  assertNoQueries(r);
});

// ---- テストケース（docs/v1/spec/cli.md の C4）----

test("C4-1: 設定が正しければ全項目が通り、0 で終わる", async (t) => {
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), newWorld());
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(errorItems(r), []);
  assert.deepEqual(
    r.lines.map((l) => l.item),
    [
      "設定のファイル",
      "設定のファイルの読み方",
      "Slack のトークン",
      "チャンネルの数",
      "時間の上限",
      "許可リスト",
      "チャンネルの ID",
      "作業のリポジトリ",
      "実行の方法",
      "作業フォルダ",
      "同じ作業フォルダ",
      "Slack への接続",
      "チャンネルへの参加",
      "GitHub のログイン",
      "Claude Code のログイン",
      "Claude Code のログインの種類",
    ],
  );
  assert.match(r.stdout, /全部の項目が通った/);
});

test("C4-1: 行頭の export・値を囲む引用符・資格の入った origin の URL でも、正しい設定は全項目が通り、トークンを出さない", async (t) => {
  const env = 'export SLACK_BOT_TOKEN="xoxb-secret-bot"\nexport\tSLACK_APP_TOKEN=\'xapp-secret-app\'\nTIME_LIMIT_MINUTES = 30\n';
  const world = newWorld();
  world.git.set("/work/one", "https://x-access-token:ghp-secret-token@github.com/octo/one.git");
  const r = await check(tempHome(t, { ".env": env, "channels.yml": PC_CHANNELS }), world);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(errorItems(r), []);
  const auth = r.http.calls.find((c) => c.url.endsWith("/auth.test"));
  assert.equal(auth?.headers.Authorization, "Bearer xoxb-secret-bot");
  const app = r.http.calls.find((c) => c.url.endsWith("/apps.connections.open"));
  assert.equal(app?.headers.Authorization, "Bearer xapp-secret-app");
});

test("C4-2: bot が加わっていないチャンネルを名指し、招く手順を添えて 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.members.delete("C0000000002");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  const l = line(r, "チャンネルへの参加");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /C0000000002/);
  assert.doesNotMatch(l!.text, /C0000000001/);
  assert.match(l!.text, /\/invite @mybot/);
});

test("C4-1: gh に、使っていない別のアカウント（トークンが切れている）もログインしていても、GitHub のログインは通る", async (t) => {
  const world = newWorld();
  world.ghStaleOtherAccount = true;
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(line(r, "GitHub のログイン")?.status, "通った");
});

test("C4-2: Slack がチャンネルを見つけられない（bot が加わっていない非公開のチャンネル）ときも、そのチャンネルを名指して 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.unknownChannels.add("C0000000001");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  const l = line(r, "チャンネルへの参加");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /C0000000001/);
  assert.doesNotMatch(l!.text, /C0000000002/);
  assert.match(l!.text, /\/invite/);
});

test("C4-3: 実行の方法を書いていないチャンネルを名指す", async (t) => {
  const channels = PC_CHANNELS.replace("    mode: cloud\n", "");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": channels }), newWorld());
  assert.notEqual(r.code, 0);
  const l = line(r, "実行の方法");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /C0000000002/);
  assert.doesNotMatch(l!.text, /C0000000001/);
});

test("C4-4: Slack に届かなければ Slack の項目は届かなかったと出し、ほかの項目は確かめ、0 以外で終わる", async (t) => {
  const world = newWorld();
  world.slack = "down";
  world.ghLoggedIn = false; // ほかの項目が確かめられていることを、誤りが出ることで見る
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  assert.equal(line(r, "Slack への接続")?.status, "届かなかった");
  assert.equal(line(r, "チャンネルへの参加")?.status, "届かなかった");
  assert.equal(line(r, "GitHub のログイン")?.status, "誤り");
  for (const item of ["時間の上限", "許可リスト", "作業フォルダ", "Claude Code のログイン", "Claude Code のログインの種類"]) {
    assert.equal(line(r, item)?.status, "通った", item);
  }
});

test("C4-4: Slack が 5xx で応えるときも、Slack の項目は届かなかったと出し、0 以外で終わる", async (t) => {
  const world = newWorld();
  world.slack = "5xx";
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  assert.equal(line(r, "Slack への接続")?.status, "届かなかった");
  assert.equal(line(r, "チャンネルへの参加")?.status, "届かなかった");
  assert.equal(line(r, "GitHub のログイン")?.status, "通った");
});

test("C4-4: 届かなかったときの文にも、= の無い行の名指しにも、トークンの値を出さない", async (t) => {
  const world = newWorld();
  world.slack = "throwsWithToken";
  // = の無い行（トークンだけを貼った行）がある .env
  const env = `${PC_ENV}xoxb-secret-bot\n`;
  const r = await check(tempHome(t, { ".env": env, "channels.yml": PC_CHANNELS }), world); // check() がトークンの値が出ないことを見る
  assert.notEqual(r.code, 0);
  assert.equal(line(r, "Slack への接続")?.status, "届かなかった");
  const l = line(r, "設定のファイルの読み方");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /4 行目/);
  // 陽性対照: 偽の Slack は実際にトークンを含む文を投げている
  await assert.rejects(new FakeHttp(world).request({ method: "POST", url: "https://slack.com/api/auth.test", headers: { Authorization: "Bearer xoxb-secret-bot" } }), /xoxb-secret-bot/);
});

test("C4-4: クラウドの形で Slack・GitHub に届かなければ、項目別の案内も末尾も spin-slackbot check --cloud を案内し、ほかの項目は確かめて 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.slack = "down";
  world.githubThrowsWithToken.add("GET"); // GitHub のトークンの項目も届かない
  const r = await check(tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS }), world, ["check", "--cloud"]);
  assert.notEqual(r.code, 0);
  // 項目別の案内
  for (const item of ["Slack への接続", "チャンネルへの参加", "GitHub のトークン"]) {
    const l = line(r, item);
    assert.equal(l?.status, "届かなかった", item);
    assert.match(l!.text, /もう一度 spin-slackbot check --cloud を走らせる/, item);
  }
  // 末尾の案内
  assert.match(lastLine(r), /もう一度 spin-slackbot check --cloud を走らせる/);
  // どこにも PC の形の check を案内しない
  assert.doesNotMatch(r.stdout, /spin-slackbot check(?! --cloud)/);
  // ほかの項目は確かめている
  for (const item of ["設定のファイル", "許可リスト", "チャンネルの ID", "作業のリポジトリ"]) assert.equal(line(r, item)?.status, "通った", item);
});

test("C4-4: PC の形で Slack・GitHub に届かなければ、項目別の案内も末尾も spin-slackbot check を案内し、--cloud は付けず、ほかの項目は確かめて 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.slack = "down";
  world.ghDown = true; // GitHub のログインの項目も届かない
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  for (const item of ["Slack への接続", "チャンネルへの参加", "GitHub のログイン"]) {
    const l = line(r, item);
    assert.equal(l?.status, "届かなかった", item);
    assert.match(l!.text, /もう一度 spin-slackbot check を走らせる/, item);
  }
  assert.match(lastLine(r), /もう一度 spin-slackbot check を走らせる/);
  assert.doesNotMatch(r.stdout, /--cloud/);
  for (const item of ["設定のファイル", "時間の上限", "許可リスト", "作業フォルダ", "Claude Code のログイン"]) assert.equal(line(r, item)?.status, "通った", item);
});

test("C4-4: PC の形で gh が作業のリポジトリを読むときに GitHub に届かなければ、GitHub のログインの案内は spin-slackbot check で、--cloud は付けない", async (t) => {
  const world = newWorld();
  world.ghDown = "repo"; // auth status は通り、repo view だけが届かない
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  const l = line(r, "GitHub のログイン");
  assert.equal(l?.status, "届かなかった");
  assert.match(l!.text, /もう一度 spin-slackbot check を走らせる/);
  assert.match(lastLine(r), /もう一度 spin-slackbot check を走らせる/);
  assert.doesNotMatch(r.stdout, /--cloud/);
});

test("C4-5: 設定のファイルが無ければ spin-slackbot init を走らせるよう知らせる", async (t) => {
  const r = await check(tempHome(t, {}), newWorld());
  assert.notEqual(r.code, 0);
  const l = line(r, "設定のファイル");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /slackbot init を走らせ/);
  assert.match(l!.text, /\.env/);
  assert.match(l!.text, /channels\.yml/);
});

test("C4-19: check --cloud で cloud/ に設定のファイルが無ければ spin-slackbot init --cloud を案内し、spin-slackbot init とは案内しない", async (t) => {
  // PC の形の設定はあるが、cloud/ には無い
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), newWorld(), ["check", "--cloud"]);
  assert.notEqual(r.code, 0);
  assert.equal(line(r, "設定のファイル")?.status, "誤り");
  assert.match(r.stdout, /slackbot init --cloud/);
  assert.doesNotMatch(r.stdout, /slackbot init(?! --cloud)/);
  assert.match(line(r, "設定のファイル")!.text, /cloud\/\.env/);
});

test("C4-5: 設定のファイルが無ければ、項目別の案内も末尾も spin-slackbot init を案内し、末尾は spin-slackbot check を案内せず、ほかの項目は確かめて 0 以外で終わる", async (t) => {
  // 2 つとも無い・.env だけ無い
  for (const files of [{}, { "channels.yml": PC_CHANNELS }] as Record<string, string>[]) {
    const r = await check(tempHome(t, files), newWorld());
    assert.notEqual(r.code, 0);
    // 項目別の案内
    const l = line(r, "設定のファイル");
    assert.equal(l?.status, "誤り");
    assert.match(l!.text, /spin-slackbot init を走らせ/);
    // 末尾の案内
    const last = lastLine(r);
    assert.match(last, /spin-slackbot init を走らせ/);
    assert.doesNotMatch(last, /spin-slackbot check/);
    assert.doesNotMatch(r.stdout, /--cloud/);
    // ファイルに依らない項目は確かめている
    for (const item of ["GitHub のログイン", "Claude Code のログイン"]) assert.ok(line(r, item) !== undefined, `${item}\n${r.stdout}`);
  }
});

test("C4-19: check --cloud で cloud/ に設定のファイルが無ければ、項目別の案内も末尾も spin-slackbot init --cloud を案内し、末尾は spin-slackbot check を案内しない", async (t) => {
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), newWorld(), ["check", "--cloud"]);
  assert.notEqual(r.code, 0);
  const l = line(r, "設定のファイル");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /spin-slackbot init --cloud を走らせ/);
  const last = lastLine(r);
  assert.match(last, /spin-slackbot init --cloud を走らせ/);
  assert.doesNotMatch(last, /spin-slackbot check/);
  assert.doesNotMatch(r.stdout, /slackbot init(?! --cloud)/);
});

test("C4-17: .env が無い・作業のリポジトリが owner/name でない・gh にログインしていないとき、その 3 つだけを名指す", async (t) => {
  const world = newWorld();
  world.ghLoggedIn = false;
  const channels = PC_CHANNELS.replace("repo: octo/two", "repo: octo");
  const r = await check(tempHome(t, { "channels.yml": channels }), world);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["GitHub のログイン", "作業のリポジトリ", "設定のファイル"].sort());
  assert.match(line(r, "設定のファイル")!.text, /無い: [^　]*\.env/);
  assert.doesNotMatch(line(r, "設定のファイル")!.text, /無い: [^　]*channels\.yml/);
  assert.equal(line(r, "Slack のトークン"), undefined);
  assert.equal(line(r, "チャンネルへの参加"), undefined);
});

test("C4-18: channels.yml が無い・.env は正しい・claude にログインしていないとき、その 2 つだけを名指す", async (t) => {
  const world = newWorld();
  world.claude = { loggedIn: false };
  const r = await check(tempHome(t, { ".env": PC_ENV }), world);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["Claude Code のログイン", "設定のファイル"].sort());
  assert.match(line(r, "設定のファイル")!.text, /無い: [^　]*channels\.yml/);
  assert.equal(line(r, "チャンネルへの参加"), undefined);
  assert.equal(line(r, "Claude Code のログインの種類"), undefined);
});

test("C4-6: gh にログインしていなければ GitHub のログインが誤りになり、gh auth login の手順を添える", async (t) => {
  const world = newWorld();
  world.ghLoggedIn = false;
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  const l = line(r, "GitHub のログイン");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /gh auth login/);
});

test("C4-7: クラウドの形で GitHub のトークンが課題を書けなければ GitHub のトークンが誤りになる", async (t) => {
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const good = await check(home, newWorld(), ["check", "--cloud"]);
  assert.equal(line(good, "GitHub のトークン")?.status, "通った", good.stdout);
  const world = newWorld();
  world.token.write = false;
  const r = await check(home, world, ["check", "--cloud"]);
  assert.notEqual(r.code, 0);
  const l = line(r, "GitHub のトークン");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /octo\/one/);
  assert.match(l!.text, /書けない/);
  assert.equal(world.created, 0);
});

test("C4-8: check の前後で設定のファイルは変わっていない", async (t) => {
  const home = tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS, "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const dir = join(home, ".config", "slackbot");
  const snapshot = () =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .sort()
      .map((p) => {
        const s = statSync(join(dir, p));
        return [p, s.isFile() ? readFileSync(join(dir, p), "utf8") : "dir", s.mtimeMs, s.mode];
      });
  const before = snapshot();
  const r1 = await check(home, newWorld());
  const r2 = await check(home, newWorld(), ["check", "--cloud"]);
  assert.equal(r1.code, 0, r1.stdout);
  assert.equal(r2.code, 0, r2.stdout);
  assert.deepEqual(snapshot(), before);
});

test("C4-9: channels.yml にチャンネルが 1 つも無ければチャンネルの数が誤りになり、0 以外で終わる", async (t) => {
  for (const channels of ["allowed_users: [U0123456789]\nchannels: []\n", "allowed_users: [U0123456789]\nchannels:\n"]) {
    const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": channels }), newWorld());
    assert.notEqual(r.code, 0);
    assert.equal(line(r, "チャンネルの数")?.status, "誤り", channels);
  }
});

test("C4-10: クラウドの形で署名の鍵が空なら署名の鍵の項目が誤りになり、0 以外で終わる", async (t) => {
  const env = CLOUD_ENV.replace("SLACK_SIGNING_SECRET=sign-secret-value", "SLACK_SIGNING_SECRET=");
  const r = await check(tempHome(t, { "cloud/.env": env, "cloud/channels.yml": CLOUD_CHANNELS }), newWorld(), ["check", "--cloud"]);
  assert.notEqual(r.code, 0);
  const l = line(r, "Slack のトークンと署名の鍵");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /SLACK_SIGNING_SECRET/);
  assert.doesNotMatch(l!.text, /SLACK_BOT_TOKEN/);
});

for (const method of ["GET", "POST"] as const) {
  test(`C4-4: クラウドの形で GitHub に届かなかったときの文にも、GitHub のトークンの値を出さない（${method} で届かない）`, async (t) => {
    const world = newWorld();
    world.githubThrowsWithToken.add(method);
    const r = await check(tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS }), world, ["check", "--cloud"]); // check() がトークンの値が出ないことを見る
    assert.notEqual(r.code, 0);
    assert.equal(line(r, "GitHub のトークン")?.status, "届かなかった");
    // 確かめたい方法まで実際に届いている
    assert.ok(r.http.calls.some((c) => c.method === method && c.url.startsWith("https://api.github.com/")), method);
    // 陽性対照: 偽の GitHub は実際にトークンを含む文を投げている
    await assert.rejects(new FakeHttp(world).request({ method, url: "https://api.github.com/repos/octo/one/issues", headers: { Authorization: "Bearer ghp-secret-token" }, body: "{}" }), /ghp-secret-token/);
  });
}

test("C4-10: クラウドの形で署名の鍵の欄が無いときも、署名の鍵の項目が誤りになり、0 以外で終わる", async (t) => {
  const env = CLOUD_ENV.replace("SLACK_SIGNING_SECRET=sign-secret-value\n", "");
  const r = await check(tempHome(t, { "cloud/.env": env, "cloud/channels.yml": CLOUD_CHANNELS }), newWorld(), ["check", "--cloud"]);
  assert.notEqual(r.code, 0);
  assert.match(line(r, "Slack のトークンと署名の鍵")!.text, /SLACK_SIGNING_SECRET/);
  assert.equal(line(r, "Slack のトークンと署名の鍵")?.status, "誤り");
});

test("C4-11: claude にログインしていなければ Claude Code のログインが誤りになり、0 以外で終わる", async (t) => {
  const home = tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS });
  for (const claude of [{ loggedIn: false }, "missing" as const]) {
    const world = newWorld();
    world.claude = claude;
    const r = await check(home, world);
    assert.notEqual(r.code, 0);
    assert.equal(line(r, "Claude Code のログイン")?.status, "誤り", JSON.stringify(claude));
  }
});

test("C4-12: 作業のリポジトリを gh のログインで読めなければ、そのチャンネルの作業のリポジトリを名指して GitHub のログインが誤りになる", async (t) => {
  const world = newWorld();
  world.ghReadable.delete("octo/two");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  const l = line(r, "GitHub のログイン");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /C0000000002/);
  assert.match(l!.text, /octo\/two/);
  assert.doesNotMatch(l!.text, /octo\/one/);
});

test("C4-13: 設定が正しければ、PC の形でもクラウドの形でも、Slack に発言せず、課題もコメントも増やさない", async (t) => {
  const home = tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS, "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  for (const argv of [["check"], ["check", "--cloud"]]) {
    const world = newWorld();
    const r = await check(home, world, argv);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(world.created, 0);
    const slackMethods = r.http.calls.filter((c) => c.url.startsWith("https://slack.com/api/")).map((c) => c.url.slice("https://slack.com/api/".length));
    assert.ok(slackMethods.length > 0);
    for (const m of slackMethods) assert.ok(["auth.test", "apps.connections.open", "conversations.info"].includes(m), m);
    for (const c of r.http.calls.filter((c) => c.url.startsWith("https://api.github.com/"))) {
      if (c.method === "POST") assert.equal((JSON.parse(c.body ?? "{}") as { title?: unknown }).title, undefined);
    }
    for (const c of r.proc.calls) {
      if (c.command === "gh") assert.ok(["auth", "repo"].includes(String(c.args[0])) && ["status", "view"].includes(String(c.args[1])), c.args.join(" "));
    }
  }
});

test("C4-14: 実行の方法が cloud のチャンネルがあり、claude が API キーでログインしていれば、ログインの種類が誤りになり claude auth login の手順を添える", async (t) => {
  const world = newWorld();
  world.claude = { loggedIn: true, authMethod: "api_key" };
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": PC_CHANNELS }), world);
  assert.notEqual(r.code, 0);
  const l = line(r, "Claude Code のログインの種類");
  assert.equal(l?.status, "誤り");
  assert.match(l!.text, /claude auth login/);
  assert.match(l!.text, /claude\.ai/);
});

test("C4-15: 実行の方法が local のチャンネルだけなら、API キーでもログインの種類の項目は通る", async (t) => {
  const world = newWorld();
  world.claude = { loggedIn: true, authMethod: "api_key" };
  const channels = PC_CHANNELS.replace("mode: cloud", "mode: Local");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": channels }), world);
  assert.equal(line(r, "Claude Code のログインの種類")?.status, "通った", r.stdout);
  assert.equal(r.code, 0, r.stdout);
});

test("C4-16: 実行の方法が cloud のチャンネルがあり、authMethod が oauth_token なら、ログインの種類が誤りになり 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.claude = { loggedIn: true, authMethod: "oauth_token" };
  const channels = PC_CHANNELS.replace("mode: cloud", "mode: Cloud");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": channels }), world);
  assert.notEqual(r.code, 0);
  assert.equal(line(r, "Claude Code のログインの種類")?.status, "誤り");
});

// ---- API 接続モードと許可リストの "*"（#269）----

const API_KEY = "test-api-key-value";
const API_ENV = `${PC_ENV}ANTHROPIC_API_KEY=${API_KEY}\n`;
/** 許可リストの "*" の条件をすべて満たす channels.yml。 */
const EVERYONE_CHANNELS = `allowed_users: ["*"]
auth: api_key
channels:
  - id: C0000000001
    repo: octo/one
    mode: local
    workdir: /work/one
    claude_args: [--permission-mode, dontAsk, --max-budget-usd, "5"]
`;

test("C4-40: auth が api_key でない値なら、接続の項目を名指して 0 以外で終わる", async (t) => {
  const r = await check(tempHome(t, pcFiles(API_ENV, `auth: login\n${PC_CHANNELS}`)), newWorld(), ["check", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["接続"]);
});

test("C4-41: PC の形で auth: api_key なのに .env に API キーが無ければ、API キーの項目を名指し、書けば通って値を出さない", async (t) => {
  const channels = `auth: api_key\n${PC_CHANNELS}`;
  const lack = await check(tempHome(t, pcFiles(`${PC_ENV}ANTHROPIC_API_KEY=\n`, channels)), newWorld(), ["check", "--offline"]);
  assert.deepEqual(errorItems(lack), ["API キー"]);
  const r = await check(tempHome(t, pcFiles(API_ENV, channels)), newWorld(), ["check", "--offline"]);
  assert.equal(r.code, 0, r.stdout);
  assert.ok(!r.stdout.includes(API_KEY), r.stdout);
});

test("C4-42: denied_users に * か名前の書き間違いがあれば、拒否リストの項目を名指して 0 以外で終わる", async (t) => {
  for (const denied of ['["*"]', '["@taro"]']) {
    const r = await check(tempHome(t, pcFiles(PC_ENV, `denied_users: ${denied}\n${PC_CHANNELS}`)), newWorld(), ["check", "--offline"]);
    assert.notEqual(r.code, 0);
    assert.deepEqual(errorItems(r), ["拒否リスト"]);
  }
});

test("C4-43: 許可リストと拒否リストに同じ ID があれば、拒否を優先することを注意として知らせ、ほかが正しければ 0 で終わる", async (t) => {
  const r = await check(tempHome(t, pcFiles(PC_ENV, `denied_users: [u0123456789]\n${PC_CHANNELS}`)), newWorld());
  assert.equal(r.code, 0, r.stdout);
  assert.equal(line(r, "拒否リスト")?.status, "注意");
  assert.match(line(r, "拒否リスト")!.text, /u0123456789.*拒否を優先/);
  const offline = await check(tempHome(t, pcFiles(PC_ENV, `denied_users: [u0123456789]\n${PC_CHANNELS}`)), newWorld(), ["check", "--offline"]);
  for (const result of [r, offline]) assert.equal(lastLine(result), "通らなかった項目は無い（注意がある）。");
});

test("C4-44: 引用符の無い * で YAML として読めなければ、\"*\" と書くよう案内する", async (t) => {
  for (const list of ["[*]", "\n  - *", "[U1, *]"]) {
    const r = await check(tempHome(t, pcFiles(PC_ENV, PC_CHANNELS.replace("[U0123456789]", list))), newWorld(), ["check", "--offline"]);
    assert.deepEqual(errorItems(r), ["設定のファイルの読み方"]);
    assert.match(line(r, "設定のファイルの読み方")!.text, /引用符で囲んで "\*" と書く/);
  }
});

test("C4-45: 許可リストの * の条件を 1 つでも欠けば、全員の許可の項目を名指し、欠けた条件と直し方を出す", async (t) => {
  const cases: [string, string, RegExp][] = [
    ["auth: api_key\n", "", /auth: api_key が無い.*auth: api_key を書く/],
    ["mode: local", "mode: cloud", /mode が cloud.*mode を local にする/],
    ["--permission-mode, dontAsk", "--permission-mode, bypassPermissions", /bypassPermissions.*権限モードを書く/],
    ["--permission-mode, dontAsk, ", "", /bypassPermissions.*権限モードを書く/],
    [', --max-budget-usd, "5"', "", /--max-budget-usd が無い.*費用の上限を書く/],
  ];
  for (const [from, to, message] of cases) {
    assert.ok(EVERYONE_CHANNELS.includes(from));
    const r = await check(tempHome(t, pcFiles(API_ENV, EVERYONE_CHANNELS.replace(from, to))), newWorld(), ["check", "--offline"]);
    assert.notEqual(r.code, 0);
    assert.equal(line(r, "全員の許可")?.status, "誤り", r.stdout);
    assert.match(line(r, "全員の許可")!.text, message);
  }
  const ok = await check(tempHome(t, pcFiles(API_ENV, EVERYONE_CHANNELS)), newWorld());
  assert.equal(ok.code, 0, ok.stdout);
});

test("C4-46: 許可リストが * で bot に users:read の権限が無ければ、メンバーの確認の項目を名指し、権限を足して入れ直すよう知らせる", async (t) => {
  const world = newWorld();
  world.usersRead = false;
  const pc = await check(tempHome(t, pcFiles(API_ENV, EVERYONE_CHANNELS)), world);
  const cloud = await check(tempHome(t, cloudFiles(CLOUD_ENV, `auth: api_key\n${CLOUD_CHANNELS.replace("U0123456789", '"*"')}`)), world, ["check", "--cloud"]);
  for (const r of [pc, cloud]) {
    assert.notEqual(r.code, 0);
    assert.deepEqual(errorItems(r), ["Slack のメンバーの確認"]);
    assert.match(line(r, "Slack のメンバーの確認")!.text, /missing_scope.*users:read を足し/);
  }
});

test("C4-47: API 接続モードで実行の方法が local だけなら、claude にログインしていなくても 0 で終わり、cloud のチャンネルがあればログインを名指す", async (t) => {
  const world = newWorld();
  world.claude = { loggedIn: false };
  const local = await check(tempHome(t, pcFiles(API_ENV, EVERYONE_CHANNELS)), world);
  assert.equal(local.code, 0, local.stdout);
  const mixed = await check(tempHome(t, pcFiles(API_ENV, `auth: api_key\n${PC_CHANNELS}`)), world);
  assert.deepEqual(errorItems(mixed), ["Claude Code のログイン"]);
});

test("C4-48: auth の値が空なら、書いていないものとして 0 で終わる", async (t) => {
  const r = await check(tempHome(t, pcFiles(undefined, `auth: ""\n${PC_CHANNELS}`)), newWorld());
  assert.equal(r.code, 0, r.stdout);
});

test("C4-49: max_parallel が 1 以上の整数でなければ、同時に動かす数を名指して 0 以外で終わる", async (t) => {
  for (const value of ["0", "1.5", "three"]) {
    const r = await check(tempHome(t, pcFiles(undefined, `max_parallel: ${value}\n${PC_CHANNELS}`)), newWorld(), ["check", "--offline"]);
    assert.notEqual(r.code, 0);
    assert.equal(line(r, "同時に動かす数")?.status, "誤り", r.stdout);
  }
});

test("C4-50: max_parallel の値が空なら、書いていないものとして 0 で終わる", async (t) => {
  for (const value of ["", '""', '" "']) {
    const r = await check(tempHome(t, pcFiles(undefined, `max_parallel: ${value}\n${PC_CHANNELS}`)), newWorld(), ["check", "--offline"]);
    assert.equal(r.code, 0, r.stdout);
  }
});

test("C4-51: check --cloud で wrangler が無いか版が古ければ、wrangler を名指して直し方を添え、0 以外で終わる", async (t) => {
  const missing = newWorld();
  missing.missing.add("wrangler");
  const old = newWorld();
  old.wranglerVersion = "4.73.9";
  for (const world of [missing, old]) {
    const r = await check(tempHome(t, cloudFiles()), world, ["check", "--cloud"]);
    assert.notEqual(r.code, 0);
    assert.deepEqual(errorItems(r), ["wrangler"]);
    assert.match(line(r, "wrangler")!.text, /npm install -g --engine-strict wrangler/);
  }
});

test("C4-53: 許可リストが * で Routines のチャンネルがあれば、全員の許可を名指して直し方を添え、0 以外で終わる", async (t) => {
  const routineEnv = ["REFERENCE", "WRITE"].map((name) => `ROUTINE_${name}_URL=https://api.anthropic.com/v1/claude_code/routines/trig_${name}/fire\nROUTINE_${name}_TOKEN=test-routine-token\n`).join("");
  const channels = `auth: api_key\n${CLOUD_CHANNELS.replace("U0123456789", '"*"')}    routine_approvers: []\n`;
  const r = await check(tempHome(t, cloudFiles(CLOUD_ENV_OK + routineEnv, channels)), newWorld(), ["check", "--cloud", "--offline"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(errorItems(r), ["全員の許可"]);
  assert.match(line(r, "全員の許可")!.text, /Routines で起動する.*routine_approvers を消す/);
});

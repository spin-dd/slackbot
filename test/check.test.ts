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
  const code = await main(argv, { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) }, { home, check: { http, proc, realpath } });
  for (const s of SECRETS) assert.ok(!stdout.includes(s) && !stderr.includes(s), `トークンの値が出た: ${s}\n${stdout}${stderr}`);
  const lines = stdout
    .split("\n")
    .map((text) => {
      const m = /^\[(通った|誤り|届かなかった)\] ([^:　]+)/.exec(text);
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

test("C4-20: PC のオフライン診断は設定と CLI を検査し、外部サービスへ問い合わせない", async (t) => {
  const channels = PC_CHANNELS.replace("U0123456789", "W0123456789").replace("C0000000002", "G0000000002");
  const r = await check(tempHome(t, { ".env": PC_ENV, "channels.yml": channels }), newWorld(), ["check", "--offline"]);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.deepEqual(r.http.calls, []);
  assert.deepEqual(r.proc.calls.filter((c) => c.command !== "git").map((c) => [c.command, ...c.args]), [
    ["gh", "--version"], ["claude", "--version"],
  ]);
  assert.match(r.stdout, /認証・疎通は未確認/);
});

test("C4-21: PC のオフライン診断はトークンの形式・チャンネルの設定・CLI の誤りをまとめて通知する", async (t) => {
  const env = PC_ENV.replace("xoxb-secret-bot", "INVALID_BOT_TOKEN").replace("xapp-secret-app", "xapp-");
  const channels = PC_CHANNELS.replace("U0123456789", "display-name").replace("C0000000001", "INVALID_BOT_TOKEN");
  const world = newWorld();
  world.claude = "missing";
  world.git.set("/work/two", "https://github.com/octo/%ZZ");
  const r = await check(tempHome(t, { ".env": env, "channels.yml": channels }), world, ["check", "--offline"]);
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /SLACK_BOT_TOKEN.*xoxb-/);
  assert.match(r.stdout, /SLACK_APP_TOKEN.*xapp-/);
  assert.match(r.stdout, /allowed_users/);
  assert.match(r.stdout, /チャンネルの ID/);
  assert.match(r.stdout, /\[誤り\] claude/);
  assert.match(r.stdout, /\[誤り\] 作業フォルダ.*origin/);
  assert.doesNotMatch(r.stdout + r.stderr, /INVALID_BOT_TOKEN/);
  assert.match(lastLine(r), /spin-slackbot check --offline/);
  assert.deepEqual(r.http.calls, []);
});

test("C4-22: クラウドのオフライン診断は Wrangler の下限と GitHub のトークンの形式を検査する", async (t) => {
  const world = newWorld();
  const files = { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS };
  world.wranglerVersion = "4.73.9";
  const r = await check(tempHome(t, files), world, ["check", "--cloud", "--offline"]);
  assert.equal(r.code, 1, r.stderr + r.stdout);
  assert.match(r.stdout, /\[誤り\] wrangler.*4\.74\.0/);
  assert.match(r.stdout, /GITHUB_TOKEN.*github_pat_/);
  assert.deepEqual(r.http.calls, []);

  world.wranglerVersion = "4.74.0";
  files["cloud/.env"] = CLOUD_ENV.replace("ghp-secret-token", "github_pat_PLACEHOLDER");
  const valid = await check(tempHome(t, files), world, ["check", "--offline", "--cloud"]);
  assert.equal(valid.code, 0, valid.stderr + valid.stdout);
  assert.deepEqual(valid.http.calls, []);
  assert.deepEqual(valid.proc.calls.map((c) => [c.command, ...c.args]), [["git", "--version"], ["wrangler", "--version"]]);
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

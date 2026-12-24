import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { HttpClient, HttpRequest, HttpResponse } from "../src/check.js";
import { main } from "../src/cli.js";
import { createNodeDeployFs, DEPLOY_ROUTINE_NAMES, DEPLOY_SECRET_NAMES, findWorkerUrl, mayHaveSwitched, SETTINGS_VAR, type DeployFs } from "../src/cloud-deploy.js";
import { parseWranglerVersion } from "../src/wrangler-version.js";
import type { RunResult } from "../src/deps.js";
import { ROUTINE_ENV_NAMES, SECRET_NAMES as WORKER_SECRET_NAMES } from "../worker/src/env.js";
import { FakeProcessRunner, type RecordedRun } from "./fakes.js";

// .build/test/ から見たリポジトリの根。
const root = fileURLToPath(new URL("../../", import.meta.url));

// ---- 偽の世界（Slack・GitHub・wrangler と Cloudflare）----

const SECRETS = {
  SLACK_BOT_TOKEN: "xoxb-cloud-secret-1",
  SLACK_SIGNING_SECRET: "sign-secret-value-2",
  GITHUB_TOKEN: "github_pat_secret-value-3",
  GITHUB_WEBHOOK_SECRET: "hook-secret-value-4",
};
const SECRET_VALUES = Object.values(SECRETS);

/** Cloudflare で動いている受付の版（コード・秘密・変数を 1 つの版として持つ）。 */
interface WorkerVersion {
  /** 載せた wrangler の設定（vars を含む）。 */
  config: Record<string, unknown>;
  secrets: Record<string, string>;
}

interface World {
  /** deploy の最中に届く止める知らせ（Ctrl-C は前面の wrangler にも届き、wrangler は 130 で終わる。deploySpawnFails と一緒なら、知らせを受けた後に起動できない）。 */
  interruptDeploy?: "SIGINT" | "SIGTERM";
  /** interruptDeploy の知らせを受けても、wrangler は deploy を終えて（新しい版に切り替えて）0 で終わる（Q-D-104 の C5-14）。 */
  interruptedDeploySucceeds?: boolean;
  /**
   * wrangler deploy を呼ぶ前の段で止める知らせを届ける（Q-D-104 の C5-16）。auth.test は起動の検査の Slack への問い合わせ、
   * --version・whoami は wrangler の版とログインの確かめのとき。
   */
  interruptBefore?: { at: "auth.test" | "--version" | "whoami"; signal: "SIGINT" | "SIGTERM" };
  /**
   * 起動の検査の問い合わせ（Slack の auth.test・GitHub の課題の GET・POST）を返さないまま、問い合わせが出た後に止める知らせを届ける（#174）。
   * 返さない問い合わせは打ち切りの合図も見ない（届かないネットワークで fetch が返らない形）——待たずに終わるかは cloud deploy の側で決まる。
   */
  hangAt?: { at: "auth.test" | "GET issues" | "POST issues"; signal: "SIGINT" | "SIGTERM" };
  /** 止める知らせの受け手（cloud deploy が置いたもの）。 */
  signalHandlers: ((signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void)[];
  slack: "ok" | "down";
  github: "ok" | "down";
  /** 作業のリポジトリが非公開か（GET /repos/{owner}/{name} の応答）。 */
  repoPrivate?: boolean;
  /** 作られた Slack の発言・GitHub の課題・コメント・webhook の数（増えてはならない）。 */
  created: number;
  wrangler: { installed: boolean; version: string; loggedIn: boolean; failDeploy: boolean; url: string };
  /**
   * deploy を、この出力で code 1 にして失敗させる（#114）。switched なら、wrangler が版を切り替えた後（Cron の更新など）で落ちた形で、
   * 動いている受付は新しい版になる。
   */
  failDeployWith?: { stdout: string; stderr: string; switched: boolean };
  /** deploy のときだけ wrangler を起動できない（--version と whoami は通る。interruptDeploy があれば、その知らせを受け手に渡してから起動できない）。 */
  deploySpawnFails?: boolean;
  /** いま動いている受付（無ければ undefined）。 */
  current: WorkerVersion | undefined;
  /** deploy のたびに、wrangler が受け取った一時のファイル（中身と権限）。 */
  deployed: { configText: string; secretsText: string; secretsMode: number; configMode: number; dir: string; secretsDir: string; secretsDirMode: number }[];
}

function newWorld(): World {
  return {
    signalHandlers: [],
    slack: "ok",
    github: "ok",
    created: 0,
    wrangler: { installed: true, version: " ⛅️ wrangler 4.80.1", loggedIn: true, failDeploy: false, url: "https://spin-slackbot.example-sub.workers.dev" },
    current: undefined,
    deployed: [],
  };
}

/** 止める知らせを、いま置かれている受け手に渡す（受け手が無ければ何も起きない——本物なら node の既定で終わる）。 */
function interrupt(world: World, signal: "SIGINT" | "SIGTERM"): void {
  for (const h of [...world.signalHandlers]) h(signal);
}

class FakeHttp implements HttpClient {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly world: World) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    const w = this.world;
    if (w.hangAt !== undefined) {
      const at = req.url.startsWith("https://slack.com/api/") ? req.url.slice("https://slack.com/api/".length) : /\/issues(?:\?.*)?$/.test(req.url) ? `${req.method} issues` : "";
      if (at === w.hangAt.at) {
        const signal = w.hangAt.signal;
        // 問い合わせが出た後（返る前）に知らせが届く。
        setImmediate(() => interrupt(w, signal));
        return new Promise<HttpResponse>(() => undefined);
      }
    }
    const json = (status: number, body: unknown): HttpResponse => ({ status, body: JSON.stringify(body) });
    if (req.url.startsWith("https://slack.com/api/")) {
      if (w.slack === "down") throw new Error("fetch failed");
      const method = req.url.slice("https://slack.com/api/".length);
      if (method === "auth.test") {
        if (w.interruptBefore?.at === "auth.test") interrupt(w, w.interruptBefore.signal);
        return json(200, { ok: true, user: "mybot", user_id: "UBOT" });
      }
      if (method.startsWith("chat.")) w.created++;
      return json(200, { ok: false, error: "unknown_method" });
    }
    if (req.url.startsWith("https://api.github.com/")) {
      if (w.github === "down") throw new Error("fetch failed");
      if (/\/hooks/.test(req.url) || /\/comments/.test(req.url)) {
        if (req.method === "POST") w.created++;
        return json(201, {});
      }
      if (/\/repos\/[^/]+\/[^/]+$/.test(req.url)) return json(200, { private: w.repoPrivate });
      const m = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/issues(?:\?.*)?$/.exec(req.url);
      if (m) {
        if (req.method === "GET") return json(200, []);
        const body = JSON.parse(req.body ?? "{}") as { title?: string };
        if (body.title === undefined) return json(422, { message: "Validation Failed" });
        w.created++;
        return json(201, { number: 1 });
      }
    }
    return json(404, {});
  }
}

/** 偽の wrangler。deploy は、コード・秘密・変数を 1 つの版として切り替える（失敗させたら前の版のまま）。 */
function fakeWrangler(world: World): FakeProcessRunner {
  return new FakeProcessRunner((call: RecordedRun): RunResult => {
    const w = world.wrangler;
    if (call.command !== "wrangler") return { code: 127, stdout: "", stderr: `偽物が知らない呼び出し: ${call.command}` };
    if (!w.installed) throw Object.assign(new Error("spawn wrangler ENOENT"), { code: "ENOENT" });
    const a = call.args;
    if (world.interruptBefore !== undefined && world.interruptBefore.at === a[0]) interrupt(world, world.interruptBefore.signal);
    if (a[0] === "--version") return { code: 0, stdout: `${w.version}\n`, stderr: "" };
    if (a[0] === "whoami" && a[1] === "--json") {
      return w.loggedIn ? { code: 0, stdout: JSON.stringify({ loggedIn: true, authType: "OAuth Token", email: "x@example.com" }), stderr: "" } : { code: 1, stdout: JSON.stringify({ loggedIn: false }), stderr: "" };
    }
    if (a[0] === "deploy") {
      if (world.deploySpawnFails === true) {
        // 止める知らせも届く形は、wrangler deploy を呼んで起動しようとしているあいだに cloud deploy が知らせを受け、その後に起動できない（起動できなかった wrangler には届かない）。
        // 呼ぶ前（一時のフォルダを書いている間など）に受けたら、cloud deploy は wrangler deploy を呼ばない（Q-D-104 の C5-15）。
        if (world.interruptDeploy !== undefined) interrupt(world, world.interruptDeploy);
        throw Object.assign(new Error("spawn wrangler ENOENT"), { code: "ENOENT" });
      }
      const configPath = String(a[a.indexOf("--config") + 1]);
      const secretsPath = String(a[a.indexOf("--secrets-file") + 1]);
      const configText = readFileSync(configPath, "utf8");
      const secretsText = readFileSync(secretsPath, "utf8");
      world.deployed.push({
        configText,
        secretsText,
        secretsMode: statSync(secretsPath).mode & 0o777,
        configMode: statSync(configPath).mode & 0o777,
        dir: String(call.options?.cwd ?? ""),
        secretsDir: dirname(secretsPath),
        secretsDirMode: statSync(dirname(secretsPath)).mode & 0o777,
      });
      if (world.interruptDeploy !== undefined) {
        interrupt(world, world.interruptDeploy);
        if (world.interruptedDeploySucceeds !== true) return { code: 130, stdout: "", stderr: "" };
      }
      if (!w.loggedIn) return { code: 1, stdout: "", stderr: "✘ [ERROR] Not logged in." };
      if (w.failDeploy) return { code: 1, stdout: "Uploading...", stderr: "✘ [ERROR] A request to the Cloudflare API failed. (network)" };
      // 秘密は前の版に足し合わせる（wrangler の --secrets-file: 載せない秘密は消えない）。
      const next: WorkerVersion = {
        config: JSON.parse(configText) as Record<string, unknown>,
        secrets: { ...(world.current?.secrets ?? {}), ...(JSON.parse(secretsText) as Record<string, string>) },
      };
      const fail = world.failDeployWith;
      if (fail !== undefined) {
        if (fail.switched) world.current = next;
        return { code: 1, stdout: fail.stdout, stderr: fail.stderr };
      }
      world.current = next;
      return { code: 0, stdout: `Uploaded spin-slackbot (1.2 sec)\nDeployed spin-slackbot triggers (0.3 sec)\n  ${w.url}\n  schedule: */5 * * * *\nCurrent Version ID: 0000`, stderr: "" };
    }
    return { code: 1, stdout: "", stderr: `偽の wrangler が知らない指定: ${a.join(" ")}` };
  });
}

/**
 * 受付が依頼に反応するか——#103（G1）と合わせた形（平文の変数 SLACKBOT_SETTINGS の JSON。
 * 許可リストとチャンネルの ID は大文字小文字を区別せずに比べる）で、動いている版の設定を読む。
 */
function reacts(version: WorkerVersion | undefined, channel: string, user: string): boolean {
  if (version === undefined) return false;
  const vars = version.config.vars as Record<string, unknown> | undefined;
  const raw = vars?.[SETTINGS_VAR];
  if (typeof raw !== "string") return false;
  const settings = JSON.parse(raw) as { allowed_users: string[]; channels: { id: string; repo: string }[] };
  const has = (list: readonly string[], v: string) => list.some((x) => x.toLowerCase() === v.toLowerCase());
  return has(settings.allowed_users, user) && has(settings.channels.map((c) => c.id), channel);
}

// ---- 設定のファイル ----

const CLOUD_ENV = Object.entries(SECRETS)
  .map(([k, v]) => `${k}=${v}`)
  .join("\n") + "\n";
const CLOUD_CHANNELS = `allowed_users:
  - U0123456789
channels:
  - id: C0000000001
    repo: octo/one
`;

type T = { after(fn: () => void): void };

function tempDir(t: T, prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function tempHome(t: T, files: Record<string, string>): string {
  const home = tempDir(t, "slackbot-deploy-home-");
  writeConfig(home, files);
  return home;
}

function writeConfig(home: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    const path = join(home, ".config", "slackbot", name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  }
}

/** 配った受付のソースの代わり。wrangler の設定の元はリポジトリの worker/wrangler.json を写し、入口は空の入口を置く（入口は #103 が作る）。 */
function workerDir(t: T, withEntry = true): string {
  const dir = tempDir(t, "slackbot-deploy-worker-");
  cpSync(join(root, "worker", "wrangler.json"), join(dir, "wrangler.json"));
  if (withEntry) {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "index.ts"), "export default {};\n");
  }
  return dir;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
  http: FakeHttp;
  proc: FakeProcessRunner;
  tmpRoot: string;
}

async function deploy(t: T, home: string, world: World, options: { worker?: string; fs?: DeployFs; argv?: string[]; osTmp?: boolean } = {}): Promise<Run> {
  const http = new FakeHttp(world);
  const proc = fakeWrangler(world);
  // osTmp なら一時のフォルダの場所を渡さず、CLI の既定（OS の一時の置き場所）に任せる（C5-25）。
  const tmpRoot = options.osTmp === true ? tmpdir() : tempDir(t, "slackbot-deploy-tmp-");
  let stdout = "";
  let stderr = "";
  const code = await main(options.argv ?? ["cloud", "deploy"], { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) }, {
    home,
    cloud: {
      http,
      proc,
      realpath: async (p: string) => p,
      ...(options.osTmp === true ? {} : { tmpRoot }),
      workerDir: options.worker ?? workerDir(t),
      signals: (handler) => {
        world.signalHandlers.push(handler);
        return () => world.signalHandlers.splice(world.signalHandlers.indexOf(handler), 1);
      },
      ...(options.fs ? { fs: options.fs } : {}),
    },
  });
  // 止める知らせの受け手は、終わったら外す（node の既定の止め方に戻す）。
  assert.equal(world.signalHandlers.length, 0, "止める知らせの受け手が残った");
  // 原則 P-1: どの終わり方でも、出力に秘密の値を出さない。
  for (const s of SECRET_VALUES) assert.ok(!stdout.includes(s) && !stderr.includes(s), `秘密の値が出た: ${s}\n${stdout}${stderr}`);
  return { code, stdout, stderr, http, proc, tmpRoot };
}

const wranglerCalls = (r: Run) => r.proc.calls.filter((c) => c.command === "wrangler").map((c) => c.args[0]);
const deployCalls = (r: Run) => r.proc.calls.filter((c) => c.command === "wrangler" && c.args[0] === "deploy");

/** 何も載せていない: wrangler deploy を 1 度も呼ばず、動いている受付が変わらない。 */
function assertNothingDeployed(r: Run, world: World, before: WorkerVersion | undefined): void {
  assert.equal(deployCalls(r).length, 0, "wrangler deploy を呼んだ");
  assert.deepEqual(world.current, before);
}

// ---- テストケース（docs/v1/spec/cli.md の C5）----

test("C5-1: クラウドの形の設定が正しければ、受付を deploy し、Slack と GitHub に登録する URL を表示して 0 で終わる", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(wranglerCalls(r), ["--version", "whoami", "deploy"]);
  assert.ok(world.current !== undefined, "受付が deploy されていない");
  assert.deepEqual(world.current.secrets, SECRETS);
  assert.match(r.stdout, /Slack のアプリの送信先[^\n]*https:\/\/spin-slackbot\.example-sub\.workers\.dev/);
  assert.match(r.stdout, /GitHub の webhook[^\n]*https:\/\/spin-slackbot\.example-sub\.workers\.dev/);
  // 載せた設定: 入口は配った受付のソースの絶対パス、名前・Durable Object・Cron は元の設定のまま。
  const config = world.current.config;
  assert.equal(config.name, "spin-slackbot");
  assert.ok(typeof config.main === "string" && config.main.startsWith("/") && config.main.endsWith("/src/index.ts"), String(config.main));
  assert.deepEqual(config.durable_objects, { bindings: [{ name: "RECEPTION", class_name: "Reception" }] });
  assert.deepEqual(JSON.parse(String((config.vars as Record<string, unknown>)[SETTINGS_VAR])), { allowed_users: ["U0123456789"], channels: [{ id: "C0000000001", repo: "octo/one" }] });
});

test("C5-27: denied_users を書けば、許可リストと一緒に受付に載る", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": `denied_users: [U0000000009]\n${CLOUD_CHANNELS}` });
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  const settings = JSON.parse(String((world.current!.config.vars as Record<string, unknown>)[SETTINGS_VAR])) as Record<string, unknown>;
  assert.deepEqual(settings["denied_users"], ["U0000000009"]);
});

test("C5-28: auth: api_key を書けば、受付に載る", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": `auth: api_key\n${CLOUD_CHANNELS}` });
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  const settings = JSON.parse(String((world.current!.config.vars as Record<string, unknown>)[SETTINGS_VAR])) as Record<string, unknown>;
  assert.equal(settings["auth"], "api_key");
});

test("C5-2: クラウドの形の channels.yml に実行の方法が書いてあれば、そのチャンネルを名指して止まり、何も載せない", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": `${CLOUD_CHANNELS}    mode: cloud\n` });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /\[誤り\] 実行の方法と作業フォルダ: チャンネル C0000000001（1 番目）/);
  assertNothingDeployed(r, world, undefined);
  assert.deepEqual(wranglerCalls(r), [], "wrangler を呼んだ");
});

test("C5-3: deploy した後、秘密の値は載せた受付の設定・コマンドの引数・出力に無く、秘密のファイルは持ち主だけが読め、一時のフォルダは消えている", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  const [d] = world.deployed;
  assert.ok(d !== undefined);
  for (const s of SECRET_VALUES) {
    assert.ok(!d.configText.includes(s), `載せた wrangler の設定に秘密がある: ${s}`);
    assert.ok(!JSON.stringify(world.current?.config).includes(s), `受付の設定に秘密がある: ${s}`);
    for (const c of r.proc.calls) assert.ok(!c.args.some((a) => a.includes(s)), `コマンドの引数に秘密がある: ${c.args.join(" ")}`);
  }
  // 秘密は秘密（secrets）として載る。秘密の名前を平文の変数に入れない。
  assert.deepEqual(JSON.parse(d.secretsText), SECRETS);
  const vars = (world.current?.config.vars ?? {}) as Record<string, unknown>;
  for (const name of DEPLOY_SECRET_NAMES) assert.ok(!(name in vars), `平文の変数に ${name} がある`);
  assert.equal(d.secretsMode, 0o600);
  assert.equal(d.configMode, 0o600);
  // 一時のフォルダは消え、一時の場所に何も残らない。
  assert.ok(!existsSync(d.dir), `一時のフォルダが残った: ${d.dir}`);
  assert.deepEqual(readdirSync(r.tmpRoot), []);
  // 載せる秘密の名前は、受付が読む秘密の名前と同じ。
  assert.deepEqual([...DEPLOY_SECRET_NAMES], [...WORKER_SECRET_NAMES]);
  // リポジトリ: wrangler の設定の元に秘密の名前の欄が無く、wrangler の手元の秘密のファイル（.dev.vars）は git が無視する。
  const base = readFileSync(join(root, "worker", "wrangler.json"), "utf8");
  for (const name of DEPLOY_SECRET_NAMES) assert.ok(!base.includes(name), `worker/wrangler.json に ${name} がある`);
  const ignore = readFileSync(join(root, ".gitignore"), "utf8").split("\n");
  assert.ok(ignore.includes(".dev.vars") && ignore.includes(".dev.vars.*"), ".gitignore に .dev.vars が無い");
});

test("C5-22: 止める知らせを受けずに wrangler deploy が 0 以外で終わると、一時のフォルダが残らず、0 以外で終わる", async (t) => {
  const world = newWorld();
  world.wrangler.failDeploy = true;
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.equal(world.deployed.length, 1);
  assert.ok(!existsSync(world.deployed[0]!.dir));
  assert.deepEqual(readdirSync(r.tmpRoot), []);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`C5-3: deploy の最中に止める知らせ（${signal}）が届いても、秘密を書いた一時のフォルダを消してから 0 以外で終わる`, async (t) => {
    const world = newWorld();
    world.interruptDeploy = signal;
    const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
    const r = await deploy(t, home, world);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, new RegExp(`止める知らせ（${signal}）を受けたので、一時のフォルダ（秘密を含む）を消してから止まった`));
    assert.equal(world.deployed.length, 1);
    assert.ok(!existsSync(world.deployed[0]!.dir));
    assert.deepEqual(readdirSync(r.tmpRoot), []);
    assert.equal(world.current, undefined);
  });
}

test("C5-4: wrangler が Cloudflare にログインしていなければ、知らせて 0 以外で終わり、deploy しない", async (t) => {
  const world = newWorld();
  world.wrangler.loggedIn = false;
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /ログインしていない/);
  assert.match(r.stderr, /wrangler login/);
  assert.deepEqual(wranglerCalls(r), ["--version", "whoami"]);
  assertNothingDeployed(r, world, undefined);
});

test("C5-5: channels.yml の許可リストに人を足して deploy すると、足した人の依頼に受付が反応する", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  assert.equal((await deploy(t, home, world)).code, 0);
  assert.equal(reacts(world.current, "C0000000001", "U0000000NEW"), false);
  writeConfig(home, { "cloud/channels.yml": CLOUD_CHANNELS.replace("  - U0123456789\n", "  - U0123456789\n  - U0000000NEW\n") });
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(reacts(world.current, "C0000000001", "U0000000NEW"), true);
  assert.equal(reacts(world.current, "C0000000001", "U0123456789"), true);
});

test("C5-6: 動いている受付がある・許可リストから 1 人消した設定の deploy が途中で失敗すると、受付は前の許可リスト・コード・秘密のまま動き、消した人にも反応する", async (t) => {
  const world = newWorld();
  const two = CLOUD_CHANNELS.replace("  - U0123456789\n", "  - U0123456789\n  - U0000000OLD\n");
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": two });
  assert.equal((await deploy(t, home, world)).code, 0);
  const before = structuredClone(world.current);
  assert.equal(reacts(before, "C0000000001", "U0000000OLD"), true);

  writeConfig(home, { "cloud/channels.yml": CLOUD_CHANNELS, "cloud/.env": CLOUD_ENV.replace(SECRETS.GITHUB_TOKEN, "github_pat_rotated-value-5") });
  world.wrangler.failDeploy = true;
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /wrangler deploy に失敗した/);
  assert.match(r.stderr, /前のコード・前の秘密・前のチャンネルの設定のまま/);
  assert.doesNotMatch(r.stderr, /のままかは分からない/);
  assert.ok(!r.stderr.includes("github_pat_rotated-value-5"));
  // 秘密・設定・コードを別々に載せない: wrangler の書き込みは deploy の 1 回だけ（wrangler secret put・versions を呼ばない）。
  assert.deepEqual(wranglerCalls(r), ["--version", "whoami", "deploy"]);
  assert.deepEqual(world.current, before);
  assert.equal(reacts(world.current, "C0000000001", "U0000000OLD"), true);
});

const KEPT = /受付は前のコード・前の秘密・前のチャンネルの設定のまま動いている/;
const UNSURE = /受付が前の版（前のコード・前の秘密・前のチャンネルの設定）のままかは分からない/;
const LIST = /wrangler deployments list --name spin-slackbot（/;

/** 動いている受付（U0000000OLD を許す版）を置き、U0000000OLD を消した設定を deploy する手前まで進める。 */
async function withRunningWorker(t: T): Promise<{ world: World; home: string; before: WorkerVersion | undefined }> {
  const world = newWorld();
  const two = CLOUD_CHANNELS.replace("  - U0123456789\n", "  - U0123456789\n  - U0000000OLD\n");
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": two });
  assert.equal((await deploy(t, home, world)).code, 0);
  const before = structuredClone(world.current);
  writeConfig(home, { "cloud/channels.yml": CLOUD_CHANNELS });
  return { world, home, before };
}

const SWITCHED_OUTPUTS: { name: string; stdout: string; stderr: string }[] = [
  {
    name: "Uploaded と Current Version ID を出した後に Cron の更新で落ちる",
    stdout: "Uploaded spin-slackbot (1.2 sec)\nDeployed spin-slackbot triggers (0.3 sec)\nCurrent Version ID: 1111",
    stderr: "✘ [ERROR] A request to the Cloudflare API (/accounts/x/workers/scripts/spin-slackbot/schedules) failed.",
  },
  { name: "Current Version ID だけを出して落ちる", stdout: "Current Version ID: 1111", stderr: "✘ [ERROR] schedules failed" },
  { name: "Uploaded だけを出して落ちる", stdout: "Total Upload: 12 KiB\nUploaded spin-slackbot (1.2 sec)", stderr: "✘ [ERROR] failed" },
  { name: "印を stderr に出して落ちる", stdout: "", stderr: "Uploaded spin-slackbot (1.2 sec)\nCurrent Version ID: 1111\n✘ [ERROR] failed" },
];

for (const out of SWITCHED_OUTPUTS) {
  test(`C5-12: deploy が版を切り替えた印を出した後に失敗する（${out.name}）と、前のままと言い切らず、wrangler deployments list で確かめるよう知らせる`, async (t) => {
    const { world, home } = await withRunningWorker(t);
    world.failDeployWith = { stdout: out.stdout, stderr: out.stderr, switched: true };
    const r = await deploy(t, home, world);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /wrangler deploy に失敗した/);
    assert.match(r.stderr, UNSURE);
    assert.match(r.stderr, LIST);
    assert.doesNotMatch(r.stderr, KEPT);
    // 言い切らない理由: 偽の Cloudflare では、新しい版（消した人がいない許可リスト）が既に動いている。
    assert.equal(reacts(world.current, "C0000000001", "U0000000OLD"), false);
  });
}

test("C5-6: deploy が版を切り替えた印を出す前に何も出さずに失敗すると、今までどおり受付は前のままと知らせる", async (t) => {
  const { world, home, before } = await withRunningWorker(t);
  world.failDeployWith = { stdout: "", stderr: "", switched: false };
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /wrangler deploy に失敗した/);
  assert.match(r.stderr, KEPT);
  assert.doesNotMatch(r.stderr, UNSURE);
  assert.deepEqual(world.current, before);
});

test("C5-6: deploy のときに wrangler を起動できなければ、受付は前のままと知らせる", async (t) => {
  const { world, home, before } = await withRunningWorker(t);
  world.deploySpawnFails = true;
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, KEPT);
  assert.doesNotMatch(r.stderr, UNSURE);
  assert.deepEqual(world.current, before);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`C5-13: deploy の最中に止める知らせ（${signal}）を受けると、版を切り替えた印が無くても前のままと言い切らず、wrangler deployments list で確かめるよう知らせる`, async (t) => {
    const { world, home } = await withRunningWorker(t);
    world.interruptDeploy = signal;
    const r = await deploy(t, home, world);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, UNSURE);
    assert.match(r.stderr, LIST);
    assert.doesNotMatch(r.stderr, KEPT);
    // 場面が作れている: wrangler deploy に一時のフォルダを渡し、印を出さずに止まった（130）。一時のフォルダは残らない。
    assert.equal(world.deployed.length, 2);
    assert.ok(!existsSync(world.deployed[1]!.dir), "一時のフォルダが残った");
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });

  test(`C5-13: 止める知らせ（${signal}）を受けた後に deploy の wrangler を起動できなくても、前のままと言い切らず、wrangler deployments list で確かめるよう知らせる`, async (t) => {
    const { world, home } = await withRunningWorker(t);
    world.interruptDeploy = signal;
    world.deploySpawnFails = true;
    const r = await deploy(t, home, world);
    assert.notEqual(r.code, 0);
    // 場面が作れている: 止める知らせを cloud deploy が受け、その後に deploy の wrangler を起動しようとして失敗した。
    assert.equal(deployCalls(r).length, 1);
    assert.match(r.stderr, new RegExp(`止める知らせ（${signal}）を受けた`));
    assert.match(r.stderr, /wrangler deploy に失敗した/);
    assert.match(r.stderr, UNSURE);
    assert.match(r.stderr, LIST);
    assert.doesNotMatch(r.stderr, KEPT);
    assert.deepEqual(readdirSync(r.tmpRoot), [], "一時のフォルダが残った");
  });

  test(`C5-13: deploy の最中に止める知らせ（${signal}）を受け、版を切り替えた印を出した後に wrangler が 0 以外で終わると、前のままと言い切らず、wrangler deployments list で確かめるよう知らせ、一時のフォルダが残らない`, async (t) => {
    const { world, home } = await withRunningWorker(t);
    world.interruptDeploy = signal;
    world.interruptedDeploySucceeds = true;
    // wrangler は Cron を更新した後に受付の URL を出してから落ちる。
    world.failDeployWith = {
      stdout: `Uploaded spin-slackbot (1.2 sec)\nDeployed spin-slackbot triggers (0.3 sec)\n  ${world.wrangler.url}\nCurrent Version ID: 1111`,
      stderr: "✘ [ERROR] interrupted",
      switched: true,
    };
    const r = await deploy(t, home, world);
    assert.equal(deployCalls(r).length, 1);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, UNSURE);
    assert.match(r.stderr, LIST);
    assert.doesNotMatch(r.stderr, KEPT);
    assert.doesNotMatch(r.stdout, SUCCESS);
    // 止める知らせを受けたので、wrangler の出力の終わりを見せるときも受付の URL を出さない（Q-D-104）。
    assert.ok(!r.stdout.includes(world.wrangler.url) && !r.stderr.includes(world.wrangler.url), `受付の URL を出した:\n${r.stderr}`);
    assert.match(r.stderr, /wrangler の出力の終わり:[\s\S]*Current Version ID: 1111/);
    assert.ok(!existsSync(world.deployed[1]!.dir), "一時のフォルダが残った");
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });
}

/** 成功として出す受付の URL の行（C5-1 の出力）。 */
const SUCCESS = /受付を deploy した|Slack のアプリの送信先|GitHub の webhook/;
/** wrangler deploy を呼ぶ前に止める知らせを受けたときの知らせ（Q-D-104）。 */
const HALTED = (signal: string) =>
  new RegExp(`止める知らせ（${signal}）を受けたので、wrangler deploy を呼ばずに、受付に何も載せずに止まった。続けるなら、もう一度 spin-slackbot cloud deploy を走らせる`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`C5-14: deploy の最中に止める知らせ（${signal}）を受けたが wrangler deploy は 0 で終わると、受付の URL を出さず、前の版のままかは分からないと知らせて 0 以外で終わる`, async (t) => {
    const { world, home } = await withRunningWorker(t);
    world.interruptDeploy = signal;
    world.interruptedDeploySucceeds = true;
    const r = await deploy(t, home, world);
    // 場面が作れている: wrangler deploy を呼び、その最中に止める知らせを受け、wrangler は新しい版に切り替えて 0 で終わった。
    assert.equal(deployCalls(r).length, 1);
    assert.equal(reacts(world.current, "C0000000001", "U0000000OLD"), false, "偽の Cloudflare では新しい版が動いている");
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.stdout, SUCCESS);
    assert.ok(!r.stdout.includes(world.wrangler.url) && !r.stderr.includes(world.wrangler.url), "受付の URL を出した");
    assert.match(r.stderr, new RegExp(`止める知らせ（${signal}）を受けた`));
    assert.match(r.stderr, UNSURE);
    assert.match(r.stderr, LIST);
    assert.doesNotMatch(r.stderr, KEPT);
    assert.ok(!existsSync(world.deployed[1]!.dir), "一時のフォルダが残った");
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });
}

for (const signal of ["SIGINT", "SIGTERM"] as const) for (const file of ["wrangler.json", "secrets.json"] as const) {
  test(`C5-15: 設定と秘密を一時のフォルダに書いているあいだ（${file} を書いた後）に止める知らせ（${signal}）を受けると、wrangler deploy を呼ばず、何も載せずに止まったと知らせて 0 以外で終わり、一時のフォルダが残らない`, async (t) => {
    const { world, home, before } = await withRunningWorker(t);
    const real = await createNodeDeployFs();
    let made: string | undefined;
    let written = 0;
    const fs: DeployFs = {
      ...real,
      makeTempDir: async (root) => (made = await real.makeTempDir(root)),
      writeFile: async (path, text, mode) => {
        await real.writeFile(path, text, mode);
        written++;
        if (path.endsWith(file)) interrupt(world, signal);
      },
    };
    const r = await deploy(t, home, world, { fs });
    // 場面が作れている: 一時のフォルダに書いているあいだに知らせを受けた。
    assert.ok(written >= 1, "一時のフォルダに書く段まで進んでいない");
    assert.notEqual(r.code, 0);
    assertNothingDeployed(r, world, before);
    assert.match(r.stderr, HALTED(signal));
    assert.doesNotMatch(r.stderr, UNSURE);
    assert.doesNotMatch(r.stdout, SUCCESS);
    assert.ok(made !== undefined && !existsSync(made), "一時のフォルダが残った");
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });
}

const BEFORE_STAGES: { name: string; at: "auth.test" | "--version" | "whoami" | "makeTempDir" }[] = [
  { name: "起動の検査（Slack への問い合わせ）", at: "auth.test" },
  { name: "wrangler の版の確かめ", at: "--version" },
  { name: "wrangler のログインの確かめ", at: "whoami" },
  { name: "一時のフォルダを作る", at: "makeTempDir" },
];

for (const stage of BEFORE_STAGES) {
  test(`C5-16: wrangler deploy を呼ぶ前の段（${stage.name}）で止める知らせを受けると、wrangler deploy を呼ばず、何も載せずに止まったと知らせて 0 以外で終わる`, async (t) => {
    const { world, home, before } = await withRunningWorker(t);
    const real = await createNodeDeployFs();
    let made: string | undefined;
    let options: { fs?: DeployFs } = {};
    if (stage.at === "makeTempDir") {
      options = {
        fs: {
          ...real,
          makeTempDir: async (root) => {
            made = await real.makeTempDir(root);
            interrupt(world, "SIGINT");
            return made;
          },
        },
      };
    } else {
      world.interruptBefore = { at: stage.at, signal: "SIGINT" };
    }
    const r = await deploy(t, home, world, options);
    assert.notEqual(r.code, 0);
    assertNothingDeployed(r, world, before);
    assert.match(r.stderr, HALTED("SIGINT"));
    assert.doesNotMatch(r.stderr, UNSURE);
    assert.doesNotMatch(r.stdout, SUCCESS);
    if (made !== undefined) assert.ok(!existsSync(made), "一時のフォルダが残った");
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });
}

test("C5-16: 一時のフォルダを作っているあいだに止める知らせを受け、作れずに終わっても、wrangler deploy を呼ばず、何も載せずに止まったと知らせて 0 以外で終わる", async (t) => {
  const { world, home, before } = await withRunningWorker(t);
  const real = await createNodeDeployFs();
  const fs: DeployFs = {
    ...real,
    makeTempDir: async () => {
      interrupt(world, "SIGINT");
      throw new Error("EINTR: interrupted system call");
    },
  };
  const r = await deploy(t, home, world, { fs });
  assert.notEqual(r.code, 0);
  assertNothingDeployed(r, world, before);
  assert.match(r.stderr, HALTED("SIGINT"));
  assert.doesNotMatch(r.stderr, UNSURE);
  assert.doesNotMatch(r.stdout, SUCCESS);
  assert.deepEqual(readdirSync(r.tmpRoot), []);
});

const HANG_STAGES: { name: string; at: "auth.test" | "GET issues" | "POST issues"; signal: "SIGINT" | "SIGTERM"; url: string }[] = [
  { name: "Slack の auth.test", at: "auth.test", signal: "SIGINT", url: "POST https://slack.com/api/auth.test" },
  { name: "GitHub の課題を読む", at: "GET issues", signal: "SIGTERM", url: "GET https://api.github.com/repos/octo/one/issues" },
  { name: "GitHub の課題を書けるか", at: "POST issues", signal: "SIGINT", url: "POST https://api.github.com/repos/octo/one/issues" },
];

for (const stage of HANG_STAGES) {
  test(`C5-16: 起動の検査の問い合わせ（${stage.name}）が返らないまま止める知らせ（${stage.signal}）を受けると、問い合わせを待たずに、wrangler deploy を呼ばず、何も載せずに止まったと知らせて 0 以外で終わる（#174）`, { timeout: 5_000 }, async (t) => {
    const { world, home, before } = await withRunningWorker(t);
    // 作業のリポジトリを 2 つにする——知らせの後に、2 つ目のリポジトリへの問い合わせを始めないかも見る。
    writeConfig(home, { "cloud/channels.yml": `${CLOUD_CHANNELS}  - id: C0000000002\n    repo: octo/two\n` });
    world.hangAt = { at: stage.at, signal: stage.signal };
    const r = await deploy(t, home, world);
    assert.notEqual(r.code, 0);
    assertNothingDeployed(r, world, before);
    assert.match(r.stderr, HALTED(stage.signal));
    assert.doesNotMatch(r.stderr, UNSURE);
    assert.doesNotMatch(r.stdout, SUCCESS);
    // 返らない問い合わせが最後で、知らせの後に新しい問い合わせを始めていない。
    const touched = r.http.calls.map((c) => `${c.method} ${c.url.replace(/\?.*$/, "")}`);
    assert.equal(touched.at(-1), stage.url);
    assert.equal(touched.filter((u) => u === stage.url).length, 1);
    assert.ok(!touched.some((u) => u.includes("octo/two")), `知らせの後に問い合わせた: ${touched.join(", ")}`);
    assert.deepEqual(wranglerCalls(r), []);
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });
}

test("C5-7:クラウドの形で webhook の鍵が空なら、webhook の鍵を名指して止まり、何も載せない", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV.replace(`GITHUB_WEBHOOK_SECRET=${SECRETS.GITHUB_WEBHOOK_SECRET}`, "GITHUB_WEBHOOK_SECRET="), "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /\[誤り\] GitHub の webhook の鍵: [^\n]*GITHUB_WEBHOOK_SECRET/);
  assertNothingDeployed(r, world, undefined);
  assert.deepEqual(wranglerCalls(r), []);
});

test("C5-8: 設定が正しければ、Slack に発言せず、課題・コメント・webhook を作らず、設定のファイルを変えない", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const dir = join(home, ".config", "slackbot");
  const snapshot = () =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .sort()
      .map((p) => {
        const full = join(dir, p);
        return statSync(full).isDirectory() ? `${p}/` : `${p}=${readFileSync(full, "utf8")}@${statSync(full).mtimeMs}`;
      });
  const before = snapshot();
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(world.created, 0, "Slack の発言か GitHub の課題・コメント・webhook が増えた");
  const touched = r.http.calls.map((c) => `${c.method} ${c.url.replace(/\?.*$/, "")}`);
  assert.deepEqual(touched, ["POST https://slack.com/api/auth.test", "GET https://api.github.com/repos/octo/one/issues", "POST https://api.github.com/repos/octo/one/issues"]);
  assert.deepEqual(snapshot(), before);
});

test("C5-9: GitHub に届かなければ、GitHub のトークンの項目を誤りとして名指し、何も載せずに 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.github = "down";
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /\[誤り\] GitHub のトークン: 届かなかった/);
  assertNothingDeployed(r, world, undefined);
  assert.deepEqual(wranglerCalls(r), []);
});

test("C5-11: ~/.config/slackbot/cloud/ に設定のファイルが無ければ、spin-slackbot init --cloud を案内して 0 以外で終わり、何も載せない", async (t) => {
  const world = newWorld();
  // PC の形の設定だけがある（クラウドの形の設定は無い）。
  const home = tempHome(t, { ".env": "SLACK_BOT_TOKEN=xoxb-pc\n", "channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /\[誤り\] 設定のファイル: 無い: [^\n]*cloud\/\.env、[^\n]*cloud\/channels\.yml/);
  assert.match(r.stderr, /spin-slackbot init --cloud/);
  assert.doesNotMatch(r.stderr.replaceAll("spin-slackbot init --cloud", ""), /spin-slackbot init/);
  assertNothingDeployed(r, world, undefined);
  assert.deepEqual(wranglerCalls(r), []);
});

test("C5-10: Slack に届かなければ、Slack への接続の項目を誤りとして名指し、何も載せずに 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.slack = "down";
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /\[誤り\] Slack への接続: 届かなかった/);
  // クラウドの形の再検査は check --cloud だけを案内する（#123。PC の形の check とは案内しない）
  assert.match(r.stderr, /spin-slackbot check --cloud/);
  assert.doesNotMatch(r.stderr, /spin-slackbot check(?! --cloud)/);
  assertNothingDeployed(r, world, undefined);
  assert.deepEqual(wranglerCalls(r), []);
});

// ---- 仕様の「エラー」「境界値」「呼ぶ側の分岐」の付随（受入基準の表の外）----

/** wrangler deploy を呼ぶ前の段で止まったときの知らせ（cli.md C5「エラー」）。 */
const NOTHING = /何も載せずに止まった/;

test("C5-21: wrangler が無ければ、入れ方と、何も載せずに止まったと知らせて 0 以外で終わる", async (t) => {
  const world = newWorld();
  world.wrangler.installed = false;
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /wrangler（Cloudflare の CLI）を走らせられない/);
  assert.match(r.stderr, NOTHING);
  assert.deepEqual(wranglerCalls(r), ["--version"]);
  assertNothingDeployed(r, world, undefined);
});

/** wrangler --version の出力ごとの、版が古いとして止まるか（cli.md C5「エラー」・「境界の細部」）。 */
const VERSION_CASES: { id: string; name: string; output: string; old: string | undefined }[] = [
  { id: "C5-17", name: "4.74.0 ちょうどは、版が古いとして止まらず、deploy に進む", output: " ⛅️ wrangler 4.74.0", old: undefined },
  { id: "C5-18", name: "4.73.9 なら、版が古いと知らせ、wrangler deploy を呼ばずに、何も載せずに止まったと知らせて 0 以外で終わる", output: " ⛅️ wrangler 4.73.9", old: "4\\.73\\.9" },
  { id: "C5-19", name: "4.100.0 は版を数として比べるので、版が古いとして止まらず、deploy に進む", output: " ⛅️ wrangler 4.100.0", old: undefined },
  { id: "C5-20", name: "出力に版の番号が無ければ、版が古いとみなし、wrangler deploy を呼ばずに、何も載せずに止まったと知らせて 0 以外で終わる", output: " ⛅️ wrangler (version unknown)", old: "版が読めない" },
  {
    id: "C5-26",
    name: "出力が 4.73.9 (update available 4.80.0) なら、最初の番号 4.73.9 を読み、版が古いと知らせ、wrangler deploy を呼ばずに、何も載せずに止まったと知らせて 0 以外で終わる",
    output: "4.73.9 (update available 4.80.0)",
    old: "4\\.73\\.9",
  },
];

for (const c of VERSION_CASES) {
  test(`${c.id}: wrangler --version が ${c.output.trim()} のとき——${c.name}`, async (t) => {
    const world = newWorld();
    world.wrangler.version = c.output;
    const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
    const r = await deploy(t, home, world);
    if (c.old === undefined) {
      assert.equal(r.code, 0, r.stderr);
      assert.doesNotMatch(r.stderr, /wrangler の版が古い/);
      assert.deepEqual(wranglerCalls(r), ["--version", "whoami", "deploy"]);
      assert.ok(world.current !== undefined, "受付が deploy されていない");
    } else {
      assert.notEqual(r.code, 0);
      assert.match(r.stderr, new RegExp(`wrangler の版が古い（${c.old}。4\\.74\\.0 以上が要る）`));
      assert.match(r.stderr, NOTHING);
      assert.deepEqual(wranglerCalls(r), ["--version"]);
      assertNothingDeployed(r, world, undefined);
    }
  });
}

test("C5: 入れた spin-slackbot に受付の入口が無ければ、知らせて 0 以外で終わり、wrangler を呼ばない", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world, { worker: workerDir(t, false) });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /受付のソースが無い/);
  assert.deepEqual(wranglerCalls(r), []);
});

for (const file of ["wrangler.json", "secrets.json"] as const) {
  test(`C5-24: 一時のフォルダに設定（${file}）を書けなければ、wrangler deploy を呼ばずに、何も載せずに止まったと知らせて 0 以外で終わり、一時のフォルダが残らない`, async (t) => {
    const world = newWorld();
    const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
    const real = await createNodeDeployFs();
    let made: string | undefined;
    const fs: DeployFs = {
      ...real,
      makeTempDir: async (r) => (made = await real.makeTempDir(r)),
      writeFile: async (path, text, mode) => {
        if (path.endsWith(file)) throw new Error("ENOSPC: no space left on device");
        await real.writeFile(path, text, mode);
      },
    };
    const r = await deploy(t, home, world, { fs });
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /一時のフォルダに書けない/);
    assert.match(r.stderr, NOTHING);
    assertNothingDeployed(r, world, undefined);
    assert.ok(made !== undefined && !existsSync(made), "一時のフォルダが残った");
    assert.deepEqual(readdirSync(r.tmpRoot), []);
  });
}

test("C5-23: 止める知らせを受けずに deploy は通ったが一時のフォルダを消せなければ、受付の URL を出し、一時のフォルダのパスを知らせて 0 以外で終わる", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const real = await createNodeDeployFs();
  let made: string | undefined;
  const fs: DeployFs = {
    ...real,
    makeTempDir: async (r) => (made = await real.makeTempDir(r)),
    removeDir: async () => {
      throw new Error("EBUSY: resource busy or locked");
    },
  };
  t.after(() => (made !== undefined ? rmSync(made, { recursive: true, force: true }) : undefined));
  const r = await deploy(t, home, world, { fs });
  assert.notEqual(r.code, 0);
  assert.ok(world.current !== undefined, "deploy はされている");
  assert.match(r.stdout, /Slack のアプリの送信先[^\n]*https:\/\/spin-slackbot\.example-sub\.workers\.dev/);
  assert.match(r.stdout, /GitHub の webhook[^\n]*https:\/\/spin-slackbot\.example-sub\.workers\.dev/);
  assert.ok(made !== undefined && r.stderr.includes(`一時のフォルダ（秘密を含む）を消せなかった。手で消す: ${made}`), r.stderr);
});

test("C5-25: wrangler deploy を呼ぶ時点の、秘密を書いた一時のフォルダは OS の一時の置き場所の下にあり、cwd・入れた先・設定の置き場所の下に無く、フォルダもファイルも持ち主のほかは読めない", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const worker = workerDir(t);
  // 一時のフォルダの場所を渡さず、CLI の既定と本物の node:fs の口で作らせる。
  const r = await deploy(t, home, world, { worker, osTmp: true });
  assert.equal(r.code, 0, r.stderr);
  const [d] = world.deployed;
  assert.ok(d !== undefined);
  const inside = (dir: string, parent: string) => dir.startsWith(`${parent.replace(/\/+$/, "")}/`);
  assert.equal(d.secretsDir, d.dir, "秘密のファイルは wrangler に渡した一時のフォルダにある");
  assert.ok(inside(d.dir, tmpdir()), `OS の一時の置き場所（${tmpdir()}）の下に無い: ${d.dir}`);
  for (const [name, parent] of [["cwd", process.cwd()], ["入れた先（受付のソース）", worker], ["作業のリポジトリ（このリポジトリ）", root], ["設定の置き場所", home]] as const) {
    assert.ok(!inside(d.dir, parent), `${name} の下にある: ${d.dir}`);
  }
  assert.equal(d.secretsDirMode & 0o077, 0, `フォルダを持ち主のほかが読める: ${d.secretsDirMode.toString(8)}`);
  assert.equal(d.secretsMode & 0o077, 0, `秘密のファイルを持ち主のほかが読める: ${d.secretsMode.toString(8)}`);
  assert.equal(d.configMode & 0o077, 0, `設定のファイルを持ち主のほかが読める: ${d.configMode.toString(8)}`);
  assert.ok(!existsSync(d.dir), "一時のフォルダが残った");
});

test("C5: 同じ設定で 2 回走らせると、同じ物を載せ、受付の振る舞いは変わらない（境界値）", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const worker = workerDir(t);
  assert.equal((await deploy(t, home, world, { worker })).code, 0);
  const first = structuredClone(world.current);
  const r = await deploy(t, home, world, { worker });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(world.current, first);
  const [a, b] = world.deployed;
  assert.equal(a!.secretsText, b!.secretsText);
  assert.equal(a!.configText, b!.configText);
});

test("C5: wrangler の出力に受付の URL が無くても deploy は成功として 0 で終わり、Cloudflare の画面で見るよう知らせる", async (t) => {
  const world = newWorld();
  world.wrangler.url = "(no workers.dev route)";
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  const r = await deploy(t, home, world);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /URL（workers\.dev）が見つからなかった/);
});

test("C5: cloud の知らないサブコマンド・余計な指定は使い方の誤りで、何も呼ばない", async (t) => {
  const world = newWorld();
  const home = tempHome(t, { "cloud/.env": CLOUD_ENV, "cloud/channels.yml": CLOUD_CHANNELS });
  for (const argv of [["cloud"], ["cloud", "publish"], ["cloud", "deploy", "--force"]]) {
    const r = await deploy(t, home, world, { argv });
    assert.equal(r.code, 2, argv.join(" "));
    assert.match(r.stderr, /使い方: spin-slackbot/);
    assert.equal(r.proc.calls.length + r.http.calls.length, 0);
  }
});

test("C5: wrangler の出力の、版を切り替えた印の読み方", () => {
  assert.equal(mayHaveSwitched("Uploaded spin-slackbot (1.2 sec)"), true);
  assert.equal(mayHaveSwitched("x\nCurrent Version ID: 1111\n"), true);
  assert.equal(mayHaveSwitched("Uploading..."), false);
  assert.equal(mayHaveSwitched("Total Upload: 12 KiB / gzip: 3 KiB"), false);
  assert.equal(mayHaveSwitched(""), false);
});

test("C5: wrangler の版と URL の読み方", () => {
  assert.deepEqual(parseWranglerVersion(" ⛅️ wrangler 4.74.0 (update available 4.80.0)"), [4, 74, 0]);
  assert.deepEqual(parseWranglerVersion("4.173.1\n"), [4, 173, 1]);
  assert.equal(parseWranglerVersion("wrangler"), undefined);
  assert.equal(findWorkerUrl("Deployed\n  https://spin-slackbot.abc.workers.dev\n"), "https://spin-slackbot.abc.workers.dev");
  assert.equal(findWorkerUrl("https://example.com/"), undefined);
});

test("G6-11: Routines のチャンネルがあるときだけ、承認できる人を設定に、起動の URL とトークンを秘密に載せる", async (t) => {
  assert.deepEqual([...DEPLOY_ROUTINE_NAMES].sort(), [...ROUTINE_ENV_NAMES].sort());
  const routine = {
    ROUTINE_REFERENCE_URL: "https://api.anthropic.com/v1/claude_code/routines/trig_a/fire",
    ROUTINE_REFERENCE_TOKEN: "routine-token-a",
    ROUTINE_WRITE_URL: "https://api.anthropic.com/v1/claude_code/routines/trig_b/fire",
    ROUTINE_WRITE_TOKEN: "routine-token-b",
  };
  const env = CLOUD_ENV + Object.entries(routine).map(([k, v]) => `${k}=${v}\n`).join("");
  for (const [approvers, isPrivate, deployed] of [["[U0123456789]", true, true], ["[]", true, true], ["[U0123456789]", false, false], ["[U0NOTALLOWED]", true, false], ["U0123456789", true, false], ["", true, false]] as const) {
    const world = newWorld();
    world.repoPrivate = isPrivate;
    const home = tempHome(t, { "cloud/.env": env, "cloud/channels.yml": `${CLOUD_CHANNELS}    routine_approvers: ${approvers}\n` });
    const r = await deploy(t, home, world);
    assert.equal(world.deployed.length, deployed ? 1 : 0, `${approvers} ${isPrivate}\n${r.stderr}`);
    assert.doesNotMatch(r.stdout + r.stderr, /routine-token/);
    if (!deployed) continue;
    assert.deepEqual(JSON.parse(world.deployed[0]!.secretsText), { ...SECRETS, ...routine });
    assert.doesNotMatch(world.deployed[0]!.configText, /routine-token|trig_/);
    assert.match(world.deployed[0]!.configText, /routine_approvers/);
  }
});

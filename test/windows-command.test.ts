import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli.js";
import { deployConfig } from "../src/cloud-deploy.js";
import { createRealProcessRunner } from "../src/real.js";

const windows = { skip: process.platform !== "win32", timeout: 120_000 };
const root = fileURLToPath(new URL("../../", import.meta.url));

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "slackbot 空白 & "));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

/** 本物の npm で、空白を含む置き場所にダミーのコマンドを入れ、npm が作った .cmd だけを PATH の先頭に足す。 */
async function installWithNpm(t: TestContext, name: string, bin: string, write: (path: string) => void): Promise<string> {
  const dir = tempDir(t);
  const source = join(dir, "source");
  const prefix = join(dir, "npm prefix");
  mkdirSync(join(source, "bin"), { recursive: true });
  mkdirSync(prefix);
  writeFileSync(join(source, "package.json"), JSON.stringify({ name, version: "1.0.0", bin: { [name]: bin } }));
  write(join(source, bin));
  const installed = await createRealProcessRunner().run("npm", ["install", "--global", "--prefix", prefix, "--offline", "--no-audit", "--no-fund", source]);
  assert.equal(installed.code, 0, installed.stderr);
  assert.ok(existsSync(join(prefix, `${name}.cmd`)));
  assert.ok(!existsSync(join(prefix, `${name}.exe`)));
  const before = process.env.PATH;
  process.env.PATH = `${prefix}${delimiter}${before ?? ""}`;
  t.after(() => { process.env.PATH = before; });
  return dir;
}

const DUMMY_WRANGLER = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") console.log("4.74.0");
else if (args[0] === "whoami") console.log(JSON.stringify({ loggedIn: true }));
else if (args[0] === "deploy") {
  const config = JSON.parse(fs.readFileSync(args[args.indexOf("--config") + 1], "utf8"));
  JSON.parse(fs.readFileSync(args[args.indexOf("--secrets-file") + 1], "utf8"));
  if (!fs.existsSync(config.main)) process.exit(1);
  console.log("https://spin-slackbot.example-sub.workers.dev");
} else {
  console.log(JSON.stringify(args));
  process.exitCode = 3;
}
`;

test("C5-29: Windows で npm が作った wrangler.cmd を使い、空白を含むパスの設定で deploy して 0 で終わる", windows, async (t) => {
  const dir = await installWithNpm(t, "wrangler", "bin/wrangler.js", (path) => writeFileSync(path, DUMMY_WRANGLER));
  const config = join(dir, ".config", "slackbot", "cloud");
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, ".env"), "SLACK_BOT_TOKEN=xoxb-dummy\nSLACK_SIGNING_SECRET=dummy-sign\nGITHUB_TOKEN=github_pat_dummy\nGITHUB_WEBHOOK_SECRET=dummy-hook\n");
  writeFileSync(join(config, "channels.yml"), "allowed_users:\n  - U0123456789\nchannels:\n  - id: C0000000001\n    repo: octo/one\n");
  const worker = join(dir, "worker");
  await cp(join(root, "worker"), worker, { recursive: true });
  let stdout = "";
  let stderr = "";
  const code = await main(["cloud", "deploy"], { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) }, {
    home: dir,
    cloud: {
      http: {
        request: async (req) =>
          req.url.startsWith("https://slack.com/")
            ? { status: 200, body: JSON.stringify({ ok: true, user: "bot", user_id: "UBOT" }) }
            : { status: req.method === "GET" ? 200 : 422, body: req.method === "GET" ? "[]" : JSON.stringify({ message: "Validation Failed" }) },
      },
      tmpRoot: dir,
      workerDir: worker,
      signals: () => () => undefined,
    },
  });
  assert.equal(code, 0, stderr);
  assert.match(stdout, /https:\/\/spin-slackbot\.example-sub\.workers\.dev/);
});

test("C5-30: Windows で npm が作った .cmd のコマンドに、空白・引用符・記号・改行を含む引数をそのまま渡し、終了コードを返す", windows, async (t) => {
  await installWithNpm(t, "wrangler", "bin/wrangler.js", (path) => writeFileSync(path, DUMMY_WRANGLER));
  const args = ["echo", "C:\\a b\\", '文書 "A B"', "%PATH%", "a&b|c^d", "1 行目\n2 行目", ""];
  for (const processGroup of [false, true]) {
    const result = await createRealProcessRunner().run("wrangler", args, { processGroup });
    assert.equal(result.code, 3, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), args);
  }
});

test("C5-33: Windows で PATH に相対パスで足した wrangler.cmd を、別の作業ディレクトリからも起動できる", windows, async (t) => {
  const dir = await installWithNpm(t, "wrangler", "bin/wrangler.js", (path) => writeFileSync(path, DUMMY_WRANGLER));
  const before = process.cwd();
  process.env.PATH = `npm prefix${delimiter}${process.env.PATH ?? ""}`;
  process.chdir(dir);
  try {
    const result = await createRealProcessRunner().run("wrangler", ["--version"], { cwd: tmpdir() });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), "4.74.0");
  } finally {
    process.chdir(before);
  }
});

test("C4-52: Windows で npm が作った claude.cmd（中身は claude.exe）を起動できる", windows, async (t) => {
  await installWithNpm(t, "claude", "bin/claude.exe", (path) => copyFileSync(process.execPath, path));
  for (const processGroup of [false, true]) {
    const result = await createRealProcessRunner().run("claude", ["--version"], { processGroup });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), process.version);
  }
});

test("C5-31: Windows で本物の wrangler が、配る受付のソースと作った設定を読み込み、Cloudflare に接続しない dry-run を 0 で終える", { ...windows, skip: windows.skip || process.env.SLACKBOT_WRANGLER_DRY_RUN !== "1" }, async (t) => {
  const dir = tempDir(t);
  const worker = join(dir, "worker");
  await cp(join(root, "worker"), worker, { recursive: true });
  const config = join(dir, "wrangler.json");
  const secrets = join(dir, "secrets.json");
  const base = JSON.parse(readFileSync(join(worker, "wrangler.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(config, JSON.stringify(deployConfig(base, worker, { allowed_users: ["U0123456789"], channels: [{ id: "C0000000001", repo: "octo/one" }] })));
  writeFileSync(secrets, JSON.stringify({ SLACK_BOT_TOKEN: "dummy" }));
  const result = await createRealProcessRunner().run("wrangler", ["deploy", "--dry-run", "--config", config, "--secrets-file", secrets], { cwd: dir });
  assert.equal(result.code, 0, result.stdout + result.stderr);
});

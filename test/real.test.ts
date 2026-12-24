// 本物のプロセスの口（src/real.ts の createRealProcessRunner）のテスト。
// 外の世界（Slack・gh・claude）には繋がない。走らせる子は、このテストを走らせている node だけ。
import assert from "node:assert/strict";
import { win32 } from "node:path";
import { test } from "node:test";
import { createClaude, type ProcessRunner } from "../src/deps.js";
import { createRealProcessRunner, createRealProcessTable, resolveWindowsCommand } from "../src/real.js";

// SLACKBOT_NO_REAL=1 の環境を渡さずに作る（node だけを走らせるため）。
const run = (args: readonly string[], input?: string) =>
  createRealProcessRunner({}).run(process.execPath, args, input === undefined ? {} : { input });

// パイプの容量（数十 KB）より十分に大きい。子が読まずに終わると、書き込みが EPIPE になる。
const big = "x".repeat(20_000_000);

test("子が標準入力を読まずに終わっても（EPIPE）、落ちずに終了コードと標準エラーを返す", async () => {
  const result = await run(["-e", "process.stderr.write('bye'); process.exit(3)"], big);
  assert.deepEqual(result, { code: 3, stdout: "", stderr: "bye" });
});

test("子が標準入力を読まずに 0 で終わっても（EPIPE）、0 を返す", async () => {
  const result = await run(["-e", ""], big);
  assert.equal(result.code, 0);
});

test("陽性対照: 子が標準入力を読めば、渡した文字列が全部届く", async () => {
  const result = await run(
    ["-e", "let n = 0; process.stdin.on('data', (c) => (n += c.length)).on('end', () => process.stdout.write(String(n)))"],
    big,
  );
  assert.deepEqual(result, { code: 0, stdout: String(big.length), stderr: "" });
});

test("走らせられないコマンドは reject する", async () => {
  await assert.rejects(
    createRealProcessRunner({}).run("slackbot-no-such-command", [], { input: big }),
    (error: NodeJS.ErrnoException) => error.code === "ENOENT",
  );
});

// F2-6 の本物の側: 外す指定の変数は、親の環境にあっても子に渡らない。
const printEnv = "process.stdout.write(JSON.stringify([process.env.SLACK_BOT_TOKEN ?? null, process.env.SLACK_APP_TOKEN ?? null, process.env.SLACKBOT_KEEP ?? null]))";

test("外す指定の変数は、親の環境にあっても子に渡らず、ほかの変数は渡る", async (t) => {
  const saved = { a: process.env.SLACK_BOT_TOKEN, b: process.env.SLACK_APP_TOKEN, c: process.env.SLACKBOT_KEEP };
  t.after(() => {
    for (const [k, v] of [["SLACK_BOT_TOKEN", saved.a], ["SLACK_APP_TOKEN", saved.b], ["SLACKBOT_KEEP", saved.c]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  process.env.SLACK_APP_TOKEN = "xapp-test";
  process.env.SLACKBOT_KEEP = "keep";
  const runner = createRealProcessRunner({});
  const removed = await runner.run(process.execPath, ["-e", printEnv], { unsetEnv: ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"] });
  assert.deepEqual(JSON.parse(removed.stdout), [null, null, "keep"]);
  // 陽性対照: 外す指定が無ければ、親の環境がそのまま渡る（F1 の gh の呼び出しは今までどおり）。
  const kept = await runner.run(process.execPath, ["-e", printEnv]);
  assert.deepEqual(JSON.parse(kept.stdout), ["xoxb-test", "xapp-test", "keep"]);
  // 親の環境は変えない。
  assert.equal(process.env.SLACK_BOT_TOKEN, "xoxb-test");
});

test("Claude Code の口を本物のプロセスの口に載せると、claude の子に Slack のトークンが渡らない", async (t) => {
  const saved = process.env.SLACK_BOT_TOKEN;
  t.after(() => {
    if (saved === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = saved;
  });
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  const real = createRealProcessRunner({});
  // claude の代わりに node を走らせる（コマンドの名前だけ差し替え、渡す指定は Claude Code の口が決めたまま）。
  const asNode: ProcessRunner = { run: (_command, args, options) => real.run(process.execPath, ["-e", printEnv, "--", ...args], options) };
  const result = await createClaude(asNode).print("頼み文");
  assert.deepEqual(JSON.parse(result.stdout), [null, null, null]);
});

test("Windows のプロセス表は開始時刻を取得し、保存済み PID だけでは停止しない", async () => {
  const calls: string[][] = [];
  const table = createRealProcessTable({}, "win32", async (program, args) => {
    calls.push([program, ...args]);
    return "2026-12-18T01:23:45.1234567Z\r\n";
  });
  assert.equal((await table.startedAt(321))?.toISOString(), "2026-12-18T01:23:45.123Z");
  assert.match(calls[0]?.at(-1) ?? "", /Get-Process -Id 321 -ErrorAction Stop/);
  table.kill(321, "SIGTERM", true);
  assert.equal(calls.length, 1);
  assert.equal(table.groupAlive(321), false);
});

test("Windows で開始時刻を取得できなければ PID の照合を保留する", async () => {
  const table = createRealProcessTable({}, "win32", async () => { throw new Error("Access denied"); });
  assert.equal(await table.startedAt(321), undefined);
});

test("C6-8: Windows で npm は npm.cmd を直に起こさず、node で npm-cli.js を動かす形にし、見つからなければ起こせないものとする", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  const cli = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
  const args = ["install", "--global", "--prefix", "C:\\Users\\a b\\npm", "github:spin-dd/slackbot#v0.2.0"];
  // node.exe の隣の npm-cli.js
  assert.deepEqual(resolveWindowsCommand("npm", args, node, (p) => p === cli, {}), { command: node, args: [cli, ...args] });
  // npm の下で動いているときの npm_execpath が先
  const fromEnv = "D:\\npm\\bin\\npm-cli.js";
  assert.deepEqual(resolveWindowsCommand("npm", args, node, () => true, { npm_execpath: fromEnv }), { command: node, args: [fromEnv, ...args] });
  // どこにも無い
  assert.equal(resolveWindowsCommand("npm", args, node, () => false, {}), undefined);
  // npm 以外（gh・claude・git など）はそのまま
  assert.deepEqual(resolveWindowsCommand("gh", ["auth", "status"], node, () => false, {}), { command: "gh", args: ["auth", "status"] });
});

test("C5-32: Windows で PATH から見つけた .exe は、子の作業ディレクトリの同名のファイルに替わらないよう、絶対パスで起動する", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  const absolute = resolveWindowsCommand("claude", ["--version"], node, (p) => p === "C:\\tools\\claude.exe", { Path: "C:\\other;C:\\tools" });
  assert.deepEqual(absolute, { command: "C:\\tools\\claude.exe", args: ["--version"] });
  const relative = resolveWindowsCommand("claude", [], node, (p) => p.endsWith("\\tools\\claude.exe"), { Path: "tools" });
  assert.ok(relative !== undefined && win32.isAbsolute(relative.command), relative?.command);
});

test("C6-8: Windows で npm を起こせないとき、本物の口は ENOENT で投げる（update が npm を確かめるよう知らせる）", { skip: process.platform === "win32" }, async () => {
  // 実機の Windows ではないので、npm-cli.js の無い環境（この PC では node.exe の隣に無い）を使い、起こす前に投げることだけを見る。
  const runner = createRealProcessRunner({ npm_execpath: undefined }, "win32");
  await assert.rejects(runner.run("npm", ["--version"]), (e: NodeJS.ErrnoException) => e.code === "ENOENT");
});

test("足す指定の変数は、外した後の子の環境にだけ入り、親の環境を変えない", async (t) => {
  t.after(() => delete process.env.SLACKBOT_KEEP);
  process.env.SLACKBOT_KEEP = "parent";
  const result = await createRealProcessRunner({}).run(process.execPath, ["-e", printEnv], { unsetEnv: ["SLACKBOT_KEEP"], setEnv: { SLACKBOT_KEEP: "child" } });
  assert.equal((JSON.parse(result.stdout) as unknown[])[2], "child");
  assert.equal(process.env.SLACKBOT_KEEP, "parent");
});

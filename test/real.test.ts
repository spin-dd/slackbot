// 本物のプロセスの口（src/real.ts の createRealProcessRunner）のテスト。
// 外の世界（Slack・gh・claude）には繋がない。走らせる子は、このテストを走らせている node だけ。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClaude, type ProcessRunner } from "../src/deps.js";
import { createRealProcessRunner, createRealProcessTable } from "../src/real.js";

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

test("Windows で期限の切れた作業は taskkill で子プロセスごと停止する", async () => {
  const abort = new AbortController();
  const calls: string[][] = [];
  let pid: number | undefined;
  const runner = createRealProcessRunner({}, "win32", async (program, args) => {
    calls.push([program, ...args]);
    const target = Number(args[1]);
    process.kill(target, "SIGKILL");
    return "";
  });
  const result = await runner.run(process.execPath, ["-e", "setInterval(() => {}, 1_000)"], {
    processGroup: true,
    signal: abort.signal,
    onSpawn(childPid) {
      pid = childPid;
      abort.abort();
    },
  });
  assert.deepEqual(calls, [["taskkill.exe", "/PID", String(pid), "/T", "/F"]]);
  assert.notEqual(result.code, 0);
});

test("Windows のプロセス表は開始時刻を取得して停止処理の完了を待つ", async () => {
  const calls: string[][] = [];
  let finishKill: () => void = () => assert.fail("taskkill が呼ばれていない");
  const table = createRealProcessTable({}, "win32", async (program, args) => {
    calls.push([program, ...args]);
    if (program === "powershell.exe") return "2026-12-18T01:23:45.1234567Z\r\n";
    return new Promise<string>((resolve) => {
      finishKill = () => resolve("");
    });
  });
  assert.equal((await table.startedAt(321))?.toISOString(), "2026-12-18T01:23:45.123Z");
  assert.match(calls[0]?.at(-1) ?? "", /Get-Process -Id 321 -ErrorAction Stop/);
  const stopped = table.kill(321, "SIGTERM", true);
  assert.ok(stopped instanceof Promise);
  assert.deepEqual(calls[1], ["taskkill.exe", "/PID", "321", "/T", "/F"]);
  finishKill();
  await stopped;
  assert.equal(table.groupAlive(321), false);
});

test("Windows で開始時刻を取得できなければ PID の照合を保留する", async () => {
  const table = createRealProcessTable({}, "win32", async () => { throw new Error("Access denied"); });
  assert.equal(await table.startedAt(321), undefined);
});

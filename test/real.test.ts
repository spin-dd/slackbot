// 本物のプロセスの口（src/real.ts の createRealProcessRunner）のテスト。
// 外の世界（Slack・gh・claude）には繋がない。走らせる子は、このテストを走らせている node だけ。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRealProcessRunner } from "../src/real.js";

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

// 本物のプロセスの口（src/real.ts の createRealProcessRunner）の止める指定（F5 の時間の上限で local の claude -p を止める）。
// 外の世界には繋がない。走らせる子は、このテストを走らせている node だけ。
import assert from "node:assert/strict";
import { test } from "node:test";
import { STOP_KILL_AFTER_MS, createRealProcessRunner } from "../src/real.js";

const runner = () => createRealProcessRunner({});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 終わらない子。ready を標準エラーに書いてから待ち続ける。 */
const FOREVER = "process.stderr.write('ready'); setInterval(() => {}, 1000)";
/** SIGTERM を無視する子。 */
const IGNORE_TERM = "process.on('SIGTERM', () => {}); process.stderr.write('ready'); setInterval(() => {}, 1000)";

test("止める指定: 止める指定が出たら、終わらない子を止めて、呼び出しが 0 以外で返る", async () => {
  const controller = new AbortController();
  const started = Date.now();
  const running = runner().run(process.execPath, ["-e", FOREVER], { signal: controller.signal });
  await wait(300);
  controller.abort();
  const result = await running;
  assert.notEqual(result.code, 0);
  assert.ok(Date.now() - started < STOP_KILL_AFTER_MS, "SIGTERM で止まる（SIGKILL を待たない）");
});

test("止める指定: SIGTERM を無視する子も、待ってから SIGKILL で止める", { timeout: 15_000 }, async () => {
  const controller = new AbortController();
  const running = runner().run(process.execPath, ["-e", IGNORE_TERM], { signal: controller.signal });
  await wait(500); // 子が SIGTERM の受け手を置くまで
  const abortedAt = Date.now();
  controller.abort();
  const result = await running;
  assert.notEqual(result.code, 0);
  assert.equal(result.stderr, "ready");
  // 陽性対照: SIGTERM だけでは止まらなかった（SIGKILL を送るまでの待ちが過ぎてから返った）。
  assert.ok(Date.now() - abortedAt >= STOP_KILL_AFTER_MS - 200, `${Date.now() - abortedAt} ms で返った`);
});

test("止める指定: 呼ぶ前に止める指定が出ていれば、すぐ止める", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await runner().run(process.execPath, ["-e", FOREVER], { signal: controller.signal });
  assert.notEqual(result.code, 0);
});

test("止める指定: 止める指定を渡しても出さなければ、子は最後まで走り、終了コードと出力をそのまま返す", async () => {
  const controller = new AbortController();
  const result = await runner().run(process.execPath, ["-e", "process.stdout.write('done'); process.exit(4)"], { signal: controller.signal });
  assert.deepEqual(result, { code: 4, stdout: "done", stderr: "" });
  controller.abort(); // 終わった後に出しても何も起きない
});

test("止める指定: 子が止まれば、孫が標準出力を握っていても（close が来なくても）、呼び出しはすぐ返る", { timeout: 15_000 }, async () => {
  // 子は、標準出力を受け継ぐ孫（4 秒生きる）を起こしてから待ち続ける。
  const script =
    "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' }); setInterval(() => {}, 1000)";
  const controller = new AbortController();
  const running = runner().run(process.execPath, ["-e", script], { signal: controller.signal });
  await wait(500);
  const abortedAt = Date.now();
  controller.abort();
  const result = await running;
  assert.notEqual(result.code, 0);
  assert.ok(Date.now() - abortedAt < 2_000, `${Date.now() - abortedAt} ms で返った`);
});

test("止める指定: 子が自分で終わった後（孫が標準出力を握って close が来ていない）に止める指定が出ても、呼び出しはすぐ返る", { timeout: 15_000 }, async () => {
  const script = "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' }); setTimeout(() => process.exit(0), 100)";
  const controller = new AbortController();
  const running = runner().run(process.execPath, ["-e", script], { signal: controller.signal });
  await wait(600); // 子は 100 ms で終わっている
  const abortedAt = Date.now();
  controller.abort();
  const result = await running;
  assert.equal(result.code, 0);
  assert.ok(Date.now() - abortedAt < 2_000, `${Date.now() - abortedAt} ms で返った`);
});

// 本物のプロセスの口（src/real.ts の createRealProcessRunner）の止める指定（F5 の時間の上限で local の claude -p を止める）。
// 外の世界には繋がない。走らせる子は、このテストを走らせている node だけ。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { STOP_KILL_AFTER_MS, createRealProcessRunner, parseEtime } from "../src/real.js";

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

// ---- プロセスグループ（C2 slackbot start・#36。仕様の穴 Q-D-070 で推奨の A に決めた: 孫まで止める）----

/** 孫（終わらない node）を起こし、孫の pid を標準エラーに書いてから待ち続ける子。孫は標準入出力を握らない。 */
const SPAWN_GRANDCHILD =
  "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); process.stderr.write(String(c.pid)); setInterval(() => {}, 1000)";

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function untilDead(pid: number, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!isAlive(pid)) return true;
    await wait(50);
  }
  return !isAlive(pid);
}

test("R2: プロセスグループで起こした子が起こした孫も、止める指定で止まる（onSpawn は子の pid を受ける）", { timeout: 15_000 }, async () => {
  const controller = new AbortController();
  let spawned: number | undefined;
  const running = runner().run(process.execPath, ["-e", SPAWN_GRANDCHILD], {
    signal: controller.signal,
    processGroup: true,
    onSpawn: (pid) => (spawned = pid),
  });
  assert.equal(typeof spawned, "number", "起こした直後に pid を受ける");
  await wait(500); // 子が孫を起こすまで
  controller.abort();
  const result = await Promise.race([running, wait(STOP_KILL_AFTER_MS + 3_000).then(() => undefined)]);
  if (result === undefined) {
    // 止まらなかった: 子を残さずに落とす（子は孫を道連れにしない。孫の pid は分からない）
    if (spawned !== undefined && isAlive(spawned)) process.kill(spawned, "SIGKILL");
    assert.fail("止める指定で子が止まらない");
  }
  assert.notEqual(result.code, 0);
  const grandchild = Number(result.stderr);
  assert.ok(Number.isInteger(grandchild) && grandchild > 0, `孫の pid: ${result.stderr}`);
  assert.ok(await untilDead(grandchild, 3_000), "孫も止まる");
  assert.ok(!isAlive(spawned!), "子も止まる");
});

test("R2: 陽性対照: プロセスグループで起こさなければ、止める指定で子が止まっても孫は残る", { timeout: 15_000 }, async () => {
  const controller = new AbortController();
  const running = runner().run(process.execPath, ["-e", SPAWN_GRANDCHILD], { signal: controller.signal });
  await wait(500);
  controller.abort();
  const result = await running;
  const grandchild = Number(result.stderr);
  assert.ok(Number.isInteger(grandchild) && grandchild > 0, `孫の pid: ${result.stderr}`);
  try {
    assert.equal(await untilDead(grandchild, 1_000), false, "孫は残る（このテストの子は本当に孫を起こしている）");
  } finally {
    if (isAlive(grandchild)) process.kill(grandchild, "SIGKILL");
  }
});

test("R2: プロセスグループで起こした子が自分で終わった後（孫が標準出力を握って残る）に止める指定が出ても、孫も止まる", { timeout: 15_000 }, async () => {
  // 子は孫（標準出力を受け継ぐ・終わらない）を起こし、孫の pid を標準エラーに書いて 100 ms で終わる。
  const script =
    "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }); process.stderr.write(String(c.pid)); setTimeout(() => process.exit(0), 100)";
  const controller = new AbortController();
  let spawned: number | undefined;
  const running = runner().run(process.execPath, ["-e", script], { signal: controller.signal, processGroup: true, onSpawn: (pid) => (spawned = pid) });
  await wait(600); // 子は終わっている。孫が標準出力を握っているので close は来ない
  assert.ok(spawned !== undefined && !isAlive(spawned), "子はもう終わっている");
  controller.abort();
  const result = await Promise.race([running, wait(3_000).then(() => undefined)]);
  if (result === undefined) {
    try {
      process.kill(-spawned!, "SIGKILL");
    } catch {
      // 残っていない
    }
    assert.fail("止める指定の後に呼び出しが返らない");
  }
  const grandchild = Number(result.stderr);
  assert.ok(Number.isInteger(grandchild) && grandchild > 0, `孫の pid: ${result.stderr}`);
  const dead = await untilDead(grandchild, 3_000);
  if (!dead) process.kill(grandchild, "SIGKILL");
  assert.ok(dead, "子が残した孫も止まる");
});

// ---- 端末からのシグナル（#89）: 受付の gh は別のプロセスグループで起こすので、端末の Ctrl-C・端末を閉じたときの知らせが届かない ----

/**
 * 端末の前面のプロセスグループの先頭の代わり（bot の代わり）。本物の口で、別のプロセスグループで起こす子と起こさない子を 1 つずつ起こし、
 * 起こしたら "spawned" を標準エラーに書く。止める知らせは受けて書き留めるだけで終わらない。2 つの呼び出しの結果を JSON で標準出力に書く。
 * 子は 1.5 秒後に "done" を書いて終わる。process.argv[1] は src/real.js の URL。
 */
const TERMINAL_LEADER = `
const { createRealProcessRunner } = await import(process.argv[1]);
for (const s of ["SIGINT", "SIGHUP"]) process.on(s, () => process.stderr.write("leader-got-" + s + "\\n"));
const r = createRealProcessRunner({});
const child = "setTimeout(() => process.stdout.write('done'), 1500)";
const grouped = r.run(process.execPath, ["-e", child], { processGroup: true });
const plain = r.run(process.execPath, ["-e", child]);
process.stderr.write("spawned\\n");
process.stdout.write(JSON.stringify({ grouped: await grouped, plain: await plain }));
`;

for (const sig of ["SIGINT", "SIGHUP"] as const) {
  test(`I7: 本物のプロセス: 親のプロセスグループに ${sig} が届いても、別のプロセスグループで起こした子は止まらずに終わり、起こしていない子は止まる（#89）`, { timeout: 15_000 }, async () => {
    // 親（bot の代わり）を、このテストの node とは別のプロセスグループで起こす——そのグループに送る知らせが、端末が前面のグループに送る知らせの代わり。
    const leader = spawn(process.execPath, ["--input-type=module", "-e", TERMINAL_LEADER, new URL("../src/real.js", import.meta.url).href], {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    leader.stdout.setEncoding("utf8").on("data", (c: string) => (out += c));
    leader.stderr.setEncoding("utf8").on("data", (c: string) => (err += c));
    const closed = new Promise<number | null>((resolve) => leader.on("close", resolve));
    try {
      const end = Date.now() + 5_000;
      while (!err.includes("spawned") && Date.now() < end) await wait(20);
      assert.match(err, /spawned/, `親が子を起こした: ${err}`);
      process.kill(-leader.pid!, sig);
      const code = await Promise.race([closed, wait(8_000).then(() => "時間切れ" as const)]);
      assert.equal(code, 0, `親が終わる: ${err}`);
      assert.match(err, new RegExp(`leader-got-${sig}`), "親のグループに知らせが届いた（陽性対照）");
      const result = JSON.parse(out) as { grouped: { code: number; stdout: string }; plain: { code: number; stdout: string } };
      assert.notEqual(result.plain.code, 0, "別のグループで起こしていない子は止まる（陽性対照: 知らせは子にも届く宛先だった）");
      assert.equal(result.plain.stdout, "");
      assert.deepEqual([result.grouped.code, result.grouped.stdout], [0, "done"], "別のグループで起こした子は止まらずに終わる");
    } finally {
      try {
        process.kill(-leader.pid!, "SIGKILL");
      } catch {
        // もう居ない
      }
    }
  });
}

test("parseEtime: ps -o etime= の形（[[dd-]hh:]mm:ss）を秒にし、形が違えば undefined", () => {
  assert.equal(parseEtime("00:05"), 5);
  assert.equal(parseEtime("  12:34\n"), 12 * 60 + 34);
  assert.equal(parseEtime("01:02:03"), 3600 + 120 + 3);
  assert.equal(parseEtime("2-01:02:03"), 2 * 86_400 + 3600 + 120 + 3);
  assert.equal(parseEtime(""), undefined);
  assert.equal(parseEtime("abc"), undefined);
});

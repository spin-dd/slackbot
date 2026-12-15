import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// .build/test/worker/ から見たリポジトリの根。
const root = fileURLToPath(new URL("../../../", import.meta.url));
const workerSrc = join(root, "worker", "src");

/** 外の世界を直に呼ぶ形。受付の機能のコードは口（worker/src/deps.ts）を通す。本物を作る real.ts だけが呼んでよい。 */
// fetch は素の呼び出しと globalThis.・self. の呼び出しを見る。ほかのオブジェクトのメソッド（Durable Object の stub.fetch(…)）は外の世界を直に呼ぶ形ではないので見ない。
const DIRECT_CALLS: readonly RegExp[] = [/(?<![.\w$])fetch\s*\(|\b(globalThis|self)\s*\.\s*fetch\s*\(/, /\bDate\.now\s*\(/, /\bnew Date\s*\(\s*\)/, /\bset(Timeout|Interval)\s*\(/];

function directCalls(text: string): string[] {
  return DIRECT_CALLS.filter((p) => p.test(text)).map((p) => p.source);
}

test("受付の決まり: 陽性対照——fetch・Date.now・引数の無い new Date・setTimeout・setInterval の直の呼び出しを見つける", () => {
  assert.equal(directCalls("const r = await fetch(url);").length, 1);
  assert.equal(directCalls("const r = await globalThis.fetch(url);").length, 1);
  assert.equal(directCalls("const r = await self.fetch(url);").length, 1);
  assert.deepEqual(directCalls("const r = await stub.fetch(request);"), []);
  assert.equal(directCalls("const t = Date.now();").length, 1);
  assert.equal(directCalls("const d = new Date();").length, 1);
  assert.equal(directCalls("setTimeout(f, 10); setInterval(g, 10);").length, 1);
  assert.deepEqual(directCalls("const d = new Date(tick.scheduledTime); deps.clock.now(); send(request);"), []);
});

test("受付の決まり: worker/src の本物（real.ts）でないファイルは、外の世界を直に呼ばない", () => {
  // tsc が拾う拡張子（.ts・.mts・.cts・.tsx）を全部見る。
  const files = readdirSync(workerSrc, { recursive: true, encoding: "utf8" }).filter((f) => /\.[cm]?tsx?$/.test(f));
  assert.ok(files.includes("deps.ts"), "worker/src のファイルを読めている");
  for (const file of files.filter((f) => f !== "real.ts")) {
    assert.deepEqual(directCalls(readFileSync(join(workerSrc, file), "utf8")), [], file);
  }
});

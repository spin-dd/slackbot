import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// .build/test/worker/ から見たリポジトリの根。
const root = fileURLToPath(new URL("../../../", import.meta.url));
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
const workerSrc = join(root, "worker", "src");

/** tsc -p <tsconfig> を走らせる（ローカルの型の検査。外には繋がない）。 */
function typecheck(project: string): { status: number | null; output: string } {
  const r = spawnSync(process.execPath, [tsc, "-p", project], { cwd: root, encoding: "utf8" });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

test("受付の型: worker/src は Worker の環境の型（lib WebWorker・node の型なし）でコンパイルが通る", () => {
  const r = typecheck(join(root, "worker", "tsconfig.json"));
  assert.equal(r.status, 0, r.output);
});

test("受付の型: 陽性対照——同じ設定で node: の読み込みと process を使うファイルは落ちる", () => {
  const dir = mkdtempSync(join(tmpdir(), "slackbot-worker-tc-"));
  try {
    writeFileSync(join(dir, "bad.ts"), 'import { readFileSync } from "node:fs";\nexport const x = [readFileSync, process.env];\n');
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({ extends: join(root, "worker", "tsconfig.json"), include: [join(dir, "bad.ts")] }),
    );
    const r = typecheck(join(dir, "tsconfig.json"));
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.output, /node:fs/);
    assert.match(r.output, /'process'/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * 型の検査を素通りする node の持ち込み。三重スラッシュの参照は types: [] でも node の型を読み込むので、型の検査では止まらない
 * （/code-review #102 の 1 パス目の指摘 1）。ファイルを読んで止める。
 */
const NODE_IMPORTS: readonly RegExp[] = [
  /\/\/\/\s*<reference\s+(types|path|lib)\s*=/,
  /\bfrom\s+["']node:/,
  /\bimport\s*\(?\s*["']node:/,
  /\brequire\s*\(/,
];

function nodeImports(text: string): string[] {
  return NODE_IMPORTS.filter((p) => p.test(text)).map((p) => p.source);
}

test("受付の型: 陽性対照——三重スラッシュの参照・node: の読み込み・require を見つける", () => {
  assert.equal(nodeImports('/// <reference types="node" />\n').length, 1);
  assert.equal(nodeImports('import { readFileSync } from "node:fs";').length, 1);
  assert.equal(nodeImports('import "node:fs";').length, 1);
  assert.equal(nodeImports('const m = await import("node:fs");').length, 1);
  assert.equal(nodeImports('const fs = require("fs");').length, 1);
  assert.deepEqual(nodeImports('import { readSecrets } from "./env.js";\n// node の API は使わない'), []);
});

test("受付の型: worker/src は三重スラッシュの参照・node: の読み込み・require を書かない（型の検査を素通りさせない）", () => {
  const files = readdirSync(workerSrc, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  assert.ok(files.includes("deps.ts"), "worker/src のファイルを読めている");
  for (const file of files) {
    assert.deepEqual(nodeImports(readFileSync(join(workerSrc, file), "utf8")), [], file);
  }
});

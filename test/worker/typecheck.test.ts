import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// .build/test/worker/ から見たリポジトリの根。
const root = fileURLToPath(new URL("../../../", import.meta.url));
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
const workerProject = join(root, "worker", "tsconfig.json");

/** tsc を走らせる（ローカルの型の検査。外には繋がない）。 */
function runTsc(args: readonly string[]): { status: number | null; output: string } {
  const r = spawnSync(process.execPath, [tsc, ...args], { cwd: root, encoding: "utf8" });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

/** そのプロジェクトのプログラムに入るファイルのうち、node の型（@types/node）のもの。 */
function nodeTypeFiles(project: string): string[] {
  const r = runTsc(["-p", project, "--listFilesOnly"]);
  assert.equal(r.status, 0, r.output);
  return r.output.split("\n").filter((line) => /[\\/]@types[\\/]node[\\/]/.test(line));
}

/** worker/tsconfig.json を継ぐ一時のプロジェクトを作る。node_modules を見つけられるよう、根の .build/ の下に置く（.build/ は git が無視する）。 */
function withProject(files: Readonly<Record<string, string>>, check: (project: string) => void): void {
  mkdirSync(join(root, ".build"), { recursive: true });
  const dir = mkdtempSync(join(root, ".build", "worker-tc-"));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const project = join(dir, "tsconfig.json");
    writeFileSync(project, JSON.stringify({ extends: workerProject, include: Object.keys(files).map((name) => join(dir, name)) }));
    check(project);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("受付の型: worker/src は Worker の環境の型（lib WebWorker・node の型なし）でコンパイルが通る", () => {
  const r = runTsc(["-p", workerProject]);
  assert.equal(r.status, 0, r.output);
});

test("受付の型: 陽性対照——同じ設定で node: の読み込みと素の process を使うファイルは落ちる", () => {
  const dir = mkdtempSync(join(tmpdir(), "slackbot-worker-tc-"));
  try {
    writeFileSync(join(dir, "bad.ts"), 'import { readFileSync } from "node:fs";\nexport const x = [readFileSync, process.env];\n');
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ extends: workerProject, include: [join(dir, "bad.ts")] }));
    const r = runTsc(["-p", join(dir, "tsconfig.json")]);
    assert.notEqual(r.status, 0, r.output);
    assert.match(r.output, /node:fs/);
    assert.match(r.output, /'process'/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("受付の型: worker/src のプログラムに node の型（@types/node）が入らない（三重スラッシュの参照・import \"node\" で持ち込まない。拡張子に依らない）", () => {
  const r = runTsc(["-p", workerProject, "--listFilesOnly"]);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /worker[\\/]src[\\/]deps\.ts/, "プログラムのファイルの一覧を読めている");
  assert.deepEqual(nodeTypeFiles(workerProject), []);
});

test("受付の型: 陽性対照——三重スラッシュの参照（.mts）・import \"node\"（.ts）のどちらでも node の型が入ったと見つける", () => {
  withProject({ "shim.mts": '/// <reference types="node" />\nexport const x = process.env;\n' }, (project) => {
    assert.ok(nodeTypeFiles(project).length > 0, "三重スラッシュの参照");
  });
  withProject({ "bare.ts": 'import "node";\nexport const x = [process.env, Buffer.from("x")];\n' }, (project) => {
    assert.ok(nodeTypeFiles(project).length > 0, 'import "node"');
  });
  withProject({ "ok.cts": "export const x = 1;\n" }, (project) => {
    assert.deepEqual(nodeTypeFiles(project), [], "node の型を持ち込まないファイルでは見つけない");
  });
});

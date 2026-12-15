import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_USAGE, USAGE, main } from "../src/cli.js";

function run(argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = main(argv, { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, stdout, stderr };
}

test("--help と -h は使い方を標準出力に出して 0 で終わる", () => {
  for (const flag of ["--help", "-h"]) {
    assert.deepEqual(run([flag]), { code: 0, stdout: USAGE, stderr: "" });
  }
});

test("引数が無ければ、使い方を出して 0 以外で終わる", () => {
  const result = run([]);
  assert.equal(result.code, EXIT_USAGE);
  assert.notEqual(result.code, 0);
  assert.equal(result.stderr, USAGE);
});

test("知らないサブコマンドと指定は、使い方を出して 0 以外で終わる", () => {
  for (const arg of ["nope", "--nope"]) {
    const result = run([arg]);
    assert.equal(result.code, EXIT_USAGE);
    assert.match(result.stderr, /使い方: spin-slackbot/);
    assert.match(result.stderr, new RegExp(arg));
  }
});

test("init に知らない指定を付けたら、使い方を出して 0 以外で終わり、何も作らない", (t) => {
  const home = mkdtempSync(join(tmpdir(), "slackbot-cli-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const argv of [["init", "--nope"], ["init", "extra"], ["init", "--cloud", "--cloud"]]) {
    let stderr = "";
    const code = main(argv, { stdout: () => {}, stderr: (s) => (stderr += s) }, { home });
    const result = { code, stderr };
    assert.equal(result.code, EXIT_USAGE);
    assert.match(result.stderr, /使い方: spin-slackbot/);
    assert.deepEqual(readdirSync(home), []);
  }
});

test("check に知らない指定を付けたら、使い方を出して 0 以外で終わる", async () => {
  for (const argv of [["check", "--nope"], ["check", "extra"], ["check", "--cloud", "--cloud"]]) {
    let stderr = "";
    const code = await main(argv, { stdout: () => {}, stderr: (s) => (stderr += s) });
    assert.equal(code, EXIT_USAGE);
    assert.match(stderr, /使い方: spin-slackbot/);
  }
});

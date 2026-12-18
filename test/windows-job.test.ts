import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createRealProcessRunner, createRealProcessTable } from "../src/real.js";
import { WINDOWS_POWERSHELL } from "../src/windows-job.js";

const windows = { skip: process.platform !== "win32", timeout: 20_000 };
const runner = () => createRealProcessRunner({});

test("Windows PowerShell はコンソールを作らずにコマンドを実行できる", windows, () => {
  const command = Buffer.from("[Console]::Write('ready'); exit 7", "utf16le").toString("base64");
  const result = spawnSync(WINDOWS_POWERSHELL, ["-NoProfile", "-NonInteractive", "-EncodedCommand", command], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 5_000,
  });
  assert.equal(result.status, 7, result.stderr);
  assert.equal(result.stdout, "ready");
});

test("Windows Job Object 経由で引数と UTF-8 の標準入出力を渡す", windows, async () => {
  const input = "請求書の依頼\n".repeat(10_000);
  const program = "process.stdin.setEncoding('utf8'); process.stdout.write(process.argv[1]); process.stdin.pipe(process.stdout, {end:false}); process.stderr.write('確認'); process.exitCode = 3";
  const result = await runner().run(process.execPath, ["-e", program, "--", '文書 "A B"\n'], { processGroup: true, input });
  assert.equal(result.code, 3, result.stderr);
  assert.equal(result.stderr, "確認");
  assert.equal(result.stdout.length, ('文書 "A B"\n' + input).length);
  assert.equal(result.stdout, '文書 "A B"\n' + input);
});

const treeProgram = [
  "const fs = require('node:fs');",
  "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], { stdio: 'inherit', windowsHide: true });",
  "fs.writeFileSync(process.argv[1], String(child.pid));",
  "child.unref();",
  "if (process.argv[2] === 'wait') setInterval(() => {}, 60_000);",
].join("\n");

async function fixture(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "slackbot-job-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, "child.pid");
}

async function waitForPid(path: string): Promise<number> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (existsSync(path)) {
      const pid = Number(await readFile(path, "utf8"));
      if (pid > 0) return pid;
    }
    await delay(50);
  }
  throw new Error("The fixture did not start its child process");
}

test("Windows で起動したコマンドが終了すると標準出力を継承した子も停止する", windows, async (t) => {
  const path = await fixture(t);
  const result = await runner().run(process.execPath, ["-e", treeProgram, "--", path], { processGroup: true });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(createRealProcessTable({}).alive(Number(await readFile(path, "utf8"))), false);
});

test("Windows で取り消すと実行中のコマンドとその子が停止してから結果を返す", windows, async (t) => {
  const path = await fixture(t);
  const abort = new AbortController();
  t.after(() => abort.abort());
  const result = runner().run(process.execPath, ["-e", treeProgram, "--", path, "wait"], {
    processGroup: true,
    signal: abort.signal,
  });
  const pid = await Promise.race([
    waitForPid(path),
    result.then(({ code, stdout, stderr }) => assert.fail("CLI exited before the fixture: " + JSON.stringify({ code, stdout, stderr }))),
  ]);
  const table = createRealProcessTable({});
  assert.equal(table.alive(pid), true);
  abort.abort();
  assert.notEqual((await result).code, 0);
  assert.equal(table.alive(pid), false);
});

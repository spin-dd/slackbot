import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_FAILURE, EXIT_USAGE, USAGE, installedNpmPrefix, main } from "../src/cli.js";
import type { ProcessRunner } from "../src/deps.js";
import { createRealStopSignals } from "../src/real.js";
import { SERVICE_LABEL } from "../src/service.js";
import type { StopSignals } from "../src/start.js";
import { FakeProcessRunner } from "./fakes.js";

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

/** 止める知らせが来ない口（本物の口はテストでは作れない）。 */
const NO_SIGNALS: StopSignals = () => () => {};

const NPM_INSTALL = (prefix: string, tag: string) => ["npm", "install", "--global", "--prefix", prefix, `github:spin-dd/slackbot#${tag}`];

function updateIo() {
  const out = { stdout: "", stderr: "" };
  return { out, io: { stdout: (t: string) => (out.stdout += t), stderr: (t: string) => (out.stderr += t) } };
}

/**
 * 設定のフォルダと常駐の設定（macOS の LaunchAgents の plist。service.ts）を置いた一時のホームと、その中の全部（名前と中身）を写す口。
 * update が成功・失敗・止められたのどれでも、ホームの下を 1 つも変えないことを比べる（C6-2・C6-7・C6-12・C6-13）。
 */
function configHome(t: { after(fn: () => void): void }) {
  const home = mkdtempSync(join(tmpdir(), "slackbot-update-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".config", "slackbot");
  mkdirSync(join(dir, "cloud"), { recursive: true });
  writeFileSync(join(dir, ".env"), "SLACK_BOT_TOKEN=xoxb-dummy\n");
  writeFileSync(join(dir, "channels.yml"), "allowed_users: [U1]\n");
  writeFileSync(join(dir, "cloud", ".env"), "X=1\n");
  mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(join(home, "Library", "LaunchAgents", `${SERVICE_LABEL}.plist`), "<plist>常駐の設定</plist>\n");
  const snapshot = () => readdirSync(home, { recursive: true, withFileTypes: true }).map((e) => `${e.parentPath}/${e.name}:${e.isFile() ? readFileSync(join(e.parentPath, e.name), "utf8") : ""}`).sort();
  return { home, snapshot };
}

test("C6-1: update は指定した公開タグを npm のグローバルの置き場所に入れ直し、再起動で新しい版になると知らせて 0 で終わる", async () => {
  const proc = new FakeProcessRunner();
  const { out, io } = updateIo();
  assert.equal(await main(["update", "v0.2.0"], io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } }), 0);
  assert.deepEqual(proc.calls.map(({ command, args }) => [command, ...args]), [NPM_INSTALL("/custom/npm", "v0.2.0")]);
  assert.match(out.stdout, /v0\.2\.0/);
  assert.match(out.stdout, /再起動/);
  assert.equal(out.stderr, "");
});

test("C6-2: update が成功しても、設定のフォルダの中身と常駐の設定は変わらない", async (t) => {
  const { home, snapshot } = configHome(t);
  const before = snapshot();
  const proc = new FakeProcessRunner();
  assert.equal(await main(["update", "v0.2.0"], updateIo().io, { home, update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } }), 0);
  assert.deepEqual(snapshot(), before);
  assert.equal(proc.calls.length, 1);
});

test("C6-3: v の無いタグは、npm を動かさず、使い方を出して 0 以外で終わる", async () => {
  const proc = new FakeProcessRunner();
  const { out, io } = updateIo();
  const code = await main(["update", "0.2.0"], io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } });
  assert.equal(code, EXIT_USAGE);
  assert.notEqual(code, 0);
  assert.match(out.stderr, /使い方: spin-slackbot update/);
  assert.deepEqual(proc.calls, []);
});

test("C6-4: 先行版のタグは、npm を動かさず、使い方を出して 0 以外で終わる", async () => {
  const proc = new FakeProcessRunner();
  const { out, io } = updateIo();
  const code = await main(["update", "v0.2.0-rc.1"], io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } });
  assert.equal(code, EXIT_USAGE);
  assert.match(out.stderr, /使い方: spin-slackbot update/);
  assert.deepEqual(proc.calls, []);
});

test("C6-5: タグが無いときは、npm を動かさず、使い方を出して 0 以外で終わる", async () => {
  const proc = new FakeProcessRunner();
  const { out, io } = updateIo();
  const code = await main(["update"], io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } });
  assert.equal(code, EXIT_USAGE);
  assert.match(out.stderr, /使い方: spin-slackbot update/);
  assert.deepEqual(proc.calls, []);
});

test("C6-7: npm が 0 以外で終わったら、入れ直せなかったことと確かめることを知らせて 0 以外で終わり、設定は変わらない", async (t) => {
  const { home, snapshot } = configHome(t);
  const before = snapshot();
  const proc = new FakeProcessRunner(() => ({ code: 1, stdout: "", stderr: "npm error" }));
  const { out, io } = updateIo();
  const code = await main(["update", "v9.9.9"], io, { home, update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } });
  assert.equal(code, EXIT_FAILURE);
  assert.match(out.stderr, /更新できませんでした/);
  assert.match(out.stderr, /公開タグ/);
  assert.match(out.stderr, /npm の設定/);
  assert.equal(out.stdout, "");
  assert.deepEqual(snapshot(), before);
});

test("C6-8: npm を起動できないときは、npm を確かめるよう知らせて 0 以外で終わる", async () => {
  const proc = { run: async () => { throw Object.assign(new Error("spawn npm ENOENT"), { code: "ENOENT" }); } };
  const { out, io } = updateIo();
  const code = await main(["update", "v0.2.0"], io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } });
  assert.equal(code, EXIT_FAILURE);
  assert.match(out.stderr, /npm を実行できませんでした/);
  assert.match(out.stderr, /PATH/);
  assert.equal(out.stdout, "");
});

test("C6-9: npm のグローバルの置き場所から走らせていないときは、npm を動かさず、グローバルに入れた bot から走らせるよう知らせて 0 以外で終わる", async () => {
  const proc = new FakeProcessRunner();
  const { out, io } = updateIo();
  // prefix を渡さない: テストのビルド（.build/）は npm のグローバルの置き場所の外なので、見分けは「入れていない」になる。
  const code = await main(["update", "v0.2.0"], io, { update: { proc } });
  assert.equal(code, EXIT_FAILURE);
  assert.match(out.stderr, /グローバルにインストールした/);
  assert.deepEqual(proc.calls, []);
});

test("C6-9: npx のキャッシュ（Windows。lib が無い）から走らせていても、グローバルの置き場所とは見なさない", async () => {
  const npx = "C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\abc123\\node_modules\\slackbot\\dist\\bin.js";
  const global = "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\slackbot\\dist\\bin.js";
  // グローバルの置き場所の直下には npm が置く spin-slackbot.cmd がある。npx のキャッシュの直下には無い。
  const exists = (path: string) => path === "C:\\Users\\u\\AppData\\Roaming\\npm\\spin-slackbot.cmd";
  assert.equal(await installedNpmPrefix(npx, "win32", exists), undefined);
  assert.equal(await installedNpmPrefix(global, "win32", exists), "C:\\Users\\u\\AppData\\Roaming\\npm");
  const proc = new FakeProcessRunner();
  const { out, io } = updateIo();
  assert.equal(await main(["update", "v0.2.0"], io, { update: { proc, script: npx, platform: "win32", exists } }), EXIT_FAILURE);
  assert.deepEqual(proc.calls, []);
  assert.match(out.stderr, /グローバルにインストールした/);
});

test("C6-9: POSIX は lib/node_modules の下だけをグローバルの置き場所と見なす", async () => {
  assert.equal(await installedNpmPrefix("/usr/local/lib/node_modules/slackbot/dist/bin.js", "linux"), "/usr/local");
  assert.equal(await installedNpmPrefix("/home/u/.npm/_npx/abc/node_modules/slackbot/dist/bin.js", "linux"), undefined);
  assert.equal(await installedNpmPrefix("/home/u/work/slackbot/dist/bin.js", "linux"), undefined);
});

test("C6-10: v10.20.30 のように桁が増えたタグも通り、npm を動かす", async () => {
  const proc = new FakeProcessRunner();
  assert.equal(await main(["update", "v10.20.30"], updateIo().io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } }), 0);
  assert.deepEqual(proc.calls.map(({ command, args }) => [command, ...args]), [NPM_INSTALL("/custom/npm", "v10.20.30")]);
});

test("C6-11: update が成功しても、動いている bot は止めない（npm のほかのプロセスを起こさず、止める口も呼ばない）", async () => {
  const proc = new FakeProcessRunner();
  const terminated: number[] = [];
  const service = { supervisor: { terminate: (pid: number) => terminated.push(pid) } };
  assert.equal(await main(["update", "v0.2.0"], updateIo().io, { service, update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } }), 0);
  assert.deepEqual(proc.calls.map(({ command }) => command), ["npm"]);
  assert.deepEqual(terminated, []);
});

test("C6-12: 同じタグで続けて 2 回走らせても、どちらも同じ npm の入れ直しで 0 で終わり、設定は変わらない", async (t) => {
  const { home, snapshot } = configHome(t);
  const before = snapshot();
  const proc = new FakeProcessRunner();
  const env = { home, update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } };
  assert.equal(await main(["update", "v0.2.0"], updateIo().io, env), 0);
  assert.equal(await main(["update", "v0.2.0"], updateIo().io, env), 0);
  assert.deepEqual(proc.calls.map(({ command, args }) => [command, ...args]), [NPM_INSTALL("/custom/npm", "v0.2.0"), NPM_INSTALL("/custom/npm", "v0.2.0")]);
  assert.deepEqual(snapshot(), before);
});

test("C6-13: npm が終わる前に止める知らせを受けたら、入れ直せたか分からないことともう一度の実行を知らせて 0 以外で終わり、設定は変わらない", { timeout: 5000 }, async (t) => {
  const { home, snapshot } = configHome(t);
  const before = snapshot();
  let stopSignal: ((signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void) | undefined;
  let unsubscribed = false;
  const signals: StopSignals = (handler) => {
    stopSignal = handler;
    return () => {
      unsubscribed = true;
    };
  };
  let abortedNpm = false;
  // npm は止める指定が出るまで終わらない。止める指定が出たら（本物と同じに）子を止めて 0 以外で返す。
  const proc: ProcessRunner = {
    run: (_command, _args, options) =>
      new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () => {
          abortedNpm = true;
          resolve({ code: 1, stdout: "", stderr: "" });
        });
        stopSignal?.("SIGINT");
      }),
  };
  const { out, io } = updateIo();
  const code = await main(["update", "v0.2.0"], io, { home, update: { proc, prefix: "/custom/npm", signals } });
  assert.notEqual(code, 0);
  assert.equal(abortedNpm, true);
  assert.equal(unsubscribed, true);
  assert.match(out.stderr, /入れ直せたかは分かりません/);
  assert.match(out.stderr, /もう一度 spin-slackbot update v0\.2\.0 を実行/);
  assert.equal(out.stdout, "");
  assert.deepEqual(snapshot(), before);
});

test("C6-13: 止める知らせを受けたとき npm が 0 で終わってしまっても、成功として終えない", async () => {
  let stopSignal: ((signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void) | undefined;
  const proc: ProcessRunner = { run: async () => { stopSignal?.("SIGTERM"); return { code: 0, stdout: "", stderr: "" }; } };
  const { out, io } = updateIo();
  const code = await main(["update", "v0.2.0"], io, { update: { proc, prefix: "/custom/npm", signals: (h) => ((stopSignal = h), () => {}) } });
  assert.notEqual(code, 0);
  assert.match(out.stderr, /入れ直せたかは分かりません/);
  assert.equal(out.stdout, "");
});

test("C6-13: 止める知らせを受けた後に npm の呼び出しが投げても、入れ直せたか分からないことを知らせて 0 以外で終わる", { timeout: 5000 }, async () => {
  let stopSignal: ((signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void) | undefined;
  const proc: ProcessRunner = {
    run: async () => {
      stopSignal?.("SIGHUP");
      throw Object.assign(new Error("spawn npm EIO"), { code: "EIO" });
    },
  };
  const { out, io } = updateIo();
  const code = await main(["update", "v0.2.0"], io, { update: { proc, prefix: "/custom/npm", signals: (h) => ((stopSignal = h), () => {}) } });
  assert.notEqual(code, 0);
  assert.match(out.stderr, /入れ直せたかは分かりません/);
  assert.doesNotMatch(out.stderr, /PATH/);
  assert.equal(out.stdout, "");
});

test("C6-13: 本物の止める知らせの口（createRealStopSignals）でも、npm の終わる前の SIGINT で成功として終えず、3 つの受け手を外す", { timeout: 5000 }, async () => {
  const names = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const counts = () => names.map((n) => process.listenerCount(n));
  const before = counts();
  const beforeInt = process.listeners("SIGINT");
  const proc: ProcessRunner = {
    run: (_command, _args, options) =>
      new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () => resolve({ code: 1, stdout: "", stderr: "" }));
        assert.deepEqual(counts(), before.map((n) => n + 1));
        // 端末の Ctrl-C が届いたのと同じに、update が足した SIGINT の受け手だけを呼ぶ（プロセスは落とさず、test runner の受け手は呼ばない）。
        const added = process.listeners("SIGINT").filter((l) => !beforeInt.includes(l));
        assert.equal(added.length, 1);
        (added[0] as () => void)();
      }),
  };
  const { out, io } = updateIo();
  const code = await main(["update", "v0.2.0"], io, { update: { proc, prefix: "/custom/npm", signals: createRealStopSignals({}) } });
  assert.notEqual(code, 0);
  assert.match(out.stderr, /もう一度 spin-slackbot update v0\.2\.0 を実行/);
  assert.equal(out.stdout, "");
  assert.deepEqual(counts(), before);
});

/** 受け手を外した回数を数える止める知らせの口（成功・失敗・例外の経路でも外すことを見る）。 */
function countingSignals() {
  const state = { unsubscribed: 0 };
  const signals: StopSignals = () => () => {
    state.unsubscribed += 1;
  };
  return { state, signals };
}

test("C6-1: 成功したときも、止める知らせの受け手を外す", async () => {
  const { state, signals } = countingSignals();
  assert.equal(await main(["update", "v0.2.0"], updateIo().io, { update: { proc: new FakeProcessRunner(), prefix: "/custom/npm", signals } }), 0);
  assert.equal(state.unsubscribed, 1);
});

test("C6-7: npm が 0 以外で終わったときも、止める知らせの受け手を外す", async () => {
  const { state, signals } = countingSignals();
  const proc = new FakeProcessRunner(() => ({ code: 1, stdout: "", stderr: "" }));
  assert.equal(await main(["update", "v9.9.9"], updateIo().io, { update: { proc, prefix: "/custom/npm", signals } }), EXIT_FAILURE);
  assert.equal(state.unsubscribed, 1);
});

test("C6-8: npm の呼び出しが投げたときも、止める知らせの受け手を外す", async () => {
  const { state, signals } = countingSignals();
  const proc: ProcessRunner = { run: async () => { throw Object.assign(new Error("spawn npm ENOENT"), { code: "ENOENT" }); } };
  assert.equal(await main(["update", "v0.2.0"], updateIo().io, { update: { proc, prefix: "/custom/npm", signals } }), EXIT_FAILURE);
  assert.equal(state.unsubscribed, 1);
});

test("update は追加引数があるとき npm を実行しない", async () => {
  const proc = new FakeProcessRunner();
  assert.equal(await main(["update", "v0.2.0", "--force"], updateIo().io, { update: { proc, prefix: "/custom/npm", signals: NO_SIGNALS } }), EXIT_USAGE);
  assert.deepEqual(proc.calls, []);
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

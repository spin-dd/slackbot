import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NO_REAL_ENV,
  RealDepsForbiddenError,
  createRealClock,
  createRealDeps,
  createRealProcessRunner,
  createRealSlack,
} from "../src/real.js";
import { monotonicNow } from "../src/deps.js";
import { createFakeDeps } from "./fakes.js";

test("npm test は本物の口を作らせない（SLACKBOT_NO_REAL=1 で走る）", () => {
  assert.equal(process.env[NO_REAL_ENV], "1");
  assert.throws(() => createRealDeps(), RealDepsForbiddenError);
});

test("本物の口は、どれも SLACKBOT_NO_REAL=1 のとき作ると投げる", () => {
  const env = { [NO_REAL_ENV]: "1" };
  for (const create of [createRealDeps, createRealClock, createRealProcessRunner, createRealSlack]) {
    assert.throws(() => create(env), RealDepsForbiddenError);
  }
});

test("陽性対照: SLACKBOT_NO_REAL が無ければ本物の口を作れる（作るだけで何も呼ばない）", () => {
  const deps = createRealDeps({});
  assert.equal(typeof deps.proc.run, "function");
  assert.equal(typeof deps.github.gh, "function");
  assert.equal(typeof deps.claude.print, "function");
  assert.equal(typeof deps.slack.postMessage, "function");
  assert.ok(deps.clock.now() instanceof Date);
});

test("gh は偽のプロセスの口の上で走り、本物を呼ばない", async () => {
  const deps = createFakeDeps();
  await deps.github.gh(["issue", "view", "1"], { cwd: "/work" });
  assert.deepEqual(deps.proc.calls, [{ command: "gh", args: ["issue", "view", "1"], options: { cwd: "/work" } }]);
});

test("claude -p は偽のプロセスの口の上で走り、依頼の文を標準入力で渡す", async () => {
  const deps = createFakeDeps();
  await deps.claude.print("課題を直す", { cwd: "/work", args: ["--output-format", "json"] });
  assert.deepEqual(deps.proc.calls, [
    {
      command: "claude",
      args: ["-p", "--output-format", "json"],
      options: { input: "課題を直す", unsetEnv: ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"], cwd: "/work" },
    },
  ]);
});

test("claude --cloud は偽のプロセスの口の上で走り、頼み文を引数で渡し、Slack のトークンを外す", async () => {
  const deps = createFakeDeps();
  await deps.claude.cloud("課題を直す", { cwd: "/work" });
  assert.deepEqual(deps.proc.calls, [
    { command: "claude", args: ["--cloud", "課題を直す"], options: { unsetEnv: ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"], cwd: "/work" } },
  ]);
});

test("時計は差し替えられ、待っても実時間を使わない", async () => {
  const deps = createFakeDeps(new Date("2026-01-01T00:00:00Z"));
  await deps.clock.sleep(60_000);
  assert.equal(deps.clock.now().toISOString(), "2026-01-01T00:01:00.000Z");
});

test("Slack は差し替えられ、送った文を偽物が受け取る", async () => {
  const deps = createFakeDeps();
  await deps.slack.postMessage({ channel: "C1", text: "受け付けた", threadTs: "1.2" });
  assert.deepEqual(deps.slack.posted, [{ channel: "C1", text: "受け付けた", threadTs: "1.2" }]);
});

test("F7-21: （本物の時計）止める処理の待つ期限を数える単調時計の読み（monotonic）を本物の時計が持ち、sleep の間に進み、壁の時計とは別の読みである", async () => {
  const clock = createRealClock({});
  assert.equal(typeof clock.monotonic, "function");
  const m0 = monotonicNow(clock);
  assert.ok(Math.abs(m0 - Date.now()) > 1e9, "壁の時計（Date.now）の読みではない");
  await clock.sleep(20);
  const m1 = monotonicNow(clock);
  assert.ok(m1 - m0 >= 15, `sleep(20) の間に進む: ${m1 - m0}`);
  assert.ok(monotonicNow(clock) >= m1, "戻らない");
});

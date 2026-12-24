// C3 slackbot service install・uninstall（docs/v1/spec/cli.md の C3 のテストケース）と、#62 の F7-9（request.md の「F7 原則のテスト」）の入口からのテスト。
// 入口は main(["service", …])。launchd は test/service-fakes.ts の偽物（本物の launchctl は走らせない）、Slack・GitHub・Claude Code・git・プロセス表は
// test/start-fakes.ts の偽物。常駐の bot は偽の launchd が起こす見張り役（main(["service", "run"])）が、World の Bot（main(["start"])）として起こす。
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_FAILURE, EXIT_UNREACHABLE, EXIT_USAGE, main } from "../src/cli.js";
import { abortedIssueText } from "../src/journal.js";
import { EXIT_CRASH, RESTART_DELAY_MS, fromNpx, logPath, plistPath, plistText, runSupervisor, stableNodePath, type BotChild } from "../src/service.js";
import { createNodeServiceFs, exitCodeOf } from "../src/service-real.js";
import { BOT_TOKEN, CH_A, CH_B, ENV_OK, SECRETS, World, channelsYml, envWith, ts, type Bot } from "./start-fakes.js";
import { NODE, PATH_ENV, QuickClock, SCRIPT, ServiceWorld, type FakeChild, type Job } from "./service-fakes.js";

const A = CH_A.id!;
const CHANNELS_OK = channelsYml([CH_A, CH_B]);
const ENV_LIMIT_0 = envWith("TIME_LIMIT_MINUTES=0\n");
const NEW_SCRIPT = "/opt/slackbot-new/lib/node_modules/slackbot/dist/bin.js";

function setup(t: { after(fn: () => void): void }, env: string | undefined = ENV_OK, channels: string | undefined = CHANNELS_OK) {
  const w = new World(t);
  w.config(env, channels);
  return { w, s: new ServiceWorld(w) };
}

/** 依頼して、課題が立ち（n 番目）、claude が呼ばれるまで待つ（test/start.test.ts と同じ）。 */
async function request(w: World, bot: Bot, channel: string, n: number, issueNumber: number): Promise<void> {
  w.mention({ channel, ts: ts(n) });
  await bot.waitFor(() => w.postsTo(channel, ts(n), `課題 #${issueNumber} を作りました`).length === 1, `課題 #${issueNumber}`);
  const prompt = (c: World["procCalls"][number]) => c.options?.input ?? c.args.join(" ");
  await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "claude" && prompt(c).includes(ts(n))), `claude（依頼 ${n}）`);
}

const abortedPosts = (w: World, channel: string, n: number) => w.postsTo(channel, ts(n), "打ち切りました");
const abortedComments = (w: World, repo: string, issue: number) =>
  w.comments.filter((c) => c.repo === repo && c.number === String(issue) && c.body === abortedIssueText(issue));

/** job の n 番目の bot が起こされるまで待つ。 */
async function childOf(job: Job, n = 0): Promise<FakeChild> {
  for (let i = 0; i < 500; i += 1) {
    const c = job.children[n];
    if (c !== undefined) return c;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`見張り役が ${n + 1} 番目の bot を起こさない\n${job.log}`);
}

/** 常駐の bot が依頼を待つまで待つ。 */
async function readyChild(job: Job, n = 0): Promise<FakeChild> {
  const c = await childOf(job, n);
  await c.bot.untilReady();
  return c;
}

/** 見張り役が終わるまで待つ（止める処理の待ちのため、いまの bot の時計を進める）。 */
async function jobEnds(job: Job): Promise<number> {
  const c = job.child;
  if (c !== undefined) await c.bot.waitFor(() => job.code !== undefined, "見張り役が終わる", 1_000);
  return job.done;
}

/** install して、常駐の bot が依頼を待つまで進める。 */
async function installed(t: { after(fn: () => void): void }) {
  const { w, s } = setup(t);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  const job = s.launchd.job;
  assert.ok(job !== undefined, "常駐の job が起動していない");
  const child = await readyChild(job);
  return { w, s, job, child };
}

const plistFiles = (s: ServiceWorld) => readdirSync(join(s.world.home, "Library", "LaunchAgents"));
const verbs = (s: ServiceWorld) => s.launchd.calls.map((c) => c[0]);

function assertNoSecrets(text: string): void {
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `トークンの値が出た: ${secret}\n${text}`);
}

// ---- C3 のテストケース ----

test("C3-1: macOS・常駐なし・設定は正しい・bot が動いていないとき install すると、常駐の設定ができ、bot が起動する", async (t) => {
  const { s, job } = await installed(t);
  const plist = s.plist()!;
  assert.ok(plist.includes(`<string>${NODE}</string>`) && plist.includes(`<string>${SCRIPT}</string>`), plist);
  assert.match(plist, /<string>service<\/string>\s*<string>run<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\s*<false\/>/);
  assert.ok(plist.includes(`<string>${PATH_ENV}</string>`), "常駐の bot が gh・claude を見つける PATH");
  assert.deepEqual(plistFiles(s), ["com.github.spin-dd.slackbot.plist"]);
  assert.ok(s.launchd.loaded);
  assert.ok(job.child!.bot.ready, "bot が依頼を待っている");
  assert.deepEqual(verbs(s), ["print", "bootstrap"]);
});

test("C3-2: 常駐あり・別の場所に入れ直してから install すると、常駐の設定が新しい場所を指す", async (t) => {
  const { s } = await installed(t);
  s.scriptPath = NEW_SCRIPT;
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  const plist = s.plist()!;
  assert.ok(plist.includes(`<string>${NEW_SCRIPT}</string>`), plist);
  assert.ok(!plist.includes(SCRIPT), "前の場所を指していない");
  assert.deepEqual(plistFiles(s), ["com.github.spin-dd.slackbot.plist"]);
  // 次のログインで、新しい場所の設定が読み込まれる。
  s.launchd.login();
  assert.ok(s.launchd.job!.plist.includes(NEW_SCRIPT));
});

test("C3-3: 常駐あり・PC を再起動してログインすると、bot が起動し、依頼が通る", async (t) => {
  const { w, s } = await installed(t);
  s.launchd.login();
  const child = await readyChild(s.launchd.job!);
  await request(w, child.bot, A, 1, 1);
});

test("C3-4: 常駐あり・uninstall すると、常駐が止まり、常駐の設定が消え、.env と channels.yml は残る", async (t) => {
  const { w, s, job, child } = await installed(t);
  const r = await s.service("uninstall");
  assert.equal(r.code, 0, r.text);
  assert.equal(child.bot.code, 0, "bot は止める処理を通って 0 で終わった");
  assert.equal(job.code, 0);
  assert.ok(!s.launchd.loaded);
  assert.equal(s.plist(), undefined);
  assert.ok(existsSync(join(w.dir, ".env")) && existsSync(join(w.dir, "channels.yml")));
  assert.equal(s.launchd.spawned, 1, "起動し直されていない");
});

test("C3-5: 常駐なしで uninstall すると、無いことを知らせて 0 で終わる", async (t) => {
  const { s } = setup(t);
  const r = await s.service("uninstall");
  assert.equal(r.code, 0);
  assert.match(r.text, /常駐の設定は無い/);
  assert.deepEqual(verbs(s), ["print"]);
});

test("C3-6: 常駐あり・時間の上限が 0 でログインすると、bot は 0 以外で終わり、起動し直されない", async (t) => {
  const { w, s } = await installed(t);
  w.config(ENV_LIMIT_0, CHANNELS_OK);
  s.launchd.login();
  const job = s.launchd.job!;
  const child = await childOf(job);
  const code = await child.exited;
  assert.notEqual(code, 0);
  assert.match(child.bot.output(), /時間の上限/);
  assert.equal(await job.done, EXIT_FAILURE);
  assert.equal(job.children.length, 1, "起動し直されない");
  assert.deepEqual(s.launchd.clock.sleeps, []);
});

test("C3-7: npx で取得した slackbot から install すると、知らせて 0 以外で終わり、常駐の設定はできない", async (t) => {
  const { s } = setup(t);
  s.scriptPath = "/Users/someone/.npm/_npx/0a1b2c3d4e5f/node_modules/slackbot/dist/bin.js";
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.ok(r.text.includes("npm install -g github:spin-dd/slackbot#<タグ>"), r.text);
  assert.equal(s.plist(), undefined);
  assert.deepEqual(s.launchd.calls, []);
});

test("C3-8: Linux・時間の上限が 0 で install すると、対応していないと知らせて 0 以外で終わり、設定の誤りは知らせない", async (t) => {
  const { s } = setup(t, ENV_LIMIT_0);
  s.platform = "linux";
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /macOS だけに対応/);
  assert.ok(!r.text.includes("時間の上限"), r.text);
  assert.equal(s.plist(), undefined);
  assert.deepEqual(s.launchd.calls, []);
  assert.deepEqual(s.otherCalls, [], "設定を確かめていない");
});

test("C3-25: Linux・npx で取得した slackbot で install すると、対応していないことだけを知らせて 0 以外で終わり、npm install -g は案内せず、常駐の設定はできない", async (t) => {
  // 設定が正しいときも、時間の上限が 0（設定の誤り）のときも、OS が先に当たる
  for (const env of [ENV_OK, ENV_LIMIT_0]) {
    const { s } = setup(t, env);
    s.platform = "linux";
    s.scriptPath = "/home/someone/.npm/_npx/0a1b2c3d4e5f/node_modules/slackbot/dist/bin.js";
    const r = await s.service("install");
    assert.notEqual(r.code, 0);
    assert.match(r.text, /macOS だけに対応/);
    assert.ok(!r.text.includes("npm install -g"), r.text);
    assert.ok(!r.text.includes("npx"), r.text);
    assert.ok(!r.text.includes("時間の上限"), r.text);
    assert.equal(s.plist(), undefined);
    assert.deepEqual(s.launchd.calls, []);
    assert.equal(s.launchd.spawned, 0);
    assert.deepEqual(s.otherCalls, [], "設定を確かめていない");
  }
});

test("C3-26: macOS・npx で取得した slackbot・時間の上限が 0 で install すると、npx で取得したことだけを知らせて 0 以外で終わり、設定の誤りは知らせず、常駐の設定はできない", async (t) => {
  const { s } = setup(t, ENV_LIMIT_0);
  s.scriptPath = "/Users/someone/.npm/_npx/0a1b2c3d4e5f/node_modules/slackbot/dist/bin.js";
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.ok(r.text.includes("npm install -g github:spin-dd/slackbot#<タグ>"), r.text);
  assert.ok(!r.text.includes("時間の上限"), r.text);
  assert.doesNotMatch(r.text, /\[誤り\]/);
  assert.doesNotMatch(r.text, /macOS だけに対応/);
  assert.equal(s.plist(), undefined);
  assert.deepEqual(s.launchd.calls, []);
  assert.equal(s.launchd.spawned, 0);
  assert.deepEqual(s.otherCalls, [], "設定を確かめていない");
});

test("C3-27: 許可リストと拒否リストに同じ ID があるとき install すると、注意を知らせて 0 で終わり、常駐の設定ができる", async (t) => {
  const { s } = setup(t, ENV_OK, `denied_users: [U0123456789]\n${CHANNELS_OK}`);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /\[注意\] 拒否リスト/);
  assert.notEqual(s.plist(), undefined);
});

test("C3-9: 常駐あり・bot が異常終了すると、起動し直される", async (t) => {
  const { s, job, child } = await installed(t);
  child.crash();
  const again = await readyChild(job, 1);
  assert.ok(again.bot.ready);
  assert.deepEqual(s.launchd.clock.sleeps, [RESTART_DELAY_MS]);
  assert.equal(job.code, undefined, "見張り役は動き続ける");
});

test("C3-10: 常駐あり・設定は正しいとき、もう一度 install しても、常駐の設定は 1 つのままで、bot は 1 つだけ動く", async (t) => {
  const { w, s, child } = await installed(t);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(plistFiles(s), ["com.github.spin-dd.slackbot.plist"]);
  assert.equal(s.launchd.spawned, 1);
  assert.equal(child.bot.code, undefined, "動いている bot は止まっていない");
  assert.equal(w.openSockets().length, 1, "依頼を待つ bot は 1 つ");
  assert.ok(!verbs(s).includes("bootout"));
});

test("C3-11: 常駐あり・ネットワークがまだ使えないときにログインすると、つながらない値で止まった後に起動し直され、使えるようになったら依頼が通る", async (t) => {
  const { w, s } = await installed(t);
  w.slack = "down";
  s.launchd.clock.held = true;
  s.launchd.login();
  const job = s.launchd.job!;
  const first = await childOf(job);
  assert.equal(await first.exited, EXIT_UNREACHABLE);
  await first.bot.waitFor(() => s.launchd.clock.sleeps.length === 1, "起動し直しの待ち");
  assert.deepEqual(s.launchd.clock.sleeps, [RESTART_DELAY_MS]);
  w.slack = "ok";
  s.launchd.clock.release();
  const second = await readyChild(job, 1);
  await request(w, second.bot, A, 1, 1);
});

test("C3-12: 常駐あり・同じ設定の start を手で動かしているときにログインすると、常駐の bot は既に動いていると知らせて 0 以外で終わり、起動し直されない", async (t) => {
  const { w, s } = setup(t);
  const manual = w.bot();
  void manual.start();
  await manual.untilReady();
  assert.equal((await s.service("install")).code, 0);
  s.launchd.login();
  const job = s.launchd.job!;
  const child = await childOf(job);
  assert.equal(await child.exited, EXIT_FAILURE);
  assert.match(child.bot.output(), /既に動いている/);
  assert.equal(await job.done, EXIT_FAILURE);
  assert.equal(job.children.length, 1, "起動し直されない");
  assert.equal(manual.code, undefined, "手で動かしている bot は止まっていない");
});

test("C3-13: 常駐の設定のファイルはあるが launchd に読み込まれていないとき uninstall すると、常駐の設定が消え、0 で終わる", async (t) => {
  const { w, s } = setup(t);
  mkdirSync(join(w.home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(plistPath(w.home), plistText({ nodePath: NODE, scriptPath: SCRIPT, pathEnv: PATH_ENV, logPath: logPath(w.home) }));
  const r = await s.service("uninstall");
  assert.equal(r.code, 0, r.text);
  assert.equal(s.plist(), undefined);
  assert.deepEqual(verbs(s), ["print"], "読み込まれていないので外さない");
});

test("C3-14: 常駐あり・常駐の設定のファイルを消せないとき uninstall すると、消せないことを知らせて 0 以外で終わり、.env と channels.yml は残る", async (t) => {
  const { w, s } = await installed(t);
  s.fs.failRemove = true;
  const r = await s.service("uninstall");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /常駐の設定を消せなかった/);
  assert.ok(s.plist() !== undefined, "消せなかった設定は残る");
  assert.ok(existsSync(join(w.dir, ".env")) && existsSync(join(w.dir, "channels.yml")));
  // もう一度 uninstall を走らせれば、続きから消せる。
  s.fs.failRemove = false;
  const again = await s.service("uninstall");
  assert.equal(again.code, 0, again.text);
  assert.equal(s.plist(), undefined);
});

test("C3-15: macOS・常駐なし・時間の上限が 0 で install すると、時間の上限を名指して 0 以外で終わり、常駐の設定は作られず、bot は起動しない", async (t) => {
  const { s } = setup(t, ENV_LIMIT_0);
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /\[誤り\] 時間の上限:/);
  assert.equal(s.plist(), undefined);
  assert.deepEqual(s.launchd.calls, []);
  assert.equal(s.launchd.spawned, 0);
});

test("C3-16: 時間の上限が 0 で channels.yml にも誤りがあるとき install すると、2 つの誤りを全部並べて 0 以外で終わり、常駐の設定は作られない", async (t) => {
  const { s } = setup(t, ENV_LIMIT_0, channelsYml([{ ...CH_A, id: "#general" }]));
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /\[誤り\] 時間の上限:/);
  assert.match(r.text, /\[誤り\] チャンネルの ID:/);
  assert.equal(s.plist(), undefined);
  assert.deepEqual(s.launchd.calls, []);
});

test("C3-17: 常駐あり・bot が動いていて設定は正しいとき install すると、既に動いているとは知らせず 0 で終わり、設定は 1 つ、bot は止まらず、対応中の依頼は続く", async (t) => {
  const { w, s, child } = await installed(t);
  await request(w, child.bot, A, 1, 1);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.ok(!r.text.includes("既に動いている"), r.text);
  assert.deepEqual(plistFiles(s), ["com.github.spin-dd.slackbot.plist"]);
  assert.equal(child.bot.code, undefined, "止まっていない");
  assert.equal(s.launchd.spawned, 1, "起動し直されていない");
  assert.ok(!w.claudeRuns[0]!.ended, "対応中の依頼の claude -p は続く");
  assert.equal(abortedPosts(w, A, 1).length, 0);
  assert.ok(!verbs(s).includes("bootout") && verbs(s).filter((v) => v === "bootstrap").length === 1);
});

test("C3-18: 常駐あり・bot が動いていて時間の上限を 0 に書き換えて install すると、時間の上限を名指して 0 以外で終わり、常駐の設定と bot は変わらない", async (t) => {
  const { w, s, child } = await installed(t);
  const before = s.plist();
  w.config(ENV_LIMIT_0, CHANNELS_OK);
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /\[誤り\] 時間の上限:/);
  assert.equal(s.plist(), before);
  assert.equal(child.bot.code, undefined);
  assert.ok(child.bot.ready);
  assert.equal(s.launchd.spawned, 1);
  assert.deepEqual(verbs(s), ["print", "bootstrap"], "install の 2 回目は launchd に触れない");
});

test("C3-19: 常駐なし・手で start を動かしていて設定は正しいとき install すると、既に動いているとは知らせず 0 で終わり、設定が作られ、手の bot は止まらず、常駐の bot はその場では起動しない", async (t) => {
  const { w, s } = setup(t);
  const manual = w.bot();
  void manual.start();
  await manual.untilReady();
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.ok(!r.text.includes("既に動いている"), r.text);
  assert.ok(s.plist() !== undefined);
  assert.deepEqual(s.launchd.calls, [], "launchd に読み込ませない（その場で起動しない）");
  assert.equal(s.launchd.spawned, 0);
  assert.equal(manual.code, undefined);
  assert.equal(w.openSockets().length, 1);
});

test("C3-20: 常駐あり・bot が設定の誤りで止まった後に誤りを直して install すると、0 で終わり、設定は 1 つ、bot がその場で新しい設定で起動し、依頼が通る", async (t) => {
  const { w, s } = await installed(t);
  w.config(ENV_LIMIT_0, CHANNELS_OK);
  s.launchd.login();
  assert.equal(await s.launchd.job!.done, EXIT_FAILURE);
  assert.ok(s.launchd.loaded, "job は読み込まれたまま（動いていない）");
  w.config(envWith("TIME_LIMIT_MINUTES=45\n"), CHANNELS_OK);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(plistFiles(s), ["com.github.spin-dd.slackbot.plist"]);
  assert.deepEqual(verbs(s).slice(-3), ["print", "bootout", "bootstrap"]);
  const child = await readyChild(s.launchd.job!);
  assert.match(child.bot.output(), /時間の上限 45 分/, "新しい設定で起動した");
  await request(w, child.bot, A, 1, 1);
});

test("C3-21: 常駐の設定のファイルはあるが読み込まれていない・bot は動いていない・設定は正しいとき install すると、0 で終わり、設定は 1 つで読み込まれ、bot がその場で起動する", async (t) => {
  const { w, s } = setup(t);
  mkdirSync(join(w.home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(plistPath(w.home), plistText({ nodePath: NODE, scriptPath: SCRIPT, pathEnv: PATH_ENV, logPath: logPath(w.home) }));
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(plistFiles(s), ["com.github.spin-dd.slackbot.plist"]);
  assert.ok(s.launchd.loaded);
  assert.deepEqual(verbs(s), ["print", "bootstrap"]);
  await readyChild(s.launchd.job!);
});

test("C3-22: 常駐なし・SLACK_BOT_TOKEN を Slack が拒むとき install すると、0 で終わって設定ができ、bot はトークンの誤りで止まって起動し直されず、ログにトークンの値は出ない", async (t) => {
  const { w, s } = setup(t);
  w.rejectedTokens.add(BOT_TOKEN);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.ok(s.plist() !== undefined);
  const job = s.launchd.job!;
  const child = await childOf(job);
  assert.equal(await child.exited, EXIT_FAILURE);
  assert.equal(await job.done, EXIT_FAILURE);
  assert.equal(job.children.length, 1, "起動し直されない");
  assert.match(child.bot.output(), /SLACK_BOT_TOKEN/);
  assertNoSecrets(`${r.text}${job.log}${child.bot.output()}`);
});

test("C3-23: 常駐なし・ネットワークが切れているとき install すると、0 で終わって設定ができ、bot はつながらない値で止まった後に起動し直され、戻ったら依頼が通る", async (t) => {
  const { w, s } = setup(t);
  w.slack = "down";
  s.launchd.clock.held = true;
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.ok(s.plist() !== undefined);
  const job = s.launchd.job!;
  const first = await childOf(job);
  assert.equal(await first.exited, EXIT_UNREACHABLE);
  await first.bot.waitFor(() => s.launchd.clock.sleeps.length === 1, "起動し直しの待ち");
  w.slack = "ok";
  s.launchd.clock.release();
  const second = await readyChild(job, 1);
  await request(w, second.bot, A, 1, 1);
});

test("C3-24: 常駐あり・bot が動いていて常駐の設定のファイルを書き換えられないとき install すると、作り直せないと知らせて 0 以外で終わり、前の設定は残り、bot は止まらず起動し直されない", async (t) => {
  const { s, child } = await installed(t);
  const before = s.plist();
  s.fs.failWrite = true;
  s.scriptPath = NEW_SCRIPT;
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /作り直せない/);
  assert.equal(s.plist(), before);
  assert.equal(child.bot.code, undefined);
  assert.equal(s.launchd.spawned, 1);
  assert.deepEqual(verbs(s), ["print", "bootstrap"]);
});

// ---- #62 の F7-9 ----

test("F7-9: 常駐あり・local の依頼 1 が対応中に uninstall すると、bot と依頼 1 の claude -p が止まり、依頼 1 のスレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, s, job, child } = await installed(t);
  await request(w, child.bot, A, 1, 1);
  const r = await s.service("uninstall");
  assert.equal(r.code, 0, r.text);
  assert.equal(child.bot.code, 0, "bot は止める処理を通って止まった");
  assert.equal(job.code, 0);
  assert.ok(w.claudeRuns[0]!.ended, "依頼 1 の claude -p が止まった");
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  // 後で手で起動しても、書き直さない（1 回ずつのまま）。
  const later = w.bot();
  void later.start();
  await later.untilReady();
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  assert.equal(await later.stop(), 0);
});

test("F7-9: （launchd の bootout が job の終わりを待たずに返っても）uninstall は bot が止まるのを待ってから設定を消し、依頼 1 のスレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, s, job, child } = await installed(t);
  await request(w, child.bot, A, 1, 1);
  s.launchd.bootoutWaits = false;
  const r = await s.service("uninstall");
  assert.equal(r.code, 0, r.text);
  assert.equal(job.code, 0, "uninstall が終わった時点で見張り役は終わっている");
  assert.equal(child.bot.code, 0);
  assert.ok(w.claudeRuns[0]!.ended);
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  assert.equal(s.plist(), undefined);
});

test("C3-4: （bootout が待たずに返る launchd でも）uninstall が 0 で終わった時点で常駐は止まっている", async (t) => {
  const { s, job, child } = await installed(t);
  s.launchd.bootoutWaits = false;
  const r = await s.service("uninstall");
  assert.equal(r.code, 0, r.text);
  assert.equal(job.code, 0);
  assert.equal(child.bot.code, 0);
  assert.equal(s.plist(), undefined);
});

test("C3-20: （つながらずに止まった bot の起動し直しを見張り役が待っている間・bootout が待たずに返る launchd でも）install は 0 で終わり、bot がその場で起動する", async (t) => {
  const { w, s } = await installed(t);
  w.slack = "down";
  s.launchd.clock.held = true;
  s.launchd.login();
  const waiting = s.launchd.job!;
  assert.equal(await (await childOf(waiting)).exited, EXIT_UNREACHABLE);
  await waiting.child!.bot.waitFor(() => s.launchd.clock.sleeps.length === 1, "起動し直しの待ち");
  w.slack = "ok";
  s.launchd.bootoutWaits = false;
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.equal(waiting.code, 0, "待っていた見張り役は起動し直さずに終わった");
  assert.equal(waiting.children.length, 1);
  const child = await readyChild(s.launchd.job!);
  await request(w, child.bot, A, 1, 1);
});

test("C3-24: （launchd が読み込みを拒むとき）install は読み込ませられないと知らせて 0 以外で終わり、前の常駐の設定が残る・前が無ければ作りかけを残さない", async (t) => {
  const { w, s } = await installed(t);
  const before = s.plist();
  w.config(ENV_LIMIT_0, CHANNELS_OK);
  s.launchd.login();
  assert.equal(await s.launchd.job!.done, EXIT_FAILURE);
  w.config(ENV_OK, CHANNELS_OK);
  s.launchd.failBootstrap = true;
  s.scriptPath = NEW_SCRIPT;
  const r = await s.service("install");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /読み込ませられない/);
  assert.equal(s.plist(), before, "前の常駐の設定に戻した");
  // 常駐なしで読み込みを拒まれたら、作りかけの設定を残さない。
  const fresh = setup(t);
  fresh.s.launchd.failBootstrap = true;
  const r2 = await fresh.s.service("install");
  assert.notEqual(r2.code, 0);
  assert.equal(fresh.s.plist(), undefined);
});

test("I8: uninstall で launchd から外せないときは、止められなかったと知らせて 0 以外で終わり、常駐の設定と動いている bot は残る", async (t) => {
  const { s, child } = await installed(t);
  s.launchd.failBootout = true;
  const r = await s.service("uninstall");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /常駐を止められなかった/);
  assert.ok(s.plist() !== undefined);
  assert.equal(child.bot.code, undefined);
});

test("I8: uninstall で外した常駐の bot が止まらないときは、止められなかったと知らせて 0 以外で終わり、常駐の設定は残る（もう一度走らせれば消せる）", async (t) => {
  const { s, job } = await installed(t);
  s.launchd.ignoreTerm = true;
  const r = await s.service("uninstall");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /まだ動いている/);
  assert.ok(s.plist() !== undefined);
  assert.equal(job.code, undefined);
});

test("F7-9: （見張り役が止めるシグナルを 2 回受けても）bot には SIGTERM を 1 回だけ渡し、依頼 1 のスレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, job, child } = await installed(t);
  await request(w, child.bot, A, 1, 1);
  job.terminate();
  job.terminate();
  assert.equal(await jobEnds(job), 0);
  assert.equal(child.bot.code, 0, "bot は止める処理を通って 0 で終わった（2 回目のシグナルで待たずに終わっていない）");
  assert.ok(w.claudeRuns[0]!.ended);
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
});

// ---- 仕様の穴で決めた値（Q-D-080・Q-D-081） ----

test("Q-D-080: install の知らせと常駐の設定が、常駐の bot のログのファイル ~/Library/Logs/slackbot.log を指す", async (t) => {
  const { w, s } = setup(t);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  const log = join(w.home, "Library", "Logs", "slackbot.log");
  assert.ok(r.out.includes(log), r.out);
  assert.match(s.plist()!, new RegExp(`<key>StandardOutPath</key>\\s*<string>${log.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</string>`));
  assert.match(s.plist()!, /<key>StandardErrorPath<\/key>/);
});

test("Q-D-081: macOS 以外で uninstall すると、対応していないと知らせて 0 以外で終わり、何もしない", async (t) => {
  const { s } = setup(t);
  s.platform = "linux";
  const r = await s.service("uninstall");
  assert.notEqual(r.code, 0);
  assert.match(r.text, /macOS だけに対応/);
  assert.deepEqual(s.launchd.calls, []);
});

// ---- 入口と部品 ----

test("service に知らないサブコマンド・余分な指定・サブコマンド無しを渡すと、使い方を出して 0 以外で終わる", async () => {
  for (const argv of [["service"], ["service", "nope"], ["service", "install", "--force"], ["service", "uninstall", "x"]]) {
    let err = "";
    const code = await main(argv, { stdout: () => {}, stderr: (s) => (err += s) });
    assert.equal(code, EXIT_USAGE, argv.join(" "));
    assert.match(err, /使い方: spin-slackbot/);
  }
});

test("使い方の文に service install・uninstall が載る", async () => {
  let out = "";
  await main(["--help"], { stdout: (s) => (out += s), stderr: () => {} });
  assert.match(out, /service install/);
  assert.match(out, /service uninstall/);
});

test("service bot は、異常終了の受け手を置いてから start と同じに動く", async (t) => {
  const w = new World(t);
  w.config(ENV_OK, CHANNELS_OK);
  const bot = w.bot();
  let installedCrash = 0;
  const env = bot.env();
  env.service = { installCrashExit: () => (installedCrash += 1) };
  let out = "";
  const result = Promise.resolve(main(["service", "bot"], { stdout: (s) => (out += s), stderr: (s) => (out += s) }, env));
  await bot.waitFor(() => out.includes("依頼を待っている"), "依頼を待つ");
  assert.equal(installedCrash, 1);
  bot.signal("SIGTERM");
  await bot.waitFor(() => bot.exits.length > 0, "終わる", 1_000);
  assert.equal(await result, 0);
});

/** 見張り役を偽の子で走らせる。codes[i] は i 番目の子の終了コード。 */
async function supervise(codes: number[]): Promise<{ code: number; spawned: number; sleeps: number[]; log: string }> {
  const clock = new QuickClock();
  let spawned = 0;
  let log = "";
  const code = await runSupervisor({
    spawnBot: (): BotChild => {
      const c = codes[spawned] ?? 0;
      spawned += 1;
      return { pid: 1000 + spawned, exited: Promise.resolve(c) };
    },
    terminate: () => {},
    signals: () => () => {},
    clock,
    log: (line) => (log += `${line}\n`),
  });
  return { code, spawned, sleeps: clock.sleeps, log };
}

test("見張り役: つながらない値（3）・異常終了（70・シグナル 143）では起動し直し、0 では 0、1 では起動し直さずに 1 で終わる", async () => {
  assert.deepEqual(await supervise([0]).then((r) => [r.code, r.spawned]), [0, 1]);
  assert.deepEqual(await supervise([EXIT_FAILURE]).then((r) => [r.code, r.spawned, r.sleeps.length]), [EXIT_FAILURE, 1, 0]);
  const r = await supervise([EXIT_UNREACHABLE, EXIT_CRASH, 143, 0]);
  assert.deepEqual([r.code, r.spawned], [0, 4]);
  assert.deepEqual(r.sleeps, [RESTART_DELAY_MS, RESTART_DELAY_MS, RESTART_DELAY_MS]);
});

test("見張り役: 起動し直しを待っている間に止めるシグナルを受けたら、起動し直さずに 0 で終わる", async () => {
  const clock = new QuickClock();
  clock.held = true;
  let handler: ((s: "SIGINT" | "SIGTERM" | "SIGHUP") => void) | undefined;
  let spawned = 0;
  const done = runSupervisor({
    spawnBot: () => {
      spawned += 1;
      return { pid: 1, exited: Promise.resolve(EXIT_UNREACHABLE) };
    },
    terminate: () => assert.fail("子はもう終わっている"),
    signals: (h) => {
      handler = h;
      return () => (handler = undefined);
    },
    clock,
    log: () => {},
  });
  for (let i = 0; i < 100 && clock.sleeps.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  handler!("SIGTERM");
  assert.equal(await done, 0);
  assert.equal(spawned, 1);
  assert.equal(handler, undefined, "シグナルの受け手を外した");
});

test("npx の置き場所（~/.npm/_npx/<hash>/）にある slackbot だけを npx で取得したものとみなす", () => {
  assert.ok(fromNpx("/Users/a/.npm/_npx/9f8e/node_modules/slackbot/dist/bin.js"));
  assert.ok(!fromNpx(SCRIPT));
  assert.ok(!fromNpx("/Users/a/src/my_npx_tools/slackbot/dist/bin.js"));
});

test("常駐の設定の中身は、XML の特別な文字（& < > \" '）を置き換えて書く", () => {
  const text = plistText({ nodePath: "/a&b/<n>", scriptPath: `/x"y'z.js`, pathEnv: "/p&q", logPath: "/l>og" });
  assert.ok(text.includes("<string>/a&amp;b/&lt;n&gt;</string>"));
  assert.ok(text.includes("<string>/x&quot;y&apos;z.js</string>"));
  assert.ok(text.includes("<string>/p&amp;q</string>"));
  assert.ok(text.includes("<string>/l&gt;og</string>"));
  // PATH が無ければ EnvironmentVariables を書かない。
  assert.ok(!plistText({ nodePath: "/n", scriptPath: "/s", pathEnv: undefined, logPath: "/l" }).includes("EnvironmentVariables"));
});

test("本物の設定のファイルの口: 書けなければ前の中身が残り、書ければ置き換わり、消すのは無くても失敗しない", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "slackbot-service-fs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fs = createNodeServiceFs();
  const path = join(dir, "LaunchAgents", "x.plist");
  assert.equal(await fs.read(path), undefined);
  await fs.write(path, "one");
  assert.equal(readFileSync(path, "utf8"), "one");
  // 一時のファイルの場所にフォルダを置いて、書き込みを失敗させる。
  mkdirSync(`${path}.${process.pid}.tmp`);
  await assert.rejects(fs.write(path, "two"));
  assert.equal(readFileSync(path, "utf8"), "one", "前の中身が残る");
  rmSync(`${path}.${process.pid}.tmp`, { recursive: true });
  await fs.write(path, "three");
  assert.equal(readFileSync(path, "utf8"), "three");
  assert.deepEqual(readdirSync(join(dir, "LaunchAgents")), ["x.plist"], "一時のファイルを残さない");
  await fs.remove(path);
  await fs.remove(path);
  assert.equal(await fs.read(path), undefined);
});

test("子の終わり方から終了コードを作る（シグナルなら 128 + 番号）", () => {
  assert.equal(exitCodeOf(3, null), 3);
  assert.equal(exitCodeOf(null, "SIGTERM"), 143);
  assert.equal(exitCodeOf(null, "SIGKILL"), 137);
});

// ---- #87: 常駐の設定に書く node の場所は、node の版の更新で消えない場所 ----

/** 常駐の設定の ProgramArguments の 1 つ目（node の場所）。 */
function plistNode(plist: string): string | undefined {
  return /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(plist)?.[1];
}

/** 一時のフォルダに Homebrew の形（<prefix>/Cellar/node/<版>/bin/node と、そこを指す <prefix>/bin/node のリンク）を作る。 */
function homebrewNode(t: { after(fn: () => void): void }) {
  const prefix = mkdtempSync(join(tmpdir(), "slackbot-node-"));
  t.after(() => rmSync(prefix, { recursive: true, force: true }));
  const put = (version: string): string => {
    const real = join(prefix, "Cellar", "node", version, "bin", "node");
    mkdirSync(join(real, ".."), { recursive: true });
    writeFileSync(real, `node ${version}\n`);
    rmSync(join(prefix, "bin", "node"), { force: true });
    mkdirSync(join(prefix, "bin"), { recursive: true });
    symlinkSync(join("..", "Cellar", "node", version, "bin", "node"), join(prefix, "bin", "node"));
    return real;
  };
  /** 同じ入れ方での版の更新（brew upgrade node）: 古い版の場所を消し、リンクを新しい版へ張り替える。 */
  const upgrade = (from: string, to: string): string => {
    rmSync(join(prefix, "Cellar", "node", from), { recursive: true, force: true });
    return put(to);
  };
  return { prefix, put, upgrade };
}

/** ServiceWorld に Homebrew の node（本物のファイルと本物の realpath）を見せる。 */
function useHomebrewNode(s: ServiceWorld, prefix: string, execPath: string): void {
  s.nodePath = execPath;
  s.pathEnv = `/nonexistent-87/bin:relative/bin:${prefix}/bin:/usr/bin:/bin`;
  s.nodeRealpath = async (p) => (p.startsWith(prefix) ? await realpath(p) : undefined);
}

test("#87: Homebrew の node で install すると、常駐の設定は版つきの場所でなく <prefix>/bin/node を指し、版の更新の後もその場所が在って新しい版を指す", async (t) => {
  const { s } = setup(t);
  const brew = homebrewNode(t);
  const old = brew.put("26.8.2");
  useHomebrewNode(s, brew.prefix, old);
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  const node = plistNode(s.plist()!);
  assert.equal(node, join(brew.prefix, "bin", "node"), s.plist());
  assert.ok(s.plist()!.includes(`<string>${s.pathEnv}</string>`), "PATH はそのまま書く");
  // brew upgrade node: 古い版の場所が消えても、常駐の設定の node の場所は在り、新しい版を指す。
  const next = brew.upgrade("26.8.2", "26.9.0");
  assert.ok(!existsSync(old), "古い版の場所は消えた");
  assert.ok(existsSync(node!), `常駐の設定の node の場所が消えた: ${node}`);
  assert.equal(realpathSync(node!), realpathSync(next));
  // 常駐あり・bot が動いているときの作り直し（版の更新の後に打った install は新しい版の実体で動く）も同じ場所を書く。
  s.nodePath = next;
  await readyChild(s.launchd.job!);
  const again = await s.service("install");
  assert.equal(again.code, 0, again.text);
  assert.ok(again.out.includes("止めずに残した"), again.text);
  assert.equal(plistNode(s.plist()!), join(brew.prefix, "bin", "node"));
});

test("#87: 常駐の設定はあるが読み込まれていない・bot は動いていないとき install しても、常駐の設定は <prefix>/bin/node を指す", async (t) => {
  const { w, s } = setup(t);
  const brew = homebrewNode(t);
  useHomebrewNode(s, brew.prefix, brew.put("26.8.2"));
  mkdirSync(join(w.home, "Library", "LaunchAgents"), { recursive: true });
  writeFileSync(plistPath(w.home), plistText({ nodePath: NODE, scriptPath: SCRIPT, pathEnv: PATH_ENV, logPath: logPath(w.home) }));
  const r = await s.service("install");
  assert.equal(r.code, 0, r.text);
  assert.equal(plistNode(s.plist()!), join(brew.prefix, "bin", "node"));
  assert.ok(s.launchd.loaded);
  await readyChild(s.launchd.job!);
});

test("#87: node の場所は、PATH の絶対パスのフォルダの node のうち、いま動いている node と同じ実体を指す最初のもの（リンクを解かない）", async () => {
  const CELLAR = "/opt/homebrew/Cellar/node/26.8.2/bin/node";
  const links: Record<string, string> = {
    [CELLAR]: CELLAR,
    "/opt/homebrew/bin/node": CELLAR,
    "/opt/homebrew/opt/node/bin/node": CELLAR,
    "/usr/local/bin/node": "/usr/local/bin/node",
    "bin/node": CELLAR,
  };
  const rp = async (p: string) => {
    const v = links[p];
    if (v === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
    return v;
  };
  // 別の実体（/usr/local/bin/node）を飛ばし、同じ実体の最初の場所。
  assert.equal(await stableNodePath(CELLAR, "/usr/local/bin:/opt/homebrew/bin:/opt/homebrew/opt/node/bin:/usr/bin", rp), "/opt/homebrew/bin/node");
  assert.equal(await stableNodePath(CELLAR, "/opt/homebrew/opt/node/bin:/opt/homebrew/bin", rp), "/opt/homebrew/opt/node/bin/node");
  // 空の項・末尾の / があっても同じ。
  assert.equal(await stableNodePath(CELLAR, "::/opt/homebrew/bin/:", rp), "/opt/homebrew/bin/node");
  // 相対のフォルダは見ない（launchd の cwd で意味が変わる）。
  assert.equal(await stableNodePath(CELLAR, "bin:/opt/homebrew/bin", rp), "/opt/homebrew/bin/node");
  // いま動いている node そのものが PATH の上にあれば、その場所（前と同じ）。
  assert.equal(await stableNodePath("/usr/local/bin/node", "/usr/local/bin:/opt/homebrew/bin", rp), "/usr/local/bin/node");
});

test("#87: PATH の上に同じ実体の node が無いときは、いま動いている node の場所をそのまま使う（別の node を選ばない）", async () => {
  const CELLAR = "/opt/homebrew/Cellar/node/26.8.2/bin/node";
  const links: Record<string, string> = { [CELLAR]: CELLAR, "/usr/local/bin/node": "/usr/local/bin/node", "bin/node": CELLAR };
  const rp = async (p: string) => {
    const v = links[p];
    if (v === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
    return v;
  };
  assert.equal(await stableNodePath(CELLAR, undefined, rp), CELLAR, "PATH が無い");
  assert.equal(await stableNodePath(CELLAR, "", rp), CELLAR, "PATH が空");
  assert.equal(await stableNodePath(CELLAR, "bin:.", rp), CELLAR, "相対のフォルダだけ");
  assert.equal(await stableNodePath(CELLAR, "/usr/local/bin:/usr/bin", rp), CELLAR, "別の実体の node だけ・無い・壊れたリンク");
  // いま動いている node の realpath が投げたら、PATH を見ずにそのまま。
  const throwing = async (p: string) => {
    if (p === CELLAR) throw new Error("EIO");
    return CELLAR;
  };
  assert.equal(await stableNodePath(CELLAR, "/opt/homebrew/bin", throwing), CELLAR);
});

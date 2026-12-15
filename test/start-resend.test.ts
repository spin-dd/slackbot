// 再送と再起動の回帰テスト（#124・#125。docs/v1/spec/request.md の F1-40・F1-41・F4-17・F5-27・F7-20）。
// 入口は test/start.test.ts と同じ main(["start"])。外の世界は test/start-fakes.ts の偽物で差し替え、
// Claude Code を起動できない形・課題を作れない形は、この中で World.run を包んで作る（共有の偽物は変えない）。
// 同じ発言の送り直しは、同じチャンネル・同じ発言の時刻のメンションをもう一度届けて作る。
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { REPLIES } from "../src/accept.js";
import type { RunResult } from "../src/deps.js";
import { abortedIssueText } from "../src/journal.js";
import { NOT_STOPPED_REPLY } from "../src/limit.js";
import { workFailedText } from "../src/work.js";
import { CH_A, CH_B, ENV_OK, World, channelsYml, envWith, ts, type Bot } from "./start-fakes.js";

const A = CH_A.id!;
const B = CH_B.id!;
const CHANNELS_OK = channelsYml([CH_A, CH_B]);

/** 設定を書いて start を走らせ、依頼を待つまで進める。 */
async function startRunning(t: { after(fn: () => void): void }, env = ENV_OK, channels = CHANNELS_OK, prepare?: (w: World) => void) {
  const w = new World(t);
  w.config(env, channels);
  prepare?.(w);
  const bot = w.bot();
  void bot.start();
  await bot.untilReady();
  return { w, bot };
}

/** 同じ World で bot を起こし直し、依頼を待つまで進める（止める前の記録・実行の記録は設定のフォルダに残っている）。 */
async function restart(w: World, advanceMs = 0): Promise<Bot> {
  const again = w.bot();
  void again.start();
  await again.untilReady(advanceMs);
  return again;
}

/**
 * プロセスの呼び出しを横取りする。when が真の呼び出しは偽物に渡さず、answer の形で返す（"起動できない" なら投げる——
 * 本物の口（src/real.ts）は spawn の失敗（ENOENT など）を reject で返す）。横取りした呼び出しは返す並びに入る。
 */
function intercept(w: World, when: (command: string, args: readonly string[]) => boolean, answer: "起動できない" | RunResult) {
  const taken: { command: string; args: readonly string[] }[] = [];
  let on = true;
  const run = w.run.bind(w);
  w.run = (bot, command, args, options) => {
    if (!on || !when(command, args)) return run(bot, command, args, options);
    taken.push({ command, args: [...args] });
    if (answer === "起動できない") return Promise.reject(Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }));
    return Promise.resolve(answer);
  };
  return {
    taken,
    off: () => {
      on = false;
    },
  };
}

const isClaude = (command: string) => command === "claude";

/** 同じ発言の送り直しを受付が止めたログの行（チャンネル・発言の時刻ごと）。 */
const sameLines = (bot: Bot, channel: string, at: string) =>
  bot.err.split("\n").filter((l) => l.includes(`同じ発言なので何も書かない: channel=${channel} ts=${at}`)).length;

/** 世界に残った跡（返信・試した返信・課題・コメント・claude の呼び出し）。 */
function traces(w: World, claudeTaken: readonly unknown[] = []) {
  return {
    posts: w.posts.length,
    failedPosts: w.failedPosts.length,
    issues: w.issues.length,
    comments: w.comments.length,
    claude: w.procCalls.filter((c) => c.command === "claude").length + claudeTaken.length,
  };
}

/**
 * 同じ発言（同じチャンネル・同じ発言の時刻）を times 回送り直し、1 回ごとに「同じ発言」のログが 1 行ずつ増えることを確かめる。
 * 送り直しが受付に届いたことはこのログで確かめる（届かなければ待ちが切れて落ちる）。
 */
async function resend(w: World, bot: Bot, event: Parameters<World["mention"]>[0], times = 2): Promise<void> {
  const before = sameLines(bot, event.channel, event.ts);
  for (let i = 1; i <= times; i += 1) {
    w.mention(event);
    await bot.waitFor(() => sameLines(bot, event.channel, event.ts) === before + i, `同じ発言のログ（${i} 回目の送り直し）`);
  }
  // 受付の後の段（返信・課題・起動）が遅れて動いていないかを見るため、少し待つ。
  await bot.clock.advance(1_000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(sameLines(bot, event.channel, event.ts), before + times, "送り直しごとにログが 1 行だけ増える");
}

/** journal（requests.json）の中身。無ければ undefined。 */
function journal(w: World): string | undefined {
  const path = join(w.dir, "requests.json");
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

// ---- #124: 返信や起動に失敗した後の再送 ----

test("F1-40: 本文が空の発言への「依頼文が空」が Slack に届かなかった後、同じ発言の送り直しには返信を試し直さず、課題も立てず、送り直しごとにログが 1 行残る", async (t) => {
  const { w, bot } = await startRunning(t);
  w.failPost = (p) => p.text === REPLIES.empty;
  const empty = { channel: A, ts: ts(1), text: "<@UBOT>  " };
  w.mention(empty);
  await bot.waitFor(() => w.failedPosts.length === 1 && /スレッドに返せなかった: channel=C0000000001 thread=/.test(bot.err), "「依頼文が空」を試して届かない");
  assert.deepEqual(w.failedPosts.map((p) => [p.threadTs, p.text]), [[ts(1), REPLIES.empty]]);
  const before = traces(w);
  await resend(w, bot, empty);
  assert.deepEqual(traces(w), before, "返信を試し直さず、課題も立てない");
  assert.equal(w.failedPosts.length, 1, "「依頼文が空」は 1 回しか試さない");
  assert.equal(w.issues.length, 0);
  assert.equal(w.procCalls.filter((c) => c.command === "gh" && c.args[1] === "create").length, 0, "課題の作成を呼ばない");
  assert.equal(await bot.stop(), 0);
});

test("F1-41: 課題を立てた後に Claude Code を起動できず `失敗した` になった発言の送り直しで、課題は 1 件のまま、対応を頼み直さず、スレッドに何も返さず、送り直しごとにログが 1 行残る", async (t) => {
  const { w, bot } = await startRunning(t);
  const launch = intercept(w, isClaude, "起動できない");
  const event = { channel: A, ts: ts(1) };
  w.mention(event);
  await bot.waitFor(() => w.postsTo(A, ts(1), workFailedText(1)).length === 1, "失敗したことを返す");
  assert.match(bot.err, /失敗した: Claude Code を起動できない（.*ENOENT.*）: channel=C0000000001 ts=/);
  assert.equal(w.issues.length, 1);
  assert.deepEqual(w.postsTo(A, ts(1)).map((p) => p.text.split(" <")[0]), ["課題 #1 を作りました", workFailedText(1)]);
  assert.equal(launch.taken.length, 1, "起動を 1 回試した");
  const before = traces(w, launch.taken);
  await resend(w, bot, event);
  assert.deepEqual(traces(w, launch.taken), before, "課題・コメント・返信・起動のどれも増えない");
  assert.equal(w.issues.length, 1, "課題は 1 件のまま");
  assert.equal(launch.taken.length, 1, "対応を頼み直さない");
  assert.equal(w.postsTo(A, ts(1)).length, 2, "スレッドに何も返さない");
  assert.equal(await bot.stop(), 0);
});

test("F4-17: 続きの依頼のコメントを付けた後に Claude Code を起動できず `失敗した` になった発言の送り直しで、続きの依頼のコメントは 1 件のまま、対応を頼み直さず、スレッドに何も返さず、送り直しごとにログが 1 行残る", async (t) => {
  const { w, bot } = await startRunning(t);
  // 課題 #1 を立てたスレッドを作る（依頼 1 は止めて起動し直すことで終わらせ、同じチャンネルに動いている依頼を残さない）。
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1 && w.claudeRuns.length === 1, "課題 #1 と claude -p");
  assert.equal(await bot.stop(), 0);
  const again = await restart(w);
  const launch = intercept(w, isClaude, "起動できない");
  const followUp = { channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" };
  w.mention(followUp);
  await again.waitFor(() => w.postsTo(A, ts(1), workFailedText(1)).length === 1, "失敗したことを返す");
  assert.match(again.err, /失敗した: Claude Code を起動できない（.*ENOENT.*）: channel=C0000000001 ts=/);
  const followUps = () => w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body.includes("テストも足して"));
  assert.equal(followUps().length, 1, "続きの依頼のコメントが付いた");
  assert.equal(w.postsTo(A, ts(1), "課題 #1 に続きの依頼を書きました").length, 1);
  assert.equal(launch.taken.length, 1, "起動を 1 回試した");
  const before = traces(w, launch.taken);
  const threadPosts = w.postsTo(A, ts(1)).length;
  await resend(w, again, followUp);
  assert.deepEqual(traces(w, launch.taken), before, "コメント・返信・課題・起動のどれも増えない");
  assert.equal(followUps().length, 1, "続きの依頼のコメントは 1 件のまま");
  assert.equal(launch.taken.length, 1, "対応を頼み直さない");
  assert.equal(w.postsTo(A, ts(1)).length, threadPosts, "スレッドに何も返さない");
  assert.equal(w.issues.length, 1);
  assert.equal(await again.stop(), 0);
});

// 陽性対照: 課題・コメントを登録できずに `失敗した` になった発言の送り直しは、同じ入口から受け付け直す（#124 の受入条件の「再受付は維持する」）。
// 上の 3 本の「送り直しで何も起きない」が、送り直しが受付に届いていないせいでないことも、ここで同じ届け方で確かめる。

test("F1-9: （spin-slackbot start から）1 回目に課題を作れず `失敗した` になった発言がもう一度届くと、課題が 1 件立ち、対応を頼む", async (t) => {
  const { w, bot } = await startRunning(t);
  const create = intercept(w, (command, args) => command === "gh" && args[0] === "issue" && args[1] === "create", { code: 1, stdout: "", stderr: "HTTP 502: Bad Gateway" });
  const event = { channel: A, ts: ts(1) };
  w.mention(event);
  await bot.waitFor(() => w.postsTo(A, ts(1), REPLIES.createFailed).length === 1, "課題を作れなかったことを返す");
  assert.equal(create.taken.length, 1);
  assert.equal(w.issues.length, 0);
  create.off();
  w.mention(event);
  await bot.waitFor(() => w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1 && w.claudeRuns.length === 1, "受け付け直して課題を立て、対応を頼む");
  assert.equal(w.issues.length, 1, "課題は 1 件");
  assert.equal(sameLines(bot, A, ts(1)), 0, "同じ発言として止めない");
  assert.equal(await bot.stop(), 0);
});

test("F4-9: （spin-slackbot start から）1 回目にコメントを付けられず `失敗した` になった続きの依頼がもう一度届くと、課題 #N にコメントが 1 件付き、対応を頼む", async (t) => {
  const { w, bot } = await startRunning(t);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1 && w.claudeRuns.length === 1, "課題 #1 と claude -p");
  assert.equal(await bot.stop(), 0);
  const again = await restart(w);
  w.ghComment = "fail";
  const followUp = { channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" };
  const followUps = () => w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body.includes("テストも足して"));
  w.mention(followUp);
  await again.waitFor(() => w.postsTo(A, ts(1), "続きの依頼を課題 #1 に書けませんでした").length === 1, "コメントを付けられなかったことを返す");
  assert.equal(followUps().length, 0);
  w.ghComment = "ok";
  w.mention(followUp);
  await again.waitFor(() => followUps().length === 1 && w.postsTo(A, ts(1), "課題 #1 に続きの依頼を書きました").length === 1, "受け付け直してコメントを付ける");
  const prompt = (c: World["procCalls"][number]) => c.options?.input ?? c.args.join(" ");
  await again.waitFor(() => w.procCalls.some((c) => c.bot === again && c.command === "claude" && prompt(c).includes(ts(2))), "続きの依頼の対応を頼む");
  assert.equal(sameLines(again, A, ts(2)), 0, "同じ発言として止めない");
  assert.equal(await again.stop(), 0);
});

// ---- #125: 再起動後の打ち切りと、local から cloud への変更 ----

test("F5-27: local・上限 1 分で依頼 1 を打ち切り、スレッドへの「打ち切った」が届かなかった後に Ctrl-C で止めて起動し直しても、スレッドへ返し直さず、課題の「打ち切った」も書き直さない", async (t) => {
  const { w, bot } = await startRunning(t, envWith("TIME_LIMIT_MINUTES=1\n"));
  const abortedA = () => w.posts.filter((p) => p.channel === A && p.threadTs === ts(1) && p.text.startsWith("打ち切りました"));
  const triedA = () => w.failedPosts.filter((p) => p.channel === A && p.threadTs === ts(1) && p.text.startsWith("打ち切りました"));
  const issueA = () => w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body === abortedIssueText(1));
  // 打ち切りをスレッドに返す試みは失敗させる（依頼 1 のスレッドと、止めるときに打ち切る依頼 2 のスレッド）。
  w.failPost = (p) => p.text.startsWith("打ち切りました");
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.claudeRuns.length === 1, "依頼 1 の claude -p");
  const began = bot.clock.now();
  await bot.clock.advanceTo(began, 61_000);
  await bot.waitFor(() => triedA().length === 1 && issueA().length === 1, "上限で打ち切る（スレッドは届かず、課題には書く）", 1_000);
  assert.equal(abortedA().length, 0);
  // 陽性対照の依頼 2（チャンネル B）: 止めるときに対応中で、そのときのスレッドの「打ち切った」は届かない——次の起動で返す。
  w.mention({ channel: B, ts: ts(2) });
  await bot.waitFor(() => w.postsTo(B, ts(2), "課題 #2 を作りました").length === 1 && w.claudeRuns.length === 2, "依頼 2 の claude -p");
  bot.terminalSignal("SIGINT"); // Ctrl-C
  await bot.waitFor(() => bot.code !== undefined, "止まる", 1_000);
  assert.equal(bot.code, 0);
  const saved = journal(w);
  assert.ok(saved !== undefined, "止める前の記録が残る");
  assert.ok(!saved.includes(ts(1)), `時間の上限で打ち切った依頼 1 は記録に残らない: ${saved}`);
  assert.ok(saved.includes(ts(2)), `止めるときにスレッドへ書けなかった依頼 2 は記録に残る: ${saved}`);
  assert.equal(triedA().length, 1);
  assert.equal(issueA().length, 1);
  w.failPost = () => false; // 次の起動では返信は届く（返し直せば posts に現れる）
  const again = await restart(w);
  await again.waitFor(() => w.postsTo(B, ts(2), "打ち切りました").length === 1, "記録を読んで依頼 2 には返す");
  await again.clock.advance(1_000);
  assert.equal(abortedA().length, 0, "依頼 1 のスレッドに「打ち切った」を返し直さない");
  assert.equal(triedA().length, 1, "依頼 1 のスレッドに返す試みも増えない");
  assert.equal(issueA().length, 1, "依頼 1 の課題の「打ち切った」は 1 件のまま");
  assert.equal(await again.stop(), 0);
  assert.equal(abortedA().length, 0);
  assert.equal(issueA().length, 1);
});

test("F7-20: local のチャンネル A の依頼 1 の claude -p が異常終了で残り、A を cloud に変えて起動し、残った実行を止められなくても、A の依頼 2 は断られず cloud として課題が立って対応中になる", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, CHANNELS_OK, (world) => (world.stoppable = false));
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1 && w.claudeRuns.length === 1, "依頼 1 が対応中（claude -p）");
  const left = w.claudeRuns[0]!;
  bot.crash();
  assert.equal(left.ended, false, "claude -p が残った");
  w.config(ENV_OK, channelsYml([{ ...CH_A, mode: "cloud" }, CH_B]));
  const again = await restart(w, 1_000);
  assert.equal(left.ended, false, "起動した bot も止められない");
  assert.match(readFileSync(join(w.dir, "runs.json"), "utf8"), new RegExp(`"pid": ${left.pid}`), "残った実行は記録に残る");
  w.stoppable = true;
  w.mention({ channel: A, ts: ts(2) });
  await again.waitFor(() => w.postsTo(A, ts(2), "課題 #2 を作りました").length === 1, "依頼 2 の課題が立つ");
  await again.waitFor(() => w.procCalls.some((c) => c.bot === again && c.command === "claude" && c.args[0] === "--cloud" && c.args.join(" ").includes(ts(2))), "claude --cloud に頼む");
  assert.equal(w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length, 0, "「前の実行が止まっていない」で断らない");
  assert.equal(w.issues.length, 2);
  assert.equal(w.issues[1]!.repo, "octo/one");
  assert.equal(w.claudeRuns.length, 1, "依頼 2 は claude -p を起こさない");
  await again.waitFor(() => /"state": "対応中"/.test(journal(w) ?? "") && (journal(w) ?? "").includes(ts(2)), "依頼 2 は対応中として記録される");
  assert.equal(await again.stop(1_000), 0);
});

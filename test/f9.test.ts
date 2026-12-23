// F9 同時の依頼（docs/v1/spec/request.md の「F9 同時の依頼」）の入口からのテスト。外の世界は test/start-fakes.ts の偽物。
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { abortedReply } from "../src/journal.js";
import { REPLIES } from "../src/accept.js";
import { NOT_STOPPED_REPLY } from "../src/limit.js";
import { PLAN_MARKER, reportThreadsPath } from "../src/report-threads.js";
import { SUMMARY_MARK, resultMarker } from "../src/work.js";
import { CH_A, ENV_OK, USER, World, channelsYml, ok, ts, type Bot, type ClaudeRun } from "./start-fakes.js";

const A = CH_A.id!;
const OTHER = "U0000000002";
const THIRD = "U0000000003";
const ENV_API = `${ENV_OK}ANTHROPIC_API_KEY=test-api-key-value\n`;
const settings = (extra = "", allowed = `[${USER}, ${OTHER}, ${THIRD}]`) => `auth: api_key\n${extra}${channelsYml([CH_A], allowed)}`;

async function start(t: { after(fn: () => void): void }, channels = settings(), w = new World(t)): Promise<{ w: World; bot: Bot }> {
  w.config(ENV_API, channels);
  const bot = w.bot();
  void bot.start();
  await bot.untilReady();
  return { w, bot };
}

const runOf = (w: World, n: number, bot?: Bot): ClaudeRun | undefined =>
  w.claudeRuns.find((r) => (bot === undefined || r.bot === bot) && (r.options?.input ?? "").includes(ts(n)));

async function working(w: World, bot: Bot, n: number, advanceMs = 0): Promise<ClaudeRun> {
  await bot.waitFor(() => runOf(w, n, bot) !== undefined, `依頼 ${n} の claude -p`, advanceMs);
  return runOf(w, n, bot)!;
}

/** n 番目の発言で依頼し、thread（スレッドの親の番号。省けば依頼そのもの）に返信が付くまで待つ。 */
async function ask(w: World, bot: Bot, user: string, n: number, thread = n): Promise<string> {
  const before = w.postsTo(A, ts(thread)).length;
  w.mention({ channel: A, user, ts: ts(n), ...(thread === n ? {} : { thread_ts: ts(thread) }) });
  await bot.waitFor(() => w.postsTo(A, ts(thread)).length > before, `依頼 ${n} への返信`);
  return w.postsTo(A, ts(thread)).at(-1)!.text;
}

test("F9-1: 同じチャンネルの別の人の依頼は、課題ごとの別の worktree で同時に動く", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  await ask(w, bot, OTHER, 2);
  const [one, two] = [await working(w, bot, 1), await working(w, bot, 2)];
  assert.ok(!one.ended && !two.ended);
  assert.match(one.options!.cwd!, /\/issue-1$/);
  assert.match(two.options!.cwd!, /\/issue-2$/);
  assert.equal(await bot.stop(), 0);
});

test("F9-2: 同じ人の 2 件目は、課題を立てて前の件数を返し、1 件目が終わってから動く", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  const first = await working(w, bot, 1);
  const reply = await ask(w, bot, USER, 2);
  assert.ok(reply.includes("課題 #2 を作りました") && reply.includes(REPLIES.waiting(1)), reply);
  assert.equal(runOf(w, 2), undefined);
  first.exit();
  await working(w, bot, 2, 1_000);
  assert.equal(await bot.stop(), 0);
});

test("F9-3: 動いている依頼が max_parallel に達していれば、別の人の依頼も順番を待つ", async (t) => {
  const { w, bot } = await start(t, settings("max_parallel: 1\n"));
  await ask(w, bot, USER, 1);
  const first = await working(w, bot, 1);
  assert.ok((await ask(w, bot, OTHER, 2)).includes(REPLIES.waiting(1)));
  assert.equal(runOf(w, 2), undefined);
  first.exit();
  await working(w, bot, 2, 1_000);
  assert.equal(await bot.stop(), 0);
});

test("F9-4: 同じ課題の続きの依頼は、別の人でも前の依頼が終わってから、同じ worktree で動く", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  const first = await working(w, bot, 1);
  assert.ok((await ask(w, bot, OTHER, 2, 1)).includes(REPLIES.waiting(1)));
  assert.equal(runOf(w, 2), undefined);
  first.exit();
  const second = await working(w, bot, 2, 1_000);
  assert.equal(second.options!.cwd, first.options!.cwd);
  assert.equal(await bot.stop(), 0);
});

test("F9-5: 順番待ちが 3 件ある人の依頼は、課題を立てずに理由を返し、別の人の依頼は受け付ける", async (t) => {
  const { w, bot } = await start(t);
  for (const n of [1, 2, 3, 4]) await ask(w, bot, USER, n);
  assert.equal(await ask(w, bot, USER, 5), REPLIES.tooManyWaiting(3));
  assert.equal(w.issues.length, 4);
  await ask(w, bot, OTHER, 6);
  await working(w, bot, 6);
  assert.equal(await bot.stop(), 0);
});

test("F9-6: 再起動すると、動いていた依頼は打ち切り、順番待ちの依頼は受け付けた順に再開する", async (t) => {
  const { w, bot } = await start(t, settings("max_parallel: 1\n"));
  await ask(w, bot, USER, 1);
  await working(w, bot, 1);
  await ask(w, bot, OTHER, 2);
  await ask(w, bot, THIRD, 3);
  assert.equal(await bot.stop(), 0);
  const again = (await start(t, settings("max_parallel: 1\n"), w)).bot;
  const second = await working(w, again, 2);
  assert.equal(runOf(w, 1, again), undefined);
  assert.equal(runOf(w, 3, again), undefined);
  second.exit();
  await working(w, again, 3, 1_000);
  assert.deepEqual([1, 2, 3].map((n) => w.postsTo(A, ts(n), "打ち切りました").length), [1, 0, 0]);
  assert.equal(w.issues.length, 3);
  assert.equal(await again.stop(), 0);
});

test("F9-7: 止まっているあいだに依頼できなくなった人の順番待ちは、再開せずに打ち切る", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  await working(w, bot, 1);
  await ask(w, bot, USER, 2);
  assert.equal(await bot.stop(), 0);
  const again = (await start(t, settings(`denied_users: [${USER}]\n`), w)).bot;
  assert.equal(w.postsTo(A, ts(2), abortedReply(2, "https://github.com/octo/one/issues/2")).length, 1);
  assert.equal(runOf(w, 2), undefined);
  assert.equal(await again.stop(), 0);
});

test("F9-8: 許可リストが * のとき、再起動の後に正式メンバーと確かめられない人の順番待ちは、再開せずに打ち切る", async (t) => {
  const everyone = `${settings("", '["*"]')}    claude_args: [--permission-mode, dontAsk, --max-budget-usd, "5"]\n`;
  const { w, bot } = await start(t, everyone);
  await ask(w, bot, USER, 1);
  await working(w, bot, 1);
  await ask(w, bot, USER, 2);
  assert.equal(await bot.stop(), 0);
  w.member = { is_restricted: true };
  const again = (await start(t, everyone, w)).bot;
  assert.equal(w.postsTo(A, ts(2), "打ち切りました").length, 1);
  assert.equal(runOf(w, 2), undefined);
  assert.equal(await again.stop(), 0);
});

test("F9-9: 時間の上限は、順番を待った時間を含めず、作業を始めた時から数える", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  await working(w, bot, 1);
  await ask(w, bot, USER, 2);
  await bot.waitFor(() => w.postsTo(A, ts(1), "打ち切りました").length === 1, "1 件目の打ち切り", 30_000);
  const second = await working(w, bot, 2, 1_000);
  await bot.clock.advance(20 * 60_000);
  assert.ok(!second.ended);
  assert.equal(w.postsTo(A, ts(2), "打ち切りました").length, 0);
  assert.equal(await bot.stop(), 0);
});

test("F9-10: worktree を用意できなければ、その依頼を失敗にして返し、次の依頼に順番を渡す", async (t) => {
  const { w, bot } = await start(t);
  w.failWorktree = true;
  await ask(w, bot, USER, 1);
  await bot.waitFor(() => w.postsTo(A, ts(1)).length === 2, "失敗の返信", 1_000);
  assert.equal(w.claudeRuns.length, 0);
  w.failWorktree = false;
  await ask(w, bot, USER, 2);
  await working(w, bot, 2, 1_000);
  assert.equal(await bot.stop(), 0);
});

test("F9-11: 順番を待つあいだに承認した計画が変わったら、起動せずに計画が変わったことを返す", async (t) => {
  const { w, bot } = await start(t);
  w.parentTexts.set(`${A}:${ts(9)}`, "<https://github.com/octo/one/issues/77>");
  let body = `計画\n${PLAN_MARKER}`;
  w.ghView = () => ok(JSON.stringify({ body, comments: [] }));
  await ask(w, bot, USER, 1);
  const first = await working(w, bot, 1);
  w.mention({ channel: A, ts: ts(10), thread_ts: ts(9), text: "<@UBOT> OK" });
  await bot.waitFor(() => w.postsTo(A, ts(9)).some((p) => p.text.includes("順番待ち")), "順番待ちの返信");
  body = "変わった計画";
  first.exit();
  await bot.waitFor(() => w.postsTo(A, ts(9), REPLIES.planChanged("https://github.com/octo/one/issues/77")).length === 1, "計画が変わった", 1_000);
  assert.equal(runOf(w, 10), undefined);
  assert.equal(await bot.stop(), 0);
});

test("F9-17: 先に届いた依頼の課題が後から立っても、再起動の後は届いた順に再開する", async (t) => {
  const { w, bot } = await start(t, settings("max_parallel: 1\n"));
  await ask(w, bot, USER, 1);
  await working(w, bot, 1);
  let open!: () => void;
  w.ghCreateGate = new Promise((resolve) => (open = resolve));
  const creates = () => w.procCalls.filter((c) => c.command === "gh" && c.args[1] === "create").length;
  w.mention({ channel: A, user: OTHER, ts: ts(2) });
  await bot.waitFor(() => creates() === 2, "依頼 2 の課題の作成");
  w.ghCreateGate = undefined;
  await ask(w, bot, THIRD, 3);
  open();
  await bot.waitFor(() => w.postsTo(A, ts(2)).length === 1, "依頼 2 への返信");
  assert.equal(await bot.stop(), 0);
  const again = (await start(t, settings("max_parallel: 1\n"), w)).bot;
  await bot.waitFor(() => runOf(w, 2, again) !== undefined || runOf(w, 3, again) !== undefined, "再開");
  assert.equal(runOf(w, 3, again), undefined);
  assert.notEqual(runOf(w, 2, again), undefined);
  assert.equal(await again.stop(), 0);
});

test("F9-18: 上限で claude -p を止められなくても、別の課題の依頼は動き、同じ課題の依頼は断る", async (t) => {
  const { w, bot } = await start(t, settings("max_parallel: 1\n"));
  w.stoppable = false;
  await ask(w, bot, USER, 1);
  const stuck = await working(w, bot, 1);
  w.stoppable = true;
  await ask(w, bot, USER, 2);
  await working(w, bot, 2, 30_000);
  assert.ok(!stuck.ended);
  assert.equal(await ask(w, bot, OTHER, 3, 1), NOT_STOPPED_REPLY);
  assert.equal(await bot.stop(), 0);
});

test("F9-19: 結果の要約では、チャンネルの作業フォルダと worktree のパスを伏せる", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  const run = await working(w, bot, 1);
  const url = "https://github.com/octo/one/issues/1#issuecomment-900";
  w.ghView = () => ok(JSON.stringify({ comments: [{ url, body: `${SUMMARY_MARK}\n- /work/one と ${run.options!.cwd!} を読んだ\n${resultMarker(A, ts(1))}` }] }));
  await bot.waitFor(() => w.postsTo(A, ts(1)).some((p) => p.text.includes(url)), "結果の返信", 5_000);
  const reply = w.postsTo(A, ts(1)).find((p) => p.text.includes(url))!.text;
  assert.match(reply, /を読んだ/);
  assert.doesNotMatch(reply, /\/work\/one|worktrees/);
  assert.equal(await bot.stop(), 0);
});

test("F9-20: 止まっていない実行のある課題の報告スレッドの最初の指示は、課題に書かずに断る", async (t) => {
  const { w, bot } = await start(t);
  w.ghView = () => ok(JSON.stringify({ body: `計画\n${PLAN_MARKER}`, comments: [] }));
  w.parentTexts.set(`${A}:${ts(9)}`, "<https://github.com/octo/one/issues/77>");
  w.stoppable = false;
  w.mention({ channel: A, ts: ts(10), thread_ts: ts(9), text: "<@UBOT> OK" });
  const stuck = await working(w, bot, 10);
  assert.equal(await bot.stop(), 0);
  rmSync(reportThreadsPath(w.dir)); // 紐づいていない状態に戻す
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.ok(!stuck.ended);
  const before = w.comments.length;
  for (const [n, event] of [[11, { text: "<@UBOT> OK" }], [12, { type: "message", channel_type: "channel", text: "OK" }]] as const) {
    const replies = w.postsTo(A, ts(9), NOT_STOPPED_REPLY).length;
    w.mention({ channel: A, ts: ts(n), thread_ts: ts(9), ...event });
    await again.waitFor(() => w.postsTo(A, ts(9), NOT_STOPPED_REPLY).length > replies, `依頼 ${n} の断り`);
  }
  assert.equal(w.comments.length, before);
  assert.equal(await again.stop(), 0);
});

test("F9-21: bot を止めたときに残った変更の無い worktree は、次の起動で削除する", async (t) => {
  const { w, bot } = await start(t);
  await ask(w, bot, USER, 1);
  await working(w, bot, 1);
  assert.equal(await bot.stop(), 0);
  assert.equal(w.worktrees.size, 1);
  const again = (await start(t, settings(), w)).bot;
  assert.equal(w.worktrees.size, 0);
  assert.equal(await again.stop(), 0);
});

test("F9-22: claude -p の残した子を止められなければ、worktree を残す", async (t) => {
  const { w, bot } = await start(t);
  w.stoppable = false;
  await ask(w, bot, USER, 1);
  const run = await working(w, bot, 1);
  run.exitLeavingGroup();
  await bot.waitFor(() => /残したプロセスを止められなかった/.test(bot.err), "止められない", 1_000);
  assert.equal(w.worktrees.size, 1);
  assert.equal(await bot.stop(), 0);
});

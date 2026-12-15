// 依頼の記録（src/journal.ts）の「打ち切りました」の返す先（#74）。
// 続きの依頼（F4。課題のスレッドの中での 2 回目以降の依頼）の返す先はスレッドの親（F4・F3）なので、
// 止まるとき・次の起動のときの「打ち切りました」も、続きの発言の時刻ではなくスレッドの親に書く（共通「依頼の状態」）。
// 入口からのテストは main(["start"]) を test/start-fakes.ts の偽物で走らせ、記録のファイルの形のテストは RequestJournal を直に使う。
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcceptedRequest, ChannelSetting } from "../src/accept.js";
import { RequestJournal, abortedIssueText, abortedReply, type JournalFile } from "../src/journal.js";
import { createFakeDeps } from "./fakes.js";
import { CH_A, CH_B, ENV_OK, World, channelsYml, ts, type Bot } from "./start-fakes.js";

const A = CH_A.id!;
const CHANNELS_OK = channelsYml([CH_A, CH_B]);

async function startRunning(t: { after(fn: () => void): void }) {
  const w = new World(t);
  w.config(ENV_OK, CHANNELS_OK);
  const bot = w.bot();
  void bot.start();
  await bot.untilReady();
  return { w, bot };
}

async function startAgain(w: World): Promise<Bot> {
  const bot = w.bot();
  void bot.start();
  await bot.untilReady();
  return bot;
}

const prompt = (c: World["procCalls"][number]) => c.options?.input ?? c.args.join(" ");

/** 依頼 1（課題 #1）を立てて止め、起動し直して、課題 #1 のスレッドで続きの依頼 2 を頼み、その対応中まで進める。 */
async function followUpWorking(t: { after(fn: () => void): void }): Promise<{ w: World; bot: Bot }> {
  const { w, bot: first } = await startRunning(t);
  w.mention({ channel: A, ts: ts(1) });
  await first.waitFor(() => w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1, "課題 #1");
  await first.waitFor(() => w.procCalls.some((c) => c.bot === first && c.command === "claude" && prompt(c).includes(ts(1))), "claude（依頼 1）");
  assert.equal(await first.stop(), 0);
  const bot = await startAgain(w);
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" });
  await bot.waitFor(() => w.postsTo(A, ts(1), "課題 #1 に続きの依頼を書きました").length === 1, "続きの依頼を書いた");
  await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "claude" && prompt(c).includes(ts(2))), "claude（続きの依頼 2）");
  return { w, bot };
}

const abortedToParent = (w: World) => w.postsTo(A, ts(1), "打ち切りました").length;
const abortedToFollowUp = (w: World) => w.posts.filter((p) => p.channel === A && p.threadTs === ts(2)).length;
const abortedComments = (w: World) => w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body === abortedIssueText(1)).length;

test("続きの依頼の打ち切り（#74）: （spin-slackbot start から）続きの依頼の対応中に止める（SIGINT）と、「打ち切りました」はスレッドの親に 1 回だけ届き、続きの発言には宛てない", async (t) => {
  const { w, bot } = await followUpWorking(t);
  // 依頼 1 は 1 回目に止めたときに打ち切った（親に 1 回・課題 #1 に 1 回）。
  assert.equal(abortedToParent(w), 1);
  assert.equal(abortedComments(w), 1);
  assert.equal(await bot.stop(), 0);
  assert.equal(abortedToParent(w), 2, "続きの依頼 2 の「打ち切りました」はスレッドの親に届く");
  assert.equal(abortedToFollowUp(w), 0, "続きの発言の時刻には何も書かない");
  assert.equal(abortedComments(w), 2, "課題 #1 には依頼 1 と続きの依頼 2 の「打ち切った」が 1 回ずつ");
  // 起動し直しても書き直さない。
  const again = await startAgain(w);
  assert.equal(abortedToParent(w), 2);
  assert.equal(abortedToFollowUp(w), 0);
  assert.equal(abortedComments(w), 2);
  assert.equal(await again.stop(), 0);
  assert.equal(abortedToParent(w), 2);
});

test("続きの依頼の打ち切り（#74）: （spin-slackbot start から）続きの依頼の対応中に何も書けずに止まった後に起動すると、「打ち切りました」はスレッドの親に 1 回だけ届く", async (t) => {
  const { w, bot } = await followUpWorking(t);
  bot.crash();
  assert.equal(abortedToParent(w), 1);
  const again = await startAgain(w);
  assert.equal(abortedToParent(w), 2, "起動したときの「打ち切りました」はスレッドの親に届く");
  assert.equal(abortedToFollowUp(w), 0, "続きの発言の時刻には何も書かない");
  assert.equal(abortedComments(w), 2);
  assert.equal(await again.stop(), 0);
  assert.equal(abortedToParent(w), 2);
  assert.equal(abortedToFollowUp(w), 0);
});

test("続きの依頼の打ち切り（#74）: （spin-slackbot start から）止まるときに Slack へ書けなかった続きの依頼は、次の起動でスレッドの親に 1 回だけ書く", async (t) => {
  const { w, bot } = await followUpWorking(t);
  w.failPost = (p) => p.text.startsWith("打ち切りました");
  assert.equal(await bot.stop(), 0);
  assert.equal(abortedToParent(w), 1, "止まるときは書けなかった");
  assert.ok(w.failedPosts.some((p) => p.threadTs === ts(1)), "止まるときもスレッドの親に書こうとした");
  assert.ok(!w.failedPosts.some((p) => p.threadTs === ts(2)), "続きの発言の時刻には書こうとしない");
  w.failPost = () => false;
  const again = await startAgain(w);
  assert.equal(abortedToParent(w), 2, "次の起動でスレッドの親に書く");
  assert.equal(abortedToFollowUp(w), 0);
  assert.equal(await again.stop(), 0);
  assert.equal(abortedToParent(w), 2);
});

// ---- 記録のファイルの形（RequestJournal を直に使う） ----

const CH: ChannelSetting = { id: "C0A", repo: "o/a", mode: "local", workdir: "/w/o-a" };
const ISSUE = { number: 7, url: "https://github.com/o/a/issues/7" };
const PARENT_TS = "1767225600.000001";
const FOLLOW_TS = "1767225600.000002";

function memoryFile(text?: string): JournalFile & { text: string | undefined } {
  const f = {
    text,
    async read() {
      return f.text;
    },
    async write(next: string) {
      f.text = next;
    },
  };
  return f;
}

function followUp(state: AcceptedRequest["state"]): AcceptedRequest {
  return {
    channel: CH,
    ts: FOLLOW_TS,
    user: "U0123456789",
    text: "テストも足して",
    state,
    issue: ISSUE,
    createdNoticeDelivered: true,
    threadTs: PARENT_TS,
  };
}

test("続きの依頼の打ち切り（#74）: 止まりはじめた後に記録に入った続きの依頼も、次の起動でスレッドの親に書く", async () => {
  const deps = createFakeDeps();
  const file = memoryFile();
  const journal = await RequestJournal.open(deps, file, { log: () => undefined });
  await journal.stop();
  await journal.working(followUp("課題に書いた"));
  assert.equal(deps.slack.posted.length, 0, "止まりはじめた後に入った依頼は、そのときは書かない");
  const again = await RequestJournal.open(deps, file, { log: () => undefined });
  await again.recover();
  assert.deepEqual(
    deps.slack.posted.map((m) => ({ channel: m.channel, threadTs: m.threadTs, text: m.text })),
    [{ channel: CH.id, threadTs: PARENT_TS, text: abortedReply(ISSUE.number, ISSUE.url) }],
  );
});

test("続きの依頼の打ち切り（#74）: 記録の照合の印は依頼の発言の時刻のまま——続きの依頼が終われば、その 1 件だけが記録から外れる", async () => {
  const deps = createFakeDeps();
  const journal = await RequestJournal.open(deps, memoryFile(), { log: () => undefined });
  const parent: AcceptedRequest = { ...followUp("対応中"), ts: PARENT_TS, threadTs: undefined };
  await journal.working(parent);
  await journal.working(followUp("対応中"));
  assert.deepEqual(
    journal.entries().map((e) => ({ ts: e.ts, threadTs: e.threadTs })),
    [
      { ts: PARENT_TS, threadTs: undefined },
      { ts: FOLLOW_TS, threadTs: PARENT_TS },
    ],
  );
  await journal.finished(followUp("結果を返した"), "結果を返した");
  assert.deepEqual(journal.entries().map((e) => e.ts), [PARENT_TS]);
});

test("続きの依頼の打ち切り（#74）: 前の版が書いた記録（返す先の時刻が無い）も読み、依頼の発言の時刻に書く", async () => {
  const deps = createFakeDeps();
  const old = [{ channel: CH.id, ts: FOLLOW_TS, repo: CH.repo, issue: ISSUE, state: "対応中" }];
  const logs: string[] = [];
  const journal = await RequestJournal.open(deps, memoryFile(JSON.stringify(old)), { log: (l) => logs.push(l) });
  assert.equal(journal.entries().length, 1);
  await journal.recover();
  assert.deepEqual(
    deps.slack.posted.map((m) => m.threadTs),
    [FOLLOW_TS],
  );
  assert.deepEqual(logs, []);
});

test("続きの依頼の打ち切り（#74）: 返す先の時刻が文字列でない記録は、形が違うとして空の記録で始める", async () => {
  const deps = createFakeDeps();
  const bad = [{ channel: CH.id, ts: FOLLOW_TS, threadTs: 1, repo: CH.repo, issue: ISSUE, state: "対応中" }];
  const logs: string[] = [];
  const journal = await RequestJournal.open(deps, memoryFile(JSON.stringify(bad)), { log: (l) => logs.push(l) });
  assert.equal(journal.entries().length, 0);
  assert.ok(logs.some((l) => l.includes("記録のファイルの形が違う")));
});

test("F7-25: （部品）止める処理が待つ期限ちょうどとその後に課題が立った依頼は、記録に残さず書かず（次の起動でも書かない）、受付には打ち切ったと知らせる。期限の 1 ミリ秒前に立った依頼は止める処理で書く", async () => {
  const deps = createFakeDeps();
  const file = memoryFile();
  const logs: string[] = [];
  const journal = await RequestJournal.open(deps, file, { log: (line) => logs.push(line) });
  const chB: ChannelSetting = { id: "C0B", repo: "o/b", mode: "local", workdir: "/w/o-b" };
  const chC: ChannelSetting = { id: "C0C", repo: "o/c", mode: "local", workdir: "/w/o-c" };
  const inTime: AcceptedRequest = { ...followUp("課題に書いた"), ts: PARENT_TS, threadTs: undefined };
  const atDeadline: AcceptedRequest = { ...followUp("課題に書いた"), channel: chB, ts: FOLLOW_TS, threadTs: undefined, issue: { number: 8, url: "https://github.com/o/b/issues/8" } };
  const after: AcceptedRequest = { ...followUp("課題に書いた"), channel: chC, ts: "1767225600.000003", threadTs: undefined, issue: { number: 9, url: "https://github.com/o/c/issues/9" } };
  const aborted: AcceptedRequest[] = [];
  const stopping = journal.stop((r) => aborted.push(r), deps.clock.now().getTime() + 10_000); // FakeClock は monotonic を持たない: 壁の時計で数える
  await deps.clock.sleep(9_999);
  await journal.working(inTime); // 期限の 1 ミリ秒前に課題が立った
  await deps.clock.sleep(1);
  await journal.working(atDeadline); // ちょうど期限に課題が立った
  await deps.clock.sleep(1);
  await journal.working(after); // 期限の後に課題が立った
  await stopping;
  await journal.flushAborted();
  assert.deepEqual(aborted, [inTime, atDeadline, after], "どれも受付には打ち切ったと知らせる（対応を頼まない）");
  const comments = () => deps.proc.calls.filter((c) => c.command === "gh" && c.args[1] === "comment").map((c) => c.args[c.args.indexOf("--repo") + 1]);
  assert.deepEqual(deps.slack.posted.map((m) => m.channel), ["C0A"], "止める処理で書くのは期限より前に立った依頼だけ");
  assert.deepEqual(comments(), ["o/a"]);
  assert.equal(logs.filter((l) => l.includes("待つ期限（かそれより後）に課題が立った")).length, 2, logs.join("\n"));
  assert.deepEqual(journal.entries(), [], "期限（かそれより後）に立った依頼は記録に残さない");
  const again = await RequestJournal.open(deps, file, { log: () => undefined });
  await again.recover();
  assert.deepEqual(deps.slack.posted.map((m) => m.channel), ["C0A"], "次の起動でも書かない");
  assert.deepEqual(comments(), ["o/a"]);
});

test("F7-25: （部品）止める処理が待ち終えた（stopWaiting）後に課題が立った依頼は、期限の前でも記録に残さず書かない（受付には打ち切ったと知らせる）", async () => {
  const deps = createFakeDeps();
  const file = memoryFile();
  const journal = await RequestJournal.open(deps, file, { log: () => undefined });
  const request: AcceptedRequest = { ...followUp("課題に書いた"), ts: PARENT_TS, threadTs: undefined };
  const aborted: AcceptedRequest[] = [];
  const stopping = journal.stop((r) => aborted.push(r), deps.clock.now().getTime() + 10_000);
  journal.stopWaiting(); // 本物のタイマーが期限の読みより早く起きた形
  await journal.working(request);
  await stopping;
  await journal.flushAborted();
  assert.deepEqual(aborted, [request]);
  assert.deepEqual(journal.entries(), []);
  const again = await RequestJournal.open(deps, file, { log: () => undefined });
  await again.recover();
  assert.equal(deps.slack.posted.length, 0, "止める処理でも次の起動でも書かない");
});

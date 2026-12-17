import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_MARKER } from "../src/report-threads.js";
import { resultMarker, SUMMARY_MARK } from "../src/work.js";
import { CH_A, ENV_OK, USER, World, channelsYml, ok, ts, type Bot } from "./start-fakes.js";

const CHANNEL = CH_A.id!;
const THREAD = ts(1);
const ISSUE = `https://github.com/${CH_A.repo}/issues/5`;
const resultUrl = (id: number) => `${ISSUE}#issuecomment-${id}`;

async function setup(t: { after(fn: () => void): void }) {
  const w = new World(t);
  w.config(ENV_OK, channelsYml([CH_A]));
  w.parentTexts.set(`${CHANNEL}:${THREAD}`, `定期点検 ${ISSUE}`);
  const reports: { url: string; body: string }[] = [];
  w.ghView = () => ok(JSON.stringify({ body: "計画: エラー件数を確認する", comments: reports }));
  const bot = w.bot();
  void bot.start();
  await bot.untilReady();
  return { w, bot, reports };
}

function reply(w: World, text: string, stamp: string, threadTs = THREAD): void {
  w.openSockets().at(-1)!.push({
    type: "events_api",
    payload: { event: { type: "message", channel_type: "channel", channel: CHANNEL, user: USER, text, ts: stamp, thread_ts: threadTs } },
  });
}

async function finishReport(w: World, bot: Bot, reports: { url: string; body: string }[], stamp: string, url: string, text: string): Promise<void> {
  const run = w.claudeRuns.at(-1)!;
  reports.push({ url, body: `${resultMarker(CHANNEL, stamp)}\n${text}\n${SUMMARY_MARK}\n確認結果` });
  run.exit();
  await bot.waitFor(() => w.postsTo(CHANNEL, THREAD, "**作業結果**").some((post) => post.text.includes(url)), "元のスレッドに報告する", 1_000);
}

test("F9-4: 計画の修正と曖昧な指示は計画の範囲で処理し、OK で最新の計画を実行する", async (t) => {
  const { w, bot, reports } = await setup(t);
  reply(w, "警告も計画に追加して", ts(2));
  await bot.waitFor(() => w.claudeRuns.length === 1, "計画修正を依頼する");
  assert.match(w.claudeRuns[0]!.options!.input!, /ファイル・文書は編集しない/);
  await finishReport(w, bot, reports, ts(2), resultUrl(101), `${PLAN_MARKER}\n警告とエラーを確認する`);

  reply(w, "OK って書けば実行されますか？", ts(3));
  await bot.waitFor(() => w.claudeRuns.length === 2, "曖昧な返信を計画の範囲で扱う");
  assert.match(w.claudeRuns[1]!.options!.input!, /依頼が曖昧で計画を直せないとき/);
  await finishReport(w, bot, reports, ts(3), resultUrl(102), "対象の警告を指定してください");

  reply(w, " OK ", ts(4));
  await bot.waitFor(() => w.claudeRuns.length === 3, "承認した計画を実行する");
  const run = w.claudeRuns[2]!;
  assert.equal(run.options!.cwd, CH_A.workdir);
  assert.ok(run.options!.input!.includes(`承認した計画 ${resultUrl(101)}`));
  assert.ok(run.options!.input!.includes(`前回の報告を参照してください: ${resultUrl(102)}`));
  assert.equal(w.postsTo(CHANNEL, THREAD, "課題 #5 の計画で作業を始めます").length, 1);
  assert.equal(w.issues.length, 0);
  await finishReport(w, bot, reports, ts(4), resultUrl(103), "警告は記録のみとする");
  assert.equal(await bot.stop(), 0);
});

test("F9-5: 通常返信の承認を再配送しても、作業の起動も承認コメントも 1 回", async (t) => {
  const { w, bot } = await setup(t);
  reply(w, "OK", ts(2));
  reply(w, "OK", ts(2));
  await bot.waitFor(() => w.claudeRuns.length === 1, "承認した計画を実行する");
  reply(w, "OK", ts(2));
  await bot.waitFor(() => bot.output().includes("同じ発言なので何も書かない"), "重複を無視する");
  assert.deepEqual(w.comments.map((c) => [c.repo, c.number]), [[CH_A.repo, "5"]]);
  assert.equal(w.claudeRuns.length, 1);
  assert.equal(await bot.stop(), 0);
});

test("F9-6: 再起動後は新しい返信だけを実行し、承認した計画と前回の報告を参照する", async (t) => {
  const { w, bot, reports } = await setup(t);
  reply(w, "OK", ts(2));
  await bot.waitFor(() => w.claudeRuns.length === 1, "承認した計画を実行する");
  await finishReport(w, bot, reports, ts(2), resultUrl(101), "確定した判断: 警告は記録のみとする");
  assert.equal(await bot.stop(), 0);

  const again = w.bot();
  await again.clock.advance(86_400_001);
  void again.start();
  await again.untilReady();
  reply(w, "OK", ts(2));
  const correction = `${Number(ts(2).split(".")[0]) + 1}.000001`;
  reply(w, "記録に実行日時も追加して", correction);
  await again.waitFor(() => w.claudeRuns.length === 2, "同じ課題で修正を実行する");
  const prompt = w.claudeRuns[1]!.options!.input!;
  assert.ok(prompt.includes(`承認済みの計画と判断を確認してください: ${ISSUE}`));
  assert.ok(prompt.includes(`前回の報告を参照してください: ${resultUrl(101)}`));
  assert.match(prompt, /過去の依頼は履歴として参照し、再実行しない/);
  assert.deepEqual(w.comments.map((c) => [c.repo, c.number]), [[CH_A.repo, "5"], [CH_A.repo, "5"]]);
  await finishReport(w, again, reports, correction, resultUrl(102), "実行日時を追加した");
  assert.equal(w.postsTo(CHANNEL, ts(2), "**作業結果**").length, 0);
  assert.equal(w.postsTo(CHANNEL, correction, "**作業結果**").length, 0);
  assert.equal(await again.stop(), 0);
});

test("F9-7: 報告スレッド以外の返信を実行せず、同じ Issue の別スレッドにも紐づけない", async (t) => {
  const { w, bot, reports } = await setup(t);
  const unrelated = ts(10);
  const mentioned = ts(11);
  const duplicate = ts(12);
  w.parentTexts.set(`${CHANNEL}:${unrelated}`, "通常の会話");
  w.parentTexts.set(`${CHANNEL}:${mentioned}`, `<@UBOT> ${ISSUE} を調べて`);
  w.parentTexts.set(`${CHANNEL}:${duplicate}`, `重複した通知 ${ISSUE}`);
  reply(w, "OK", ts(20), unrelated);
  reply(w, "OK", ts(21), mentioned);
  await bot.waitFor(() => bot.output().includes("親投稿が bot へのメンション"), "対象外を判定する");
  assert.equal(w.postsTo(CHANNEL, unrelated).length + w.postsTo(CHANNEL, mentioned).length, 0);
  assert.equal(w.comments.length, 0);

  reply(w, "OK", ts(22));
  await bot.waitFor(() => w.claudeRuns.length === 1, "元のスレッドで作業を開始する");
  await finishReport(w, bot, reports, ts(22), resultUrl(101), "完了した");
  reply(w, "説明を追加して", ts(23), duplicate);
  await bot.waitFor(() => w.postsTo(CHANNEL, duplicate).some((post) => post.text.includes("別のスレッドで扱っています")), "紐づけ済みのスレッドを案内する");
  assert.equal(w.comments.length, 1);
  assert.equal(w.claudeRuns.length, 1);
  assert.equal(await bot.stop(), 0);
});

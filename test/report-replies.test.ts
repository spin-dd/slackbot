// F8 報告スレッドのメンションの無い返信（Issue #225）を、start の結線（Socket Mode の発言の知らせ → 受付 → claude -p → 結果の返信）を通して確かめる。
// 受付の判定の細かいケースは test/f8.test.ts。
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

test("F8-42: Socket Mode の発言の知らせで届いたメンションの無い「OK」を、計画の修正の後の今の計画の承認として受け付け、チャンネルの作業フォルダで対応を頼む", async (t) => {
  const { w, bot, reports } = await setup(t);
  reply(w, "警告も計画に追加して", ts(2));
  await bot.waitFor(() => w.claudeRuns.length === 1, "計画の修正を頼む");
  assert.match(w.claudeRuns[0]!.options!.input!, /ファイル・文書は編集しない/);
  await finishReport(w, bot, reports, ts(2), resultUrl(101), `${PLAN_MARKER}\n警告とエラーを確認する`);

  reply(w, "OK って書けば実行されますか？", ts(3));
  await bot.waitFor(() => w.claudeRuns.length === 2, "承認の言葉だけでない返信は計画の修正");
  assert.match(w.claudeRuns[1]!.options!.input!, /ファイル・文書は編集しない/);
  await finishReport(w, bot, reports, ts(3), resultUrl(102), "対象の警告を指定してください");

  reply(w, " OK ", ts(4));
  await bot.waitFor(() => w.claudeRuns.length === 3, "承認した計画で対応を頼む");
  const run = w.claudeRuns[2]!;
  assert.equal(run.options!.cwd, CH_A.workdir);
  assert.ok(run.options!.input!.includes(`承認した計画 ${resultUrl(101)}`), "質問のコメントは今の計画にしない");
  assert.equal(w.postsTo(CHANNEL, THREAD, "課題 #5 の計画で作業を始めます").length, 1);
  assert.equal(w.issues.length, 0, "新しい課題を立てない");
  await finishReport(w, bot, reports, ts(4), resultUrl(103), "警告は記録のみとする");
  assert.equal(await bot.stop(), 0);
});

test("F8-54: 承認の作業が結果を返した後に bot を起動し直すと、止めていたあいだの返信の送り直しには何もせず、起動後のメンションの無い返信を続きの依頼として同じ課題とスレッドに積む", async (t) => {
  const { w, bot, reports } = await setup(t);
  reply(w, "OK", ts(2));
  await bot.waitFor(() => w.claudeRuns.length === 1, "承認した計画で対応を頼む");
  await finishReport(w, bot, reports, ts(2), resultUrl(101), "確定した判断: 警告は記録のみとする");
  assert.equal(await bot.stop(), 0);

  const again = w.bot();
  await again.clock.advance(86_400_001);
  void again.start();
  await again.untilReady();
  reply(w, "OK", ts(2));
  const correction = `${Number(ts(2).split(".")[0]) + 1}.000001`;
  reply(w, "記録に実行日時も追加して", correction);
  await again.waitFor(() => w.claudeRuns.length === 2, "続きの依頼で対応を頼む");
  const prompt = w.claudeRuns[1]!.options!.input!;
  assert.match(prompt, /続きの依頼のコメント/);
  assert.ok(!prompt.includes(resultUrl(101)), "前の結果を頼み文に書き足さない（課題の履歴から読む）");
  assert.deepEqual(w.comments.map((c) => [c.repo, c.number]), [[CH_A.repo, "5"], [CH_A.repo, "5"]], "同じ課題に積む");
  await finishReport(w, again, reports, correction, resultUrl(102), "実行日時を追加した");
  assert.equal(w.postsTo(CHANNEL, ts(2), "**作業結果**").length, 0);
  assert.equal(w.postsTo(CHANNEL, correction, "**作業結果**").length, 0);
  assert.equal(await again.stop(), 0);
});

test("F8-51: 課題へのリンクの無いスレッドと、親投稿が bot へのメンションのスレッドへのメンションの無い返信には、何も書かない（start の結線）", async (t) => {
  const { w, bot } = await setup(t);
  const unrelated = ts(10);
  const mentioned = ts(11);
  w.parentTexts.set(`${CHANNEL}:${unrelated}`, "通常の会話");
  w.parentTexts.set(`${CHANNEL}:${mentioned}`, `<@UBOT> ${ISSUE} を調べて`);
  reply(w, "OK", ts(20), unrelated);
  reply(w, "OK", ts(21), mentioned);
  await bot.waitFor(() => bot.output().includes("親投稿が bot へのメンション"), "対象外を判定する");
  assert.equal(w.postsTo(CHANNEL, unrelated).length + w.postsTo(CHANNEL, mentioned).length, 0);
  assert.equal(w.comments.length, 0);
  assert.equal(w.claudeRuns.length, 0);
  assert.equal(await bot.stop(), 0);
});

// C2 slackbot start（docs/v1/spec/cli.md の C2 のテストケース）と、#62 の F7（request.md の「F7 原則のテスト」）の入口からのテスト。
// 入口は main(["start"])。外の世界（Slack・GitHub・Claude Code・git・プロセス表・シグナル）は test/start-fakes.ts の偽物で差し替え、
// 設定のフォルダは一時のフォルダに作る。bot を止めるのはテストが差し替えたシグナルの口から、異常終了は Bot.crash で再現する。
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_FAILURE, EXIT_UNREACHABLE, EXIT_USAGE, main } from "../src/cli.js";
import { abortedIssueText, abortedReply } from "../src/journal.js";
import { NOT_STOPPED_REPLY } from "../src/limit.js";
import {
  APP_TOKEN,
  BOT_TOKEN,
  CH_A,
  CH_B,
  ENV_OK,
  SECRETS,
  T0,
  USER,
  World,
  channelsYml,
  envWith,
  ok,
  ts,
  type Bot,
} from "./start-fakes.js";

const A = CH_A.id!;
const B = CH_B.id!;
const CHANNELS_OK = channelsYml([CH_A, CH_B]);

/** 出力から [誤り]・[届かなかった] の項目の名前を取る。 */
function errorItems(text: string): string[] {
  return text
    .split("\n")
    .map((l) => /^\[(誤り|届かなかった)\] ([^:　]+)/.exec(l)?.[2])
    .filter((x): x is string => x !== undefined);
}

function lineOf(text: string, item: string): string {
  return text.split("\n").find((l) => l.startsWith(`[誤り] ${item}:`)) ?? "";
}

function assertNoSecrets(bot: Bot): void {
  for (const s of SECRETS) assert.ok(!bot.output().includes(s), `トークンの値が出た: ${s}\n${bot.output()}`);
}

/** 設定を書いて start を走らせ、終わるのを待つ（起動の検査で止まる場合）。 */
async function startFails(t: { after(fn: () => void): void }, env: string | undefined, channels: string | undefined, prepare?: (w: World) => void) {
  const w = new World(t);
  w.config(env, channels);
  prepare?.(w);
  const bot = w.bot();
  const code = await bot.start();
  assertNoSecrets(bot);
  return { w, bot, code, text: bot.output(), items: errorItems(bot.output()) };
}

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

/** 依頼して、課題が立ち（n 番目）、claude（local なら -p）が呼ばれるまで待つ。 */
async function request(w: World, bot: Bot, channel: string, n: number, issueNumber: number): Promise<void> {
  w.mention({ channel, ts: ts(n) });
  await bot.waitFor(() => w.postsTo(channel, ts(n), `課題 #${issueNumber} を作りました`).length === 1, `課題 #${issueNumber}`);
  // 頼み文（-p は標準入力、--cloud は引数）に依頼の印（チャンネルの ID と発言の時刻）が入る。
  const prompt = (c: World["procCalls"][number]) => c.options?.input ?? c.args.join(" ");
  await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "claude" && prompt(c).includes(ts(n))), `claude（依頼 ${n}）`);
}

const abortedPosts = (w: World, channel: string, n: number) => w.postsTo(channel, ts(n), "打ち切りました");
const abortedComments = (w: World, repo: string, issue: number) =>
  w.comments.filter((c) => c.repo === repo && c.number === String(issue) && c.body === abortedIssueText(issue));

// ---- C2 のテストケース ----

test("C2-1: 正しい設定で Socket Mode につなぎ（アプリのトークンで apps.connections.open・WebSocket・hello）、届いた app_mention を受付に渡して課題を立てる", async (t) => {
  const { w, bot } = await startRunning(t);
  const opens = w.httpCalls.filter((c) => c.req.url === "https://slack.com/api/apps.connections.open");
  assert.ok(opens.length >= 1);
  assert.ok(opens.every((c) => c.req.method === "POST" && c.req.headers.Authorization === `Bearer ${APP_TOKEN}`));
  assert.equal(w.sockets.length, 1);
  assert.match(w.sockets[0]!.url, /^wss:\/\/wss-fake\.slack\.com\//);
  const { socket, envelopeId } = w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.issues.length === 1 && w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1, "課題を立てる");
  assert.ok(socket.sent.includes(JSON.stringify({ envelope_id: envelopeId })), "受け取りを知らせた");
  assert.equal(w.issues[0]!.repo, "octo/one");
  await bot.waitFor(() => w.claudeRuns.length === 1, "claude -p");
  assert.equal(w.claudeRuns[0]!.options?.processGroup, true, "claude -p は別のプロセスグループで起こす（Q-D-070）");
  assert.equal(w.claudeRuns[0]!.options?.cwd, "/work/one");
  // 接続の URL（接続の鍵を含む）はログに出さない
  assert.ok(!bot.output().includes("ticket="), bot.output());
  assert.equal(await bot.stop(), 0);
  assertNoSecrets(bot);
});

test("C2-2: 実行の方法が無いチャンネルを名指して 1 で終わり、WebSocket を開かない", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([{ ...CH_A, mode: undefined }, CH_B]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "実行の方法"), /チャンネル C0000000001/);
  assert.equal(r.w.sockets.length, 0);
});

test("F2-12: start が channels.yml の claude_args を 1 要素ずつローカルの claude -p に渡す", async (t) => {
  const opts = ["--add-dir", "/work/shared data", "--permission-mode=manual", "--tools", "", "--append-system-prompt", "- Include a summary."];
  const channels = `${channelsYml([CH_A]).trimEnd()}\n    claude_args: ${JSON.stringify(opts)}\n`;
  const { w, bot } = await startRunning(t, ENV_OK, channels);
  await request(w, bot, A, 1, 1);
  const call = w.procCalls.find((c) => c.command === "claude" && c.args[0] === "-p")!;
  assert.deepEqual(call.args, ["-p", "--session-id", call.args[2], ...opts]);
  assert.equal(await bot.stop(), 0);
});

test("C4-39: 起動の検査で不正な claude_args を拒否し、WebSocket を開かない", async (t) => {
  const examples = [
    { mode: "local", args: '"--model sonnet"' },
    { mode: "local", args: "[--model, 123]" },
    { mode: "local", args: "[--session-id=example]" },
    { mode: "local", args: "[--safe-mode]" },
    { mode: "local", args: "[--help]" },
    { mode: "local", args: "[--bg]" },
    { mode: "local", args: "[--background]" },
    { mode: "local", args: "[--desktop]" },
    { mode: "local", args: "[--environment, review]" },
    { mode: "local", args: "[--disable-slash-commands]" },
    { mode: "local", args: "[--model]" },
    { mode: "local", args: "[--model, -n, session]" },
    { mode: "local", args: "[--output-format, yaml]" },
    { mode: "local", args: "[--output-format, stream-json]" },
    { mode: "local", args: "[--max-budget-usd, 'zero']" },
    { mode: "local", args: "[--permission-mode, --model, sonnet]" },
    { mode: "local", args: "[--permission-mode, manual, --permission-mode=bypassPermissions]" },
    { mode: "cloud", args: "[--model, sonnet]" },
  ];
  for (const { mode, args } of examples) {
    const channels = `${channelsYml([{ ...CH_A, mode }]).trimEnd()}\n    claude_args: ${args}\n`;
    const r = await startFails(t, ENV_OK, channels);
    assert.equal(r.code, EXIT_FAILURE, channels);
    assert.match(lineOf(r.text, "設定のファイルの読み方"), /claude_args/);
    assert.equal(r.w.sockets.length, 0);
    assert.equal(r.w.httpCalls.length, 0);
  }
  const invalidYaml = `${channelsYml([CH_A]).trimEnd()}\n    claude_args: [--model, sonnet\n`;
  const r = await startFails(t, ENV_OK, invalidYaml);
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "設定のファイルの読み方"), /channels\.yml.*YAML/);
  assert.equal(r.w.httpCalls.length, 0);
});

test("C2-3: local の作業フォルダが別のリポジトリの clone なら、そのチャンネルを名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, CHANNELS_OK, (w) => w.git.set("/work/one", "git@github.com:octo/other.git"));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "作業フォルダ"), /チャンネル C0000000001.*別のリポジトリ/);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-6: SLACK_BOT_TOKEN が誤りなら 1 で、端末の出力・ログにトークンの値が出ない", async (t) => {
  const r = await startFails(t, ENV_OK, CHANNELS_OK, (w) => w.rejectedTokens.add(BOT_TOKEN));
  assert.equal(r.code, EXIT_FAILURE);
  assert.ok(r.items.includes("Slack への接続"), r.text);
  assert.match(lineOf(r.text, "Slack への接続"), /SLACK_BOT_TOKEN/);
  assert.equal(r.w.sockets.length, 0);
  // assertNoSecrets は startFails の中で見た。陽性対照: 設定のファイルにはトークンがある（出力に出うる値を運んでいる）
  assert.ok(readFileSync(join(r.w.dir, ".env"), "utf8").includes(BOT_TOKEN));
});

test("C2-7: 動いている bot（local の依頼 1 が対応中）があるとき、2 つ目は「既に動いている」で 1、依頼 1 の claude -p は止められず、2 つ目は Slack にも GitHub にも書かない", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  await bot.waitFor(() => readFileSync(join(w.dir, "runs.json"), "utf8").includes(String(w.claudeRuns[0]!.pid)), "実行の記録を書き終える");
  const runsBefore = readFileSync(join(w.dir, "runs.json"), "utf8");
  const before = { posts: w.posts.length, comments: w.comments.length, issues: w.issues.length };
  const second = w.bot();
  const code = await second.start();
  assert.equal(code, EXIT_FAILURE);
  assert.match(second.output(), /既に動いている/);
  assert.deepEqual(w.table.kills, [], "止める指定・kill を出さない");
  assert.equal(w.claudeRuns[0]!.ended, false);
  assert.deepEqual({ posts: w.posts.length, comments: w.comments.length, issues: w.issues.length }, before);
  assert.deepEqual(w.httpCalls.filter((c) => c.bot === second), [], "2 つ目は Slack に何も問い合わせない");
  assert.deepEqual(w.procCalls.filter((c) => c.bot === second), [], "2 つ目は gh・claude・git を走らせない");
  assert.equal(readFileSync(join(w.dir, "runs.json"), "utf8"), runsBefore, "実行の記録を書き換えない");
  assert.equal(await bot.stop(), 0);
});

test("C2-8: 前の bot が異常終了して残った錠（持ち主が死んでいる・pid が使い回された）があっても起動する", async (t) => {
  for (const kind of ["死んでいる", "使い回された"] as const) {
    const w = new World(t);
    w.config(ENV_OK, CHANNELS_OK);
    const stalePid = w.allocPid();
    if (kind === "使い回された") w.table.add(stalePid, new Date(T0.getTime() + 3_600_000)); // 別のプロセスが同じ pid で生きている
    writeFileSync(join(w.dir, "start.lock"), `${JSON.stringify({ pid: stalePid, startedAt: T0.toISOString() })}\n`);
    const bot = w.bot();
    void bot.start();
    await bot.untilReady();
    const lock = JSON.parse(readFileSync(join(w.dir, "start.lock"), "utf8")) as { pid: number };
    assert.equal(lock.pid, bot.pid, kind);
    assert.deepEqual(w.table.kills, [], "残った錠の持ち主を止めない");
    assert.equal(await bot.stop(), 0);
  }
});

test("C2-9: 時間の上限 0・1・1440・1441・05・５・5.0・-0 のうち 1 と 1440 だけで起動し、ほかは時間の上限を名指して 1", async (t) => {
  for (const value of ["0", "1", "1440", "1441", "05", "５", "5.0", "-0"]) {
    const env = envWith(`TIME_LIMIT_MINUTES=${value}\n`);
    if (value === "1" || value === "1440") {
      const { bot } = await startRunning(t, env);
      assert.match(bot.out, new RegExp(`時間の上限 ${value} 分`));
      assert.equal(await bot.stop(), 0);
      continue;
    }
    const r = await startFails(t, env, CHANNELS_OK);
    assert.equal(r.code, EXIT_FAILURE, value);
    assert.deepEqual(r.items, ["時間の上限"], value);
    assert.equal(r.w.sockets.length, 0, value);
  }
});

test("C2-10: 2 つのチャンネルが同じ作業フォルダなら 2 つを名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A, { ...CH_B, workdir: "/work/one" }]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "同じ作業フォルダ"), /チャンネル C0000000001.*と.*チャンネル C0000000002/);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-11: 許可リストが空なら許可リストを名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A, CH_B], "[]"));
  assert.equal(r.code, EXIT_FAILURE);
  assert.deepEqual(r.items, ["許可リスト"]);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-12: cloud のチャンネルに作業フォルダが無ければ、そのチャンネルを名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A, { ...CH_B, mode: "cloud", workdir: undefined }]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "作業フォルダ"), /チャンネル C0000000002.*workdir/);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-13: .env が無ければ .env と spin-slackbot init を知らせて 1、Slack のトークン・時間の上限を名指さない", async (t) => {
  const r = await startFails(t, undefined, CHANNELS_OK);
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "設定のファイル"), /\.config\/slackbot\/\.env/);
  assert.match(r.text, /slackbot init/);
  assert.ok(!r.items.includes("Slack のトークン") && !r.items.includes("時間の上限") && !r.items.includes("Slack への接続"), r.text);
  assert.deepEqual(r.items, ["設定のファイル"]);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-14: 作業のリポジトリが spin-dd なら owner/name の形を知らせて 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([{ ...CH_A, repo: "spin-dd" }, CH_B]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "作業のリポジトリ"), /owner\/name/);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-15: 時間の上限と許可リストの誤りを両方並べる", async (t) => {
  const r = await startFails(t, envWith(""), channelsYml([CH_A, CH_B], "[]"));
  assert.equal(r.code, EXIT_FAILURE);
  assert.deepEqual(r.items.sort(), ["時間の上限", "許可リスト"].sort());
});

test("C2-16: ネットワークが切れていれば、つながらないと知らせて 3（1 と違う）", async (t) => {
  const r = await startFails(t, ENV_OK, CHANNELS_OK, (w) => (w.slack = "down"));
  assert.equal(r.code, EXIT_UNREACHABLE);
  assert.notEqual(EXIT_UNREACHABLE, EXIT_FAILURE);
  assert.match(r.text, /Slack につながらない/);
  assert.deepEqual(r.items, ["Slack への接続"]);
  assert.equal(r.w.sockets.length, 0);
  // 検査を通った後に、Socket Mode の最初の接続ができない（hello が来ない）ときも 3
  const w = new World(t);
  w.config(ENV_OK, CHANNELS_OK);
  w.hello = false;
  const bot = w.bot();
  void bot.start();
  await bot.waitFor(() => bot.code !== undefined, "終わる", 5_000);
  assert.equal(bot.code, EXIT_UNREACHABLE, bot.output());
  assert.match(bot.output(), /Slack につながらない/);
  assert.ok(!bot.ready);
});

test("C2-17: チャンネルの ID #general なら、チャンネルの ID を名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([{ ...CH_A, id: "#general" }, CH_B]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.deepEqual(r.items, ["チャンネルの ID"]);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-18: 同じチャンネルの ID が 2 回なら、その ID を名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A, { ...CH_B, id: A }]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "チャンネルの ID"), /C0000000001 が 2 回/);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-19: 許可リストに @taro なら許可リストを名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A, CH_B], '["@taro"]'));
  assert.equal(r.code, EXIT_FAILURE);
  assert.deepEqual(r.items, ["許可リスト"]);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-20: 同じ設定で 2 つを同時に起こすと、依頼を待つのは 1 つだけで、もう 1 つは「既に動いている」で 1", async (t) => {
  const w = new World(t);
  w.config(ENV_OK, CHANNELS_OK);
  const one = w.bot();
  const two = w.bot();
  void one.start();
  void two.start();
  await one.waitFor(() => (one.ready || one.code !== undefined) && (two.ready || two.code !== undefined), "片方が待ち、片方が終わる");
  const [winner, loser] = one.ready ? [one, two] : [two, one];
  assert.equal(winner.ready, true);
  assert.equal(loser.ready, false);
  assert.equal(loser.code, EXIT_FAILURE);
  assert.match(loser.output(), /既に動いている/);
  assert.equal(w.sockets.length, 1, "Socket Mode につなぐのは 1 つだけ");
  assert.equal(await winner.stop(), 0);
});

test("C2-21: spin-slackbot strat・spin-slackbot start --foo・spin-slackbot は使い方を出して 0 以外", async (t) => {
  const w = new World(t);
  w.config(ENV_OK, CHANNELS_OK);
  for (const argv of [["strat"], ["start", "--foo"], []]) {
    const bot = w.bot();
    const code = await bot.start(argv);
    assert.notEqual(code, 0, argv.join(" "));
    assert.equal(code, EXIT_USAGE, argv.join(" "));
    assert.match(bot.err, /使い方: spin-slackbot/);
    assert.match(bot.err, /start/);
  }
  assert.deepEqual(w.httpCalls, []);
  assert.deepEqual(w.procCalls, []);
  assert.throws(() => readFileSync(join(w.dir, "start.lock")), /ENOENT/, "錠を作らない");
  // 引数の誤りは本物の口を作る前に返す（main をそのまま呼んでも同じ）
  let stderr = "";
  assert.equal(await main(["start", "--foo"], { stdout: () => {}, stderr: (s) => (stderr += s) }, { home: w.home }), EXIT_USAGE);
  assert.match(stderr, /使い方/);
});

test("C2-22: 許可リスト u012abcdef で起動し、U012ABCDEF の依頼に課題を立てて返す", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, channelsYml([CH_A, CH_B], "[u012abcdef]"));
  w.mention({ channel: A, user: "U012ABCDEF", ts: ts(1) });
  await bot.waitFor(() => w.postsTo(A, ts(1), "課題 #1 を作りました").length === 1, "課題を立てて返す");
  assert.equal(w.issues.length, 1);
  assert.equal(await bot.stop(), 0);
});

test("C2-23: 時間の上限の欄が無い・値が空なら、どちらも時間の上限を名指して 1、WebSocket を開かない", async (t) => {
  for (const env of [envWith(""), envWith("TIME_LIMIT_MINUTES=\n")]) {
    const r = await startFails(t, env, CHANNELS_OK);
    assert.equal(r.code, EXIT_FAILURE);
    assert.deepEqual(r.items, ["時間の上限"]);
    assert.equal(r.w.sockets.length, 0);
  }
});

/** 依頼 1 を local の A で対応中にし、対応を頼んだ時刻を返す。 */
async function workingOnA(w: World, bot: Bot): Promise<Date> {
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.claudeRuns.length === 1, "claude -p");
  return bot.clock.now();
}

test("C2-24: 時間の上限の行が「名前 = 10」「名前=20」なら起動し、上限は 20 分（10 分＋1 秒では打ち切らず、20 分＋1 秒で打ち切る）", async (t) => {
  const { w, bot } = await startRunning(t, envWith("TIME_LIMIT_MINUTES = 10\nTIME_LIMIT_MINUTES=20\n"));
  assert.match(bot.out, /時間の上限 20 分/);
  const began = await workingOnA(w, bot);
  await bot.clock.advanceTo(began, 10 * 60_000 + 1_000);
  await bot.clock.advance(15_000); // 打ち切るなら、コメントを読む待ちと止める待ちを過ぎている
  assert.equal(abortedPosts(w, A, 1).length, 0, "10 分＋1 秒では打ち切らない");
  await bot.clock.advanceTo(began, 20 * 60_000 + 1_000);
  await bot.waitFor(() => abortedPosts(w, A, 1).length === 1, "20 分＋1 秒で打ち切る", 1_000);
  assert.equal(await bot.stop(), 0);
});

test("C2-25: 全角空白で囲んだ 15 を 15 分として起動する（15 分＋1 秒で打ち切る）", async (t) => {
  const { w, bot } = await startRunning(t, envWith("TIME_LIMIT_MINUTES=　15　\n"));
  assert.match(bot.out, /時間の上限 15 分/);
  const began = await workingOnA(w, bot);
  await bot.clock.advanceTo(began, 15 * 60_000);
  await bot.clock.advance(0);
  assert.equal(abortedPosts(w, A, 1).length, 0, "15 分ちょうどでは打ち切らない");
  await bot.clock.advanceTo(began, 15 * 60_000 + 1_000);
  await bot.waitFor(() => abortedPosts(w, A, 1).length === 1, "15 分＋1 秒で打ち切る", 1_000);
  assert.equal(await bot.stop(), 0);
});

test("C2-26: origin が https://gitlab.com/O/R.git なら、そのチャンネルを名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, CHANNELS_OK, (w) => w.git.set("/work/one", "https://gitlab.com/octo/one.git"));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "作業フォルダ"), /チャンネル C0000000001/);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-27: 実行の方法 Cloud で起動し、依頼を claude --cloud に頼む", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, channelsYml([{ ...CH_A, mode: "Cloud" }, CH_B]));
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.procCalls.some((c) => c.command === "claude"), "claude");
  const calls = w.procCalls.filter((c) => c.command === "claude");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.args[0], "--cloud");
  assert.equal(calls[0]!.options?.cwd, "/work/one");
  assert.equal(w.claudeRuns.length, 0, "claude -p を起こさない");
  assert.equal(await bot.stop(), 0);
});

test("C2-28: 許可リストが 1 つの文字列なら channels.yml と許可リスト（allowed_users）を名指して 1、WebSocket を開かない", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A, CH_B], "U0123456789"));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "設定のファイルの読み方"), /channels\.yml の allowed_users（許可リスト）が並びでない/);
  assert.equal(r.w.sockets.length, 0);
  assert.equal(r.w.httpCalls.length, 0);
});

test("C2-29: .env に = の無い行 SLACK_BOT_TOKEN があれば、.env とその行を名指して 1、トークンの値が出ない", async (t) => {
  const r = await startFails(t, `SLACK_BOT_TOKEN\nSLACK_APP_TOKEN=${APP_TOKEN}\nTIME_LIMIT_MINUTES=30\n`, CHANNELS_OK);
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "設定のファイルの読み方"), /\.env の 1 行目 ?に「=」が無い/);
  assert.ok(!r.text.includes(APP_TOKEN));
  assert.equal(r.w.sockets.length, 0);
});

test("C2-30: bot がチャンネルに加わっていなくても起動する（conversations.info を呼ばない）", async (t) => {
  // 偽の Slack は conversations.info に応えない（呼べば加わっていないことになる）。ログインの確かめ（gh・claude）も起動の検査に無い。
  const { w, bot } = await startRunning(t);
  assert.deepEqual(w.httpCalls.filter((c) => c.req.url.endsWith("/conversations.info")), []);
  assert.deepEqual(w.procCalls.filter((c) => (c.command === "gh" && c.args[0] !== "issue") || c.command === "claude"), []);
  assert.equal(await bot.stop(), 0);
});

test("C2-31: channels.yml が読めず時間の上限も無ければ、channels.yml と時間の上限を名指し、許可リスト・チャンネルの ID を名指さずに 1", async (t) => {
  const r = await startFails(t, envWith(""), "allowed_users: [U1\nchannels: :\n");
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "設定のファイルの読み方"), /channels\.yml/);
  assert.deepEqual(r.items.sort(), ["時間の上限", "設定のファイルの読み方"].sort());
  assert.equal(r.w.sockets.length, 0);
});

test("C2-32: channels.yml が無ければ、それと spin-slackbot init を知らせて 1、channels.yml の項目を名指さず、WebSocket を開かない", async (t) => {
  const r = await startFails(t, ENV_OK, undefined);
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "設定のファイル"), /channels\.yml/);
  assert.match(r.text, /slackbot init/);
  assert.deepEqual(r.items, ["設定のファイル"]);
  assert.equal(r.w.sockets.length, 0);
});

test("C2-33: ID C012ABCDEF と c012abcdef があれば、同じ ID が 2 回としてチャンネルの ID を名指して 1", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([{ ...CH_A, id: "C012ABCDEF" }, { ...CH_B, id: "c012abcdef" }]));
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(lineOf(r.text, "チャンネルの ID"), /2 回/);
  assert.equal(r.w.sockets.length, 0);
});

// ---- #62 の F7（入口から）----

test("F7-4: Slack のトークンの誤りで起動に失敗したとき、bot のログ（端末の出力）にトークンの値が出ない", async (t) => {
  const r = await startFails(t, ENV_OK, CHANNELS_OK, (w) => {
    w.rejectedTokens.add(BOT_TOKEN);
    w.rejectedTokens.add(APP_TOKEN);
  });
  assert.equal(r.code, EXIT_FAILURE);
  assert.match(r.text, /SLACK_BOT_TOKEN を Slack が受け付けない/);
  for (const s of SECRETS) assert.ok(!r.bot.out.includes(s) && !r.bot.err.includes(s));
  // 陽性対照: 偽の Slack にはトークンの値が届いている（出力に出うる値を運んでいる）
  assert.ok(r.w.httpCalls.some((c) => c.req.headers.Authorization === `Bearer ${BOT_TOKEN}`));
});

test("F7-5: チャンネル A・B の依頼が対応中に止めて（SIGINT）起動し直すと、2 つのスレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  await request(w, bot, B, 2, 2);
  assert.equal(await bot.stop(), 0);
  assert.ok(w.claudeRuns.every((r) => r.ended), "止めるときに claude -p も止める");
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedPosts(w, B, 2).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  assert.equal(abortedComments(w, "octo/two", 2).length, 1);
  assert.equal(await again.stop(), 0);
  assert.equal(abortedPosts(w, A, 1).length + abortedPosts(w, B, 2).length, 2);
});

test("F7-6: 止まるときに GitHub が応えず、応えるようになってから起動すると、課題に「打ち切った」が 1 回", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  w.ghComment = "fail";
  assert.equal(await bot.stop(), 0);
  assert.equal(abortedComments(w, "octo/one", 1).length, 0);
  assert.equal(abortedPosts(w, A, 1).length, 1, "スレッドには止まるときに書いた");
  w.ghComment = "ok";
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  assert.equal(abortedPosts(w, A, 1).length, 1, "スレッドには書き直さない");
  assert.equal(await again.stop(), 0);
});

test("F7-7: 止まるときも次の起動のときも GitHub が応えないと、書けなかったことがログに残り、GitHub が応えるようになってから 2 度目に止めるときも 2 度目の起動のときも書き直さない", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  w.ghComment = "fail";
  assert.equal(await bot.stop(), 0);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.match(again.err, /課題に書けなかったので、もう書き直さない: repo=octo\/one issue=#1/);
  // GitHub が応えるようになってから、もう一度止める。
  w.ghComment = "ok";
  assert.equal(await again.stop(), 0);
  assert.equal(w.procCalls.filter((c) => c.bot === again && c.command === "gh" && c.args[1] === "comment").length, 1, "2 度目に止めるときは書き直さない（起動したときの 1 回だけ）");
  assert.equal(abortedComments(w, "octo/one", 1).length, 0);
  const third = w.bot();
  void third.start();
  await third.untilReady();
  assert.deepEqual(w.procCalls.filter((c) => c.bot === third && c.command === "gh" && c.args[1] === "comment"), [], "書き直さない");
  assert.equal(abortedComments(w, "octo/one", 1).length, 0);
  assert.equal(await third.stop(), 0);
});

test("F7-8: 何も書けずに止まった（止める処理を通らない）後に起動すると、スレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  bot.crash();
  assert.equal(abortedPosts(w, A, 1).length, 0);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  assert.equal(await again.stop(), 0);
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
});

test("F7-10: 異常終了で残った claude -p を起動した bot が止め、依頼 1 に「打ち切った」が 1 回ずつ、同じチャンネルの依頼 2 は断られずに対応中", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  assert.equal(left.ended, false, "claude -p が残った");
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(left.ended, true, "起動した bot が止めた");
  assert.ok(w.table.kills.some((k) => k.pid === left.pid && k.group), "グループごと止める");
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
  await request(w, again, A, 2, 2);
  assert.equal(w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length, 0);
  assert.equal(w.claudeRuns.length, 2, "依頼 2 は対応中（claude -p を頼んだ）");
  assert.equal(await again.stop(), 0);
});

test("F7-19: 上限で止められず「打ち切った」を書いた依頼 1 の実行を、止める bot も止められず、起動した bot が止めた後、依頼 1 にはもう何も書かれず、依頼 2 は対応中", async (t) => {
  const { w, bot } = await startRunning(t, envWith("TIME_LIMIT_MINUTES=1\n"), CHANNELS_OK, (world) => (world.stoppable = false));
  const began = await workingOnA(w, bot);
  const left = w.claudeRuns[0]!;
  await bot.clock.advanceTo(began, 61_000);
  await bot.waitFor(() => abortedPosts(w, A, 1).length === 1 && abortedComments(w, "octo/one", 1).length === 1, "上限で打ち切る", 1_000);
  await bot.waitFor(() => /claude -p を止められなかった/.test(bot.err), "上限で止められない", 1_000);
  assert.equal(await bot.stop(), 0); // 止める bot も止められない
  assert.equal(left.ended, false);
  assert.match(readFileSync(join(w.dir, "runs.json"), "utf8"), new RegExp(`"pid": ${left.pid}`), "記録に残す");
  w.table.setStoppable(left.pid, true);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(left.ended, true, "起動した bot が止めた");
  w.stoppable = true;
  await request(w, again, A, 2, 2);
  assert.equal(w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length, 0);
  assert.equal(abortedPosts(w, A, 1).length, 1, "依頼 1 のスレッドにはもう何も書かない");
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "依頼 1 の課題にはもう何も書かない");
  assert.equal(w.postsTo(A, ts(1)).length, 2, "課題を作った知らせと打ち切りの 2 つだけ");
  assert.equal(await again.stop(), 0);
});

/** F7-11・12・14 の前提: local の依頼 1 が対応中に bot が異常終了して claude -p が残り、起動した bot がそれを止められない。 */
async function unstoppableLeftover(t: { after(fn: () => void): void }, prepare?: (w: World) => void) {
  const { w, bot } = await startRunning(t, ENV_OK, CHANNELS_OK, (world) => {
    world.stoppable = false;
    prepare?.(world);
  });
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.equal(left.ended, false, "起動した bot も止められない");
  w.stoppable = true;
  return { w, bot: again, left };
}

test("F7-11: 残った実行を起動した bot が止められないと、同じチャンネルの依頼 2 は課題が立たず「前の実行が止まっていない」で断られる", async (t) => {
  const { w, bot } = await unstoppableLeftover(t);
  w.mention({ channel: A, ts: ts(2) });
  await bot.waitFor(() => w.postsTo(A, ts(2)).length === 1, "断る");
  assert.deepEqual(w.postsTo(A, ts(2)).map((p) => p.text), [NOT_STOPPED_REPLY]);
  assert.equal(w.issues.length, 1, "依頼 2 の課題は立たない");
  assert.equal(await bot.stop(1_000), 0);
});

test("F7-12: F7-11 の後に残った実行が止まると、依頼 4 は断られずに対応中、断られた依頼 2 は動かない", async (t) => {
  const { w, bot, left } = await unstoppableLeftover(t);
  w.mention({ channel: A, ts: ts(2) });
  await bot.waitFor(() => w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length === 1, "依頼 2 を断る");
  w.table.die(left.pid); // 残った実行が止まる
  await bot.waitFor(() => /残った実行が止まった/.test(bot.err), "見張りが止まったと気づく", 1_000);
  await request(w, bot, A, 4, 2);
  assert.equal(w.postsTo(A, ts(4), NOT_STOPPED_REPLY).length, 0);
  assert.equal(w.issues.length, 2, "依頼 1 と依頼 4 の課題だけ");
  const prompts = w.claudeRuns.map((r) => r.options?.input ?? "");
  assert.equal(prompts.filter((p) => p.includes(ts(2))).length, 0, "断られた依頼 2 は動かない");
  assert.equal(prompts.filter((p) => p.includes(ts(4))).length, 1);
  assert.equal(await bot.stop(1_000), 0);
});

test("F7-14: F7-11 と同じで Slack への返信が失敗すると、「前の実行が止まっていない」は送り直されずログに残り、依頼 2 の課題は立たない", async (t) => {
  const { w, bot } = await unstoppableLeftover(t);
  w.failPost = (p) => p.threadTs === ts(2);
  w.mention({ channel: A, ts: ts(2) });
  await bot.waitFor(() => w.failedPosts.length === 1, "返信を試す");
  await bot.clock.advance(60_000);
  await bot.waitFor(() => /スレッドに返せなかった: channel=C0000000001 thread=/.test(bot.err), "ログに残す");
  assert.equal(w.failedPosts.length, 1, "送り直さない");
  assert.equal(w.failedPosts[0]!.text, NOT_STOPPED_REPLY);
  assert.equal(w.issues.length, 1, "依頼 2 の課題は立たない");
  assert.equal(await bot.stop(1_000), 0);
});

test("F7-15: Ctrl-C で止めるときに止められず、起動した bot も止められないと、依頼 2 は「前の実行が止まっていない」で断られ、起動の知らせに作業フォルダが名指される", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, CHANNELS_OK, (world) => (world.stoppable = false));
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  assert.equal(await bot.stop(1_000), 0);
  assert.equal(left.ended, false, "Ctrl-C で止めるときに止められない");
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.equal(left.ended, false, "起動した bot も止められない");
  assert.match(again.out, /止められなかった: 作業フォルダ \/work\/one/);
  w.mention({ channel: A, ts: ts(2) });
  await again.waitFor(() => w.postsTo(A, ts(2)).length === 1, "断る");
  assert.deepEqual(w.postsTo(A, ts(2)).map((p) => p.text), [NOT_STOPPED_REPLY]);
  assert.equal(await again.stop(1_000), 0);
});

test("F7-18: チャンネル A を設定から消して起動し、残った実行を止められないと、起動の知らせに作業フォルダが名指され、ほかのチャンネルの依頼は進む", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, CHANNELS_OK, (world) => (world.stoppable = false));
  await request(w, bot, A, 1, 1);
  bot.crash();
  w.config(ENV_OK, channelsYml([CH_B]));
  w.stoppable = true;
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.match(again.out, /止められなかった: 作業フォルダ \/work\/one/);
  await request(w, again, B, 2, 2);
  assert.equal(w.issues[1]!.repo, "octo/two");
  assert.equal(w.postsTo(B, ts(2), NOT_STOPPED_REPLY).length, 0);
  assert.equal(await again.stop(1_000), 0);
});

// ---- 止めるときに課題の作成・コメントを最大 10 秒待つ（Q-D-090・F7-21〜F7-26） ----
// 「止まりはじめてから N 秒後に課題が立つ」は、偽の時計の sleep(N) を課題の作成（コメント）の門にして作る。
// 門は止める直前に作る（その間に時計を進めない）ので、門の時刻は止まりはじめた時刻から数えて N 秒になる。

const creates = (w: World, bot: Bot) => w.procCalls.filter((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create").length;

/** 時計を ms だけ進め（その間に起きる待ちを起こす）、時計を進めずに少し待つ（本物のファイルの読み書きを挟む）。 */
async function elapse(bot: Bot, ms: number): Promise<void> {
  await bot.clock.advance(ms);
  for (let i = 0; i < 50 && bot.code === undefined && bot.exits.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
}

test("F7-21: 課題を作っている途中に Ctrl-C で止め、3 秒後に課題が立つと、立つまで待ってから止まり、スレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = bot.clock.sleep(3_000);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
  bot.terminalSignal("SIGINT");
  await elapse(bot, 2_999);
  assert.equal(bot.code, undefined, "課題が立つまで待つ");
  assert.equal(w.issues.length, 0);
  await elapse(bot, 1);
  await bot.waitFor(() => bot.code !== undefined, "止まる");
  assert.equal(bot.code, 0);
  assert.equal(w.issues.length, 1, "課題が立った");
  assert.equal(w.claudeRuns.length, 0, "対応を頼まない（依頼 1 は打ち切った）");
  assert.equal(abortedPosts(w, A, 1).length, 1, "止まる前にスレッドに書く");
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "止まる前に課題に書く");
  assert.doesNotMatch(bot.output(), /待っても終わらないので/);
  // 依頼 1 は終わりの状態（打ち切った）: 次の起動でも書き直さない。
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(await again.stop(), 0);
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
});

test("F7-22: 続きの依頼を課題に書いている途中に Ctrl-C で止め、3 秒後にコメントが付くと、付くまで待ってから止まり、スレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  assert.equal(await bot.stop(), 0);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  const before = { posts: abortedPosts(w, A, 1).length, comments: abortedComments(w, "octo/one", 1).length };
  let gated = false;
  w.ghCommentGate = () => {
    if (gated) return undefined;
    gated = true;
    return again.clock.sleep(3_000);
  };
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" });
  await again.waitFor(() => gated, "続きの依頼を課題に書きはじめる");
  again.terminalSignal("SIGINT");
  await elapse(again, 2_999);
  assert.equal(again.code, undefined, "コメントが付くまで待つ");
  await elapse(again, 1);
  await again.waitFor(() => again.code !== undefined, "止まる");
  assert.equal(again.code, 0);
  const followUps = w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body.includes("テストも足して"));
  assert.equal(followUps.length, 1, "続きの依頼のコメントが付いた");
  assert.equal(w.claudeRuns.filter((r) => r.bot === again).length, 0, "対応を頼まない（続きの依頼 2 は打ち切った）");
  assert.equal(abortedPosts(w, A, 1).length, before.posts + 1, "止まる前にスレッドに 1 回書く");
  assert.equal(abortedComments(w, "octo/one", 1).length, before.comments + 1, "止まる前に課題に 1 回書く");
  const third = w.bot();
  void third.start();
  await third.untilReady();
  assert.equal(await third.stop(), 0);
  assert.equal(abortedPosts(w, A, 1).length, before.posts + 1, "次の起動でも書き直さない");
  assert.equal(abortedComments(w, "octo/one", 1).length, before.comments + 1);
});

test("F8-93: 紐づいていない報告スレッドの最初の指示で親投稿を読む間に Ctrl-C で止め、3 秒後に読み終えると、スレッドを課題に紐づけ、計画の修正のコメントが付くまで待ってから止まり、スレッドと課題に「打ち切った」が 1 回ずつ（Q-D-108・#229）", async (t) => {
  const { w, bot } = await startRunning(t);
  // 定期処理が書いた親投稿（課題 #5 へのリンクが 1 つ）のスレッド。今の計画は課題の本文。
  w.parentTexts.set(`${A}:${ts(1)}`, "毎朝の点検 https://github.com/octo/one/issues/5");
  w.ghView = () => ok(JSON.stringify({ body: "計画: 依存を上げる", comments: [] }));
  // 親投稿の読みは、止まりはじめてから 3 秒後に応える（門は止める直前に作るので、その間に時計を進めない）。
  let gated = false;
  w.slackReadGate = () => {
    if (gated) return undefined;
    gated = true;
    return bot.clock.sleep(3_000);
  };
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> ここを計画に追加して" });
  await bot.waitFor(() => gated, "親投稿を読みはじめる");
  bot.terminalSignal("SIGINT");
  await elapse(bot, 2_999);
  assert.equal(bot.code, undefined, "読み終えて課題に書くまで待つ");
  assert.equal(w.comments.length, 0);
  await elapse(bot, 1);
  await bot.waitFor(() => bot.code !== undefined, "止まる");
  assert.equal(bot.code, 0);
  const planComments = w.comments.filter((c) => c.repo === "octo/one" && c.number === "5" && c.body.includes("ここを計画に追加して"));
  assert.equal(planComments.length, 1, "読み終えて紐づけ、計画の修正のコメントが 1 件付いた");
  assert.equal(w.claudeRuns.length, 0, "対応を頼まない（指示は打ち切った）");
  assert.equal(abortedPosts(w, A, 1).length, 1, "止まる前にスレッドに 1 回書く");
  assert.equal(abortedComments(w, "octo/one", 5).length, 1, "止まる前に課題に 1 回書く");
  const bound = JSON.parse(readFileSync(join(w.dir, "report-threads.json"), "utf8")) as { channel: string; ts: string; repo: string; issue: { number: number } }[];
  assert.deepEqual(
    bound.map((b) => [b.channel, b.ts, b.repo, b.issue.number]),
    [[A, ts(1), "octo/one", 5]],
    "スレッドを課題 #5 に紐づけた",
  );
  assert.doesNotMatch(bot.output(), /待っても終わらないので/);
  // 指示は終わりの状態（打ち切った）: 次の起動でも書き直さない。
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(await again.stop(), 0);
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 5).length, 1);
});

test("F8-34: 報告スレッドで承認し、PC の claude にログインしていない（claude -p が 1 で終わり結果のコメントが無い）と承認は失敗し、作業の後なので次の「ここも直して」は続きの依頼として受け付ける（start の結線・時間の上限の口を通す）", async (t) => {
  const { w, bot } = await startRunning(t);
  w.parentTexts.set(`${A}:${ts(1)}`, "毎朝の点検 https://github.com/octo/one/issues/5");
  w.ghView = () => ok(JSON.stringify({ body: "計画: 依存を上げる", comments: [] }));
  const approvals = () => w.comments.filter((c) => c.repo === "octo/one" && c.number === "5" && c.body.includes("承認した計画: "));
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> この計画で進めて" });
  await bot.waitFor(() => w.claudeRuns.length === 1, "承認で claude -p を起こす");
  assert.equal(approvals().length, 1);
  w.claudeRuns[0]!.exit({ code: 1, stdout: "", stderr: "Invalid API key · Please run /login" });
  await bot.waitFor(() => w.postsTo(A, ts(1)).some((p) => p.text.includes("対応を頼めませんでした")), "承認が失敗したことを返す");
  w.mention({ channel: A, ts: ts(3), thread_ts: ts(1), text: "<@UBOT> ここも直して" });
  await bot.waitFor(() => w.claudeRuns.length === 2, "続きの依頼で claude -p を起こす");
  assert.equal(approvals().length, 1, "承認のコメントは増えない");
  const followUps = w.comments.filter((c) => c.repo === "octo/one" && c.number === "5" && c.body.includes("ここも直して"));
  assert.equal(followUps.length, 1, "続きの依頼のコメントが付く");
  assert.ok(w.postsTo(A, ts(1)).some((p) => p.text.startsWith("課題 #5 に続きの依頼を書きました")), w.postsTo(A, ts(1)).map((p) => p.text).join("\n"));
  w.claudeRuns[1]!.exit();
  assert.equal(await bot.stop(), 0);
});

test("F7-23: 課題を作っている途中に Ctrl-C で止め、GitHub が応えず課題が立たないと、止まりはじめてから 10 秒で、課題を待たずに止まる", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = new Promise<void>(() => undefined);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
  bot.terminalSignal("SIGINT");
  await elapse(bot, 9_999);
  assert.equal(bot.code, undefined, "10 秒までは待つ");
  await elapse(bot, 1);
  await bot.waitFor(() => bot.code !== undefined, "止まる");
  assert.equal(bot.code, 0);
  assert.equal(w.issues.length, 0);
  assert.match(bot.output(), /受付の途中の依頼（1 件）を 10 秒待っても終わらないので、待たずに止まる/);
});

test("F7-24: チャンネル A・B の依頼が課題を作っている途中に Ctrl-C で止め、6 秒後と 12 秒後に課題が立つと、10 秒で止まり、依頼 1 にだけ「打ち切った」を 1 回ずつ書き、依頼 2 を待たない", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = bot.clock.sleep(6_000);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "依頼 1 の課題を作りはじめる");
  w.ghCreateGate = bot.clock.sleep(12_000);
  w.mention({ channel: B, ts: ts(2) });
  await bot.waitFor(() => creates(w, bot) === 2, "依頼 2 の課題を作りはじめる");
  bot.terminalSignal("SIGINT");
  await elapse(bot, 6_000);
  assert.equal(w.issues.length, 1, "依頼 1 の課題が 6 秒で立った");
  assert.equal(bot.code, undefined);
  await elapse(bot, 3_999);
  assert.equal(bot.code, undefined, "10 秒までは依頼 2 を待つ");
  await elapse(bot, 1);
  await bot.waitFor(() => bot.code !== undefined, "止まる");
  assert.equal(bot.code, 0, "止まりはじめてから 10 秒で止まる（依頼ごとに 10 秒を数えない）");
  assert.equal(w.issues.length, 1, "依頼 2 を待たない");
  assert.equal(abortedPosts(w, A, 1).length, 1, "依頼 1 のスレッドに 1 回");
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "依頼 1 の課題に 1 回");
  assert.equal(abortedPosts(w, B, 2).length, 0);
  assert.equal(w.claudeRuns.length, 0);
});

// ちょうど 10 秒: 課題の作成と待つ上限が同じ時刻に起きる。どちらが先に起きても同じ結果になる（門を止める前に作れば課題の作成が先、後に作れば上限が先）。
for (const order of ["課題の作成が先", "待つ上限が先"] as const) {
  test(`F7-25: 課題を作っている途中に Ctrl-C で止め、ちょうど 10 秒に課題が立つと、10 秒で止まり、依頼 1 を待たない（同じ時刻で${order}）`, async (t) => {
    const { w, bot } = await startRunning(t);
    let open!: () => void;
    w.ghCreateGate = order === "課題の作成が先" ? bot.clock.sleep(10_000) : new Promise<void>((resolve) => (open = resolve));
    w.mention({ channel: A, ts: ts(1) });
    await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
    bot.terminalSignal("SIGINT");
    if (order === "待つ上限が先") void bot.clock.sleep(10_000).then(() => open());
    await elapse(bot, 9_999);
    assert.equal(bot.code, undefined, "10 秒までは待つ");
    assert.equal(w.issues.length, 0);
    await elapse(bot, 1);
    await bot.waitFor(() => bot.code !== undefined, "止まる");
    assert.equal(bot.code, 0, "10 秒で止まる");
    await bot.waitFor(() => w.issues.length === 1, "課題はちょうど 10 秒に立った");
    assert.equal(abortedPosts(w, A, 1).length, 0, "依頼 1 を待たない: 止まる前にスレッドに書かない");
    assert.equal(abortedComments(w, "octo/one", 1).length, 0, "依頼 1 を待たない: 止まる前に課題に書かない");
    assert.equal(w.claudeRuns.length, 0, "対応を頼まない");
    // 待たない依頼は、止まった後に課題が立った依頼（F7-24 の依頼 2）と同じく、次の起動でも書かない（どちらの順でも同じ）。
    const again = w.bot();
    void again.start();
    await again.untilReady();
    assert.equal(await again.stop(), 0);
    assert.equal(abortedPosts(w, A, 1).length, 0, "次の起動でもスレッドに書かない");
    assert.equal(abortedComments(w, "octo/one", 1).length, 0, "次の起動でも課題に書かない");
  });
}

test("F7-21: （境界）課題を作っている途中に Ctrl-C で止め、9.999 秒後に課題が立つと、待ってから止まり、スレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = bot.clock.sleep(9_999);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
  bot.terminalSignal("SIGINT");
  await elapse(bot, 9_999);
  await bot.waitFor(() => bot.code !== undefined, "止まる");
  assert.equal(bot.code, 0);
  assert.equal(w.issues.length, 1);
  assert.equal(abortedPosts(w, A, 1).length, 1, "止まる前にスレッドに書く");
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "止まる前に課題に書く");
});

test("F7-21: （PC のスリープ）課題を作っている途中に Ctrl-C で止め、待つ間に PC が 60 秒スリープしても、止まりはじめてから 3 秒（スリープを数えない）で課題が立てば、待ってから止まり、スレッドと課題に「打ち切った」が 1 回ずつ", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = bot.clock.sleep(3_000);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
  bot.terminalSignal("SIGINT");
  await bot.clock.sleepPC(60_000);
  await elapse(bot, 2_999);
  assert.equal(bot.code, undefined, "課題が立つまで待つ");
  await elapse(bot, 1);
  await bot.waitFor(() => bot.code !== undefined, "止まる");
  assert.equal(bot.code, 0);
  assert.equal(abortedPosts(w, A, 1).length, 1, "止まる前にスレッドに書く");
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "止まる前に課題に書く");
});

test("F7-26: 課題を作っている途中に Ctrl-C で止め、GitHub が応えず、2 秒後にもう一度 Ctrl-C を押すと、10 秒を待たずに止まる", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = new Promise<void>(() => undefined);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
  bot.terminalSignal("SIGINT");
  await elapse(bot, 2_000);
  assert.equal(bot.code, undefined, "1 度目の Ctrl-C では課題を待っている");
  assert.deepEqual(bot.exits, []);
  bot.terminalSignal("SIGINT");
  assert.deepEqual(bot.exits, [EXIT_FAILURE], "2 度目の Ctrl-C で待たずに終わる");
  // 10 秒を待たないことを確かめているのは上の exits の行（時計は 2 秒しか進めていない）。
  assert.match(bot.output(), /2 回目の SIGINT を受けたので、待たずに終わる/);
});

// ---- F4（#34）への結線: 受付に課題を立てたスレッドの記録を渡し、続きの依頼を F2・F3 の写し（src/followup.ts）で渡す ----

test("F4-4: （spin-slackbot start から）bot を止めて起動し直した後、課題 #1 のスレッドで続きを頼むと、課題 #1 に続きの依頼のコメントが付き、対応を頼む", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  assert.equal(await bot.stop(), 0);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" });
  await again.waitFor(() => w.postsTo(A, ts(1), "課題 #1 に続きの依頼を書きました").length === 1, "続きの依頼を書いた");
  const followUps = w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body.includes("テストも足して"));
  assert.equal(followUps.length, 1, "課題 #1 に続きの依頼のコメントが 1 件");
  assert.equal(w.issues.length, 1, "新しい課題は立てない");
  const prompt = (c: World["procCalls"][number]) => c.options?.input ?? c.args.join(" ");
  await again.waitFor(() => w.procCalls.some((c) => c.bot === again && c.command === "claude" && prompt(c).includes(ts(2))), "続きの依頼の対応を頼む");
  assert.equal(await again.stop(), 0);
});

test("F4-2: （spin-slackbot start から）課題 #1 のスレッドにメンションせずに書いた発言（message）には何もしない", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const before = { posts: w.posts.length, comments: w.comments.length, issues: w.issues.length };
  const socket = w.openSockets().at(-1)!;
  socket.push({
    type: "events_api",
    envelope_id: "env-message",
    payload: { event: { type: "message", user: USER, text: "テストも足して", channel: A, ts: ts(2), thread_ts: ts(1) } },
  });
  await bot.waitFor(() => socket.sent.includes(JSON.stringify({ envelope_id: "env-message" })), "受け取りを知らせる");
  assert.deepEqual({ posts: w.posts.length, comments: w.comments.length, issues: w.issues.length }, before, "スレッドにも課題にも書かない");
  assert.equal(await bot.stop(), 0);
});

test("F7-11: （続きの依頼の部分）残った実行を起動した bot が止められないと、課題 #1 のスレッドの続きの依頼 3 は課題にコメントされず「前の実行が止まっていない」で断られる", async (t) => {
  const { w, bot } = await unstoppableLeftover(t);
  const before = w.comments.filter((c) => c.number === "1" && c.body.includes("続きを")).length;
  w.mention({ channel: A, ts: ts(3), thread_ts: ts(1), text: "<@UBOT> 続きをお願い" });
  await bot.waitFor(() => w.posts.some((p) => p.text === NOT_STOPPED_REPLY), "断る");
  assert.equal(w.comments.filter((c) => c.number === "1" && c.body.includes("続きを")).length, before, "課題にコメントしない");
  assert.equal(w.posts.filter((p) => p.text.startsWith("課題 #1 に続きの依頼を書きました")).length, 0);
  assert.equal(await bot.stop(1_000), 0);
});

// ---- 関門の指摘で足した不変条件のテスト（計画の I4・I8・I12） ----

test("I8: 記録の実行の pid が別のプロセスに使い回されていれば、止めずに記録から外し、同じチャンネルの依頼を断らない", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  w.table.die(left.pid);
  w.table.add(left.pid, new Date(T0.getTime() + 3_600_000), false); // 別のプロセスが同じ pid で生きている（止められない）
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.deepEqual(w.table.kills.filter((k) => k.pid === left.pid), [], "使い回された pid には送らない");
  assert.ok(!again.output().includes("止められなかった"), again.output());
  await request(w, again, A, 2, 2);
  assert.equal(w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length, 0, "断らない");
  assert.equal(await again.stop(), 0);
});

test("I4: 錠の持ち主の pid が生きていて始まった時刻が分からなければ（ps が失敗した）、錠を壊さず「既に動いている」で 1", async (t) => {
  const { w, bot } = await startRunning(t);
  w.table.unknownStart.add(bot.pid);
  const second = w.bot();
  assert.equal(await second.start(), EXIT_FAILURE);
  assert.match(second.output(), /既に動いている/);
  const lock = JSON.parse(readFileSync(join(w.dir, "start.lock"), "utf8")) as { pid: number };
  assert.equal(lock.pid, bot.pid, "動いている bot の錠のまま");
  w.table.unknownStart.delete(bot.pid);
  assert.equal(await bot.stop(), 0);
});

test("I4: 持ち主の書かれていない壊す側の錠（start.lock.break）が 30 秒より前から残っていても、残った錠を壊して起動する", async (t) => {
  const w = new World(t);
  w.config(ENV_OK, CHANNELS_OK);
  const stalePid = w.allocPid(); // 死んでいる
  writeFileSync(join(w.dir, "start.lock"), `${JSON.stringify({ pid: stalePid, startedAt: T0.toISOString() })}\n`);
  const breakDir = join(w.dir, "start.lock.break");
  mkdirSync(breakDir);
  const old = new Date(T0.getTime() - 60_000);
  utimesSync(breakDir, old, old);
  const bot = w.bot();
  void bot.start();
  await bot.untilReady();
  const lock = JSON.parse(readFileSync(join(w.dir, "start.lock"), "utf8")) as { pid: number };
  assert.equal(lock.pid, bot.pid);
  assert.equal(await bot.stop(), 0);
});

test("I12: claude -p が子を残して終わったら、グループごと止め、同じチャンネルの次の依頼を断らない", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const run = w.claudeRuns[0]!;
  run.exitLeavingGroup();
  await bot.waitFor(() => w.table.kills.some((k) => k.pid === run.pid && k.group) && !w.table.groupAlive(run.pid), "残った子をグループごと止める", 1_000);
  await request(w, bot, A, 2, 2);
  assert.equal(w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length, 0);
  assert.equal(await bot.stop(), 0);
});

test("I12: claude -p が残した子を止められなければ、止まるまで同じチャンネルの依頼を「前の実行が止まっていない」で断る", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, CHANNELS_OK, (world) => {
    world.stoppable = false;
  });
  await request(w, bot, A, 1, 1);
  const run = w.claudeRuns[0]!;
  run.exitLeavingGroup();
  await bot.waitFor(() => w.table.kills.some((k) => k.pid === run.pid && k.signal === "SIGKILL"), "止めようとする", 1_000);
  await bot.waitFor(() => bot.output().includes("止められなかった"), "止められなかったと残す", 1_000);
  w.mention({ channel: A, ts: ts(2) });
  await bot.waitFor(() => w.postsTo(A, ts(2)).length === 1, "断る");
  assert.deepEqual(w.postsTo(A, ts(2)).map((p) => p.text), [NOT_STOPPED_REPLY]);
  w.table.orphanGroups.delete(run.pid); // 残った子が自分で終わった
  w.mention({ channel: A, ts: ts(3) });
  await bot.waitFor(() => w.postsTo(A, ts(3)).length >= 1, "依頼 3 に応える", 1_000);
  // 止まったと見張りが気づく前に届けば断られうる——気づいた後の依頼 4 は断らない
  await bot.waitFor(() => bot.output().includes("残った実行が止まった"), "止まったと気づく", 1_000);
  w.mention({ channel: A, ts: ts(4) });
  await bot.waitFor(() => w.postsTo(A, ts(4)).length >= 1, "依頼 4 に応える", 1_000);
  assert.equal(w.postsTo(A, ts(4), NOT_STOPPED_REPLY).length, 0);
  assert.equal(await bot.stop(), 0);
});

test("I7: 端末を閉じた（SIGHUP）ときも、止める処理を通して依頼を打ち切り、claude -p をグループごと止める", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  bot.signal("SIGHUP");
  await bot.waitFor(() => bot.code !== undefined, "終わる", 1_000);
  assert.equal(bot.code, 0);
  assert.ok(w.claudeRuns[0]!.ended, "claude -p を止めた");
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
});

test("I7: 課題を作っている途中で止めると、課題が立つのを待ってから、止まる前にスレッドと課題に「打ち切った」を 1 回ずつ書き、次の起動でもう書かない（CR2-1）", async (t) => {
  const { w, bot } = await startRunning(t);
  let created!: () => void;
  w.ghCreateGate = new Promise<void>((resolve) => (created = resolve));
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create"), "課題を作りはじめる");
  bot.signal();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(bot.code, undefined, "課題を作り終えるのを待つ");
  created();
  await bot.waitFor(() => bot.code !== undefined, "終わる");
  assert.equal(bot.code, 0);
  assert.equal(w.issues.length, 1, "課題が立った");
  assert.equal(w.claudeRuns.length, 0, "対応を頼まない");
  assert.equal(abortedPosts(w, A, 1).length, 1, "止まる前にスレッドに書く");
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "止まる前に課題に書く");
  const thread = w.postsTo(A, ts(1)).map((p) => p.text);
  assert.ok(thread.findIndex((x) => x.startsWith("課題 #1 を作りました")) < thread.findIndex((x) => x.startsWith("打ち切りました")), "課題を作った返信の後に打ち切ったを書く");
  const again = w.bot();
  void again.start();
  await again.untilReady();
  assert.equal(await again.stop(), 0);
  assert.equal(abortedPosts(w, A, 1).length, 1);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1);
});

/**
 * 止める処理が依頼の記録（requests.json）を書きはじめたところで、その書き込みを待たせる門（#170）。
 * 本物では負荷のある機械でファイルの書き込みが遅れ、その間に課題が立つ。release で書かせる。
 */
function holdStopSave(w: World): { held: () => boolean; release: () => void } {
  let held = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  w.fileWriteGate = (path) => {
    if (held || !path.endsWith("requests.json")) return undefined;
    held = true;
    return gate;
  };
  return { held: () => held, release: () => release() };
}

test("F7-21: 課題を作っている途中で止め、止める処理の記録の書き込みが課題の立つのより遅れても、「課題 #1 を作りました」を返した後に「打ち切った」を書く（#170）", async (t) => {
  const { w, bot } = await startRunning(t);
  let created!: () => void;
  w.ghCreateGate = new Promise<void>((resolve) => (created = resolve));
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => creates(w, bot) === 1, "課題を作りはじめる");
  const save = holdStopSave(w);
  bot.signal();
  await bot.waitFor(save.held, "止める処理が記録を書きはじめる");
  created();
  // 課題が立ち、スレッドの記録を書き終えた（その後で依頼の記録が `打ち切った` の依頼を足す。止める処理の書き込みはまだ終わっていない）。
  await bot.waitFor(() => w.fileWrites.some((f) => f.path.endsWith("threads.json") && f.text.includes(ts(1))), "課題が立ってスレッドの記録を書く");
  save.release();
  await bot.waitFor(() => bot.code !== undefined, "終わる");
  assert.equal(bot.code, 0);
  assert.equal(w.issues.length, 1, "課題が立った");
  assert.equal(w.claudeRuns.length, 0, "対応を頼まない");
  const url = "https://github.com/octo/one/issues/1";
  assert.deepEqual(
    w.postsTo(A, ts(1)).map((p) => p.text),
    [`課題 #1 を作りました <${url}>`, abortedReply(1, url)],
    "「課題 #1 を作りました」の後に「打ち切った」を 1 回だけ書く",
  );
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "課題に 1 回だけ書く");
});

test("F7-22: 続きの依頼を課題に書いている途中で止め、止める処理の記録の書き込みがコメントの付くのより遅れても、「続きの依頼を書きました」を返した後に「打ち切った」を書く（#170）", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  assert.equal(await bot.stop(), 0);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  const before = w.postsTo(A, ts(1)).length;
  let commented!: () => void;
  let gated = false;
  w.ghCommentGate = () => {
    if (gated) return undefined;
    gated = true;
    return new Promise<void>((resolve) => (commented = resolve));
  };
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" });
  await again.waitFor(() => gated, "続きの依頼を課題に書きはじめる");
  const save = holdStopSave(w);
  again.signal();
  await again.waitFor(save.held, "止める処理が記録を書きはじめる");
  commented();
  // コメントが付いた（ログの直後に依頼の記録が `打ち切った` の依頼を足す。止める処理の書き込みはまだ終わっていない）。
  await again.waitFor(() => again.output().includes("続きの依頼を課題に書いた"), "続きの依頼を課題に書く");
  save.release();
  await again.waitFor(() => again.code !== undefined, "終わる");
  assert.equal(again.code, 0);
  assert.equal(w.claudeRuns.filter((r) => r.bot === again).length, 0, "対応を頼まない");
  const url = "https://github.com/octo/one/issues/1";
  const thread = w.postsTo(A, ts(1)).slice(before).map((p) => p.text);
  assert.equal(thread.length, 2, thread.join("\n"));
  assert.match(thread[0]!, /^課題 #1 に続きの依頼を書きました </, "先に「続きの依頼を書きました」");
  assert.equal(thread[1], abortedReply(1, url), "その後に「打ち切った」を 1 回だけ書く");
});

test("I7: 課題を作っている途中で止めて、課題を立てた後のスレッドへの書き込みが失敗したら、記録に残して次の起動で書く", async (t) => {
  const { w, bot } = await startRunning(t);
  let created!: () => void;
  w.ghCreateGate = new Promise<void>((resolve) => (created = resolve));
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create"), "課題を作りはじめる");
  w.failPost = (p) => p.text.startsWith("打ち切りました");
  bot.signal();
  await new Promise((resolve) => setTimeout(resolve, 50));
  created();
  await bot.waitFor(() => bot.code !== undefined, "終わる");
  assert.equal(abortedPosts(w, A, 1).length, 0, "スレッドには書けなかった");
  const journal = JSON.parse(readFileSync(join(w.dir, "requests.json"), "utf8")) as { ts: string; state: string; thread: string }[];
  assert.deepEqual(journal.filter((e) => e.ts === ts(1)).map((e) => [e.state, e.thread]), [["打ち切った", "まだ"]], "記録に残す");
  w.failPost = () => false;
  const again = w.bot();
  void again.start();
  await again.untilReady();
  await again.waitFor(() => abortedPosts(w, A, 1).length === 1, "次の起動で書く");
  assert.equal(await again.stop(), 0);
  assert.equal(abortedComments(w, "octo/one", 1).length, 1, "課題には 1 回だけ");
});

test("I7: 止めるときにスレッドと課題に書けなければ、止める処理の中で同じ先に 2 回書きに行かない（V2-1）", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  w.ghComment = "fail";
  w.failPost = (p) => p.text.startsWith("打ち切りました");
  const commentsBefore = w.procCalls.filter((c) => c.bot === bot && c.command === "gh" && c.args[1] === "comment").length;
  assert.equal(await bot.stop(1_000), 0);
  const tries = w.procCalls.filter((c) => c.bot === bot && c.command === "gh" && c.args[1] === "comment").length - commentsBefore;
  assert.equal(tries, 1, "課題には 1 回だけ書きに行く");
  assert.equal(w.failedPosts.filter((p) => p.channel === A && p.text.startsWith("打ち切りました")).length, 1, "スレッドには 1 回だけ書きに行く");
});

test("I7: 課題を作っている途中で止めて、課題の作成が応えなければ、上限（10 秒）まで待ってから止まる", async (t) => {
  const { w, bot } = await startRunning(t);
  w.ghCreateGate = new Promise<void>(() => undefined);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create"), "課題を作りはじめる");
  assert.equal(await bot.stop(1_000), 0);
  assert.match(bot.output(), /受付の途中の依頼（1 件）を 10 秒待っても終わらないので、待たずに止まる/);
});

// 端末からのシグナル（Ctrl-C は前面のプロセスグループの全部に、端末を閉じたときはセッションに届く）: 受付の gh は別のプロセスグループで起こすので止まらない（#89）。
for (const [name, what] of [
  ["SIGINT", "Ctrl-C"],
  ["SIGHUP", "端末を閉じた"],
] as const) {
  test(`I7: 課題を作っている途中に端末から ${name}（${what}）が来ても、受付の gh は止まらずに課題が立ち、止まる前にスレッドと課題に「打ち切った」を 1 回ずつ書く（#89）`, async (t) => {
    const { w, bot } = await startRunning(t);
    let created!: () => void;
    w.ghCreateGate = new Promise<void>((resolve) => (created = resolve));
    w.mention({ channel: A, ts: ts(1) });
    await bot.waitFor(() => w.procCalls.some((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create"), "課題を作りはじめる");
    bot.terminalSignal(name);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(bot.code, undefined, "課題を作り終えるのを待つ（gh は端末のシグナルで止まらない）");
    created();
    await bot.waitFor(() => bot.code !== undefined, "終わる");
    assert.equal(bot.code, 0);
    assert.equal(w.issues.length, 1, "課題が立った");
    assert.equal(w.postsTo(A, ts(1), "依頼を課題にできませんでした").length, 0);
    assert.equal(w.claudeRuns.length, 0, "対応を頼まない");
    assert.equal(abortedPosts(w, A, 1).length, 1, "止まる前にスレッドに書く");
    assert.equal(abortedComments(w, "octo/one", 1).length, 1, "止まる前に課題に書く");
    assert.equal(
      w.procCalls.find((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create")!.options?.processGroup,
      true,
      "受付の gh は別のプロセスグループで起こす",
    );
  });
}

test("I7: 続きの依頼を課題に書いている途中に端末から SIGINT（Ctrl-C）が来ても、受付の gh は止まらずにコメントが付き、止まる前にスレッドと課題に「打ち切った」を書く（#89）", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  assert.equal(await bot.stop(), 0);
  const again = w.bot();
  void again.start();
  await again.untilReady();
  const before = { posts: abortedPosts(w, A, 1).length, comments: abortedComments(w, "octo/one", 1).length };
  let written!: () => void;
  const gate = new Promise<void>((resolve) => (written = resolve));
  let gated = false;
  w.ghCommentGate = () => {
    if (gated) return undefined;
    gated = true;
    return gate;
  };
  w.mention({ channel: A, ts: ts(2), thread_ts: ts(1), text: "<@UBOT> テストも足して" });
  await again.waitFor(() => gated, "続きの依頼を課題に書きはじめる");
  again.terminalSignal("SIGINT");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(again.code, undefined, "課題に書き終えるのを待つ（gh は端末のシグナルで止まらない）");
  written();
  await again.waitFor(() => again.code !== undefined, "終わる");
  assert.equal(again.code, 0);
  const followUps = w.comments.filter((c) => c.repo === "octo/one" && c.number === "1" && c.body.includes("テストも足して"));
  assert.equal(followUps.length, 1, "続きの依頼のコメントが付いた");
  assert.equal(w.claudeRuns.filter((r) => r.bot === again).length, 0, "対応を頼まない");
  assert.equal(abortedPosts(w, A, 1).length, before.posts + 1, "止まる前にスレッドに書く");
  assert.equal(abortedComments(w, "octo/one", 1).length, before.comments + 1, "止まる前に課題に書く");
});

test("I7: 止める処理が書きに行っている最中に課題が立った依頼にも、書けなくてもスレッドと課題に 1 回ずつしか書きに行かない（#90・V3-1）", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  // 依頼 2（チャンネル B）の課題の作成を待たせておく。
  let created!: () => void;
  w.ghCreateGate = new Promise<void>((resolve) => (created = resolve));
  const creates = () => w.procCalls.filter((c) => c.bot === bot && c.command === "gh" && c.args[1] === "create").length;
  w.mention({ channel: B, ts: ts(2) });
  await bot.waitFor(() => creates() === 2, "依頼 2 の課題を作りはじめる");
  // 止める処理が依頼 1 の課題に書きに行ったところで、依頼 2 の課題を立て、依頼の記録に止まった後の打ち切りが足されるまで待たせる。
  let raced = false;
  w.ghCommentGate = (repo, number) => {
    if (raced || repo !== "octo/one" || number !== "1") return undefined;
    raced = true;
    created();
    return bot.waitFor(() => w.postsTo(B, ts(2), "課題 #2 を作りました").length === 1, "依頼 2 の課題が立つ");
  };
  // 止める処理の書き込みを全部失敗させる。
  w.ghComment = "fail";
  w.failPost = (p) => p.text.startsWith("打ち切りました");
  // 依頼 2 の課題が立つまでは時計を進めない（#206）。進めながら待つと、実時間で課題が立つより先に時計が止める処理の待つ期限（10 秒）を過ぎ、
  // 依頼 2 が「待つ期限より後に課題が立った依頼」（F7-25）になって書きに行かない——この場面（期限の前に課題が立つ）を確かめられない。
  bot.signal();
  await bot.waitFor(() => raced && w.postsTo(B, ts(2), "課題 #2 を作りました").length === 1, "止める処理が書きに行っている最中に依頼 2 の課題が立つ");
  await bot.waitFor(() => bot.code !== undefined, "終わる", 1_000);
  assert.equal(bot.code, 0);
  assert.ok(raced, "止める処理が書きに行っている最中に課題を立てた");
  assert.equal(w.issues.length, 2, "依頼 2 の課題が立った");
  const threadTries = w.failedPosts.filter((p) => p.channel === B && p.threadTs === ts(2) && p.text.startsWith("打ち切りました")).length;
  const issueTries = w.procCalls.filter((c) => c.bot === bot && c.command === "gh" && c.args[1] === "comment" && c.args[2] === "2" && c.args.includes("octo/two")).length;
  assert.equal(threadTries, 1, "依頼 2 のスレッドには 1 回だけ書きに行く");
  assert.equal(issueTries, 1, "依頼 2 の課題には 1 回だけ書きに行く");
  const journal = JSON.parse(readFileSync(join(w.dir, "requests.json"), "utf8")) as { ts: string; state: string; thread: string; issueComment: string }[];
  assert.deepEqual(
    journal.filter((e) => e.ts === ts(2)).map((e) => [e.state, e.thread, e.issueComment]),
    [["打ち切った", "まだ", "まだ"]],
    "書けなかった先は次の起動で書く",
  );
});

test("I8: 記録の実行の pid が生きていて始まった時刻が分からなければ、止めずに、止まるまで同じチャンネルの依頼を断り、起動の知らせに名指す", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  w.table.unknownStart.add(left.pid);
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.deepEqual(w.table.kills.filter((k) => k.pid === left.pid), [], "決められない pid には送らない");
  assert.match(again.output(), /\/work\/one/, "起動の知らせに作業フォルダを名指す");
  w.mention({ channel: A, ts: ts(2) });
  await again.waitFor(() => w.postsTo(A, ts(2)).length === 1, "断る");
  assert.deepEqual(w.postsTo(A, ts(2)).map((p) => p.text), [NOT_STOPPED_REPLY]);
  // 止めるときも、決められない pid には送らず、記録に残す（次の起動でもう一度確かめる）。
  assert.equal(await again.stop(1_000), 0);
  assert.deepEqual(w.table.kills.filter((k) => k.pid === left.pid), [], "止めるときも送らない");
  assert.match(readFileSync(join(w.dir, "runs.json"), "utf8"), new RegExp(String(left.pid)), "記録に残す");
});

test("I8: 先頭の claude -p は終わったが子のグループが残った記録は、次の起動でグループごと止め、同じチャンネルの依頼を断らない", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  // 前の bot が落ちた後、claude -p（先頭）だけが終わり、子がグループに残った。
  w.table.orphanGroups.set(left.pid, { stoppable: true });
  w.table.die(left.pid);
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.ok(w.table.kills.some((k) => k.pid === left.pid && k.group), "残ったグループに送る");
  assert.equal(w.table.groupAlive(left.pid), false, "残ったグループが止まった");
  await request(w, again, A, 2, 2);
  assert.equal(w.postsTo(A, ts(2), NOT_STOPPED_REPLY).length, 0, "断らない");
  assert.equal(await again.stop(), 0);
});

test("I12: 止めるとき、この bot の呼び出し中の claude -p は、始まった時刻が分からなくても（ps が失敗した）グループごと止める", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const run = w.claudeRuns[0]!;
  w.table.unknownStart.add(run.pid);
  assert.equal(await bot.stop(1_000), 0);
  assert.ok(w.table.kills.some((k) => k.pid === run.pid && k.group), "自分の claude -p に送る");
  assert.ok(run.ended, "止めた");
  assert.doesNotMatch(readFileSync(join(w.dir, "runs.json"), "utf8"), new RegExp(String(run.pid)), "記録から外す");
});

test("I8: 起動で止められなかった、先頭の終わった子のグループは、止めるときに止められるようになっていれば止め、記録から外す", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  // 前の bot が落ちた後、claude -p（先頭）だけが終わり、止められない子がグループに残った。
  w.table.orphanGroups.set(left.pid, { stoppable: false });
  w.table.die(left.pid);
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.match(again.output(), /\/work\/one/, "起動では止められない");
  assert.equal(w.table.groupAlive(left.pid), true);
  // 止めるときには止められる（子が止まる指定を受けるようになった）。
  w.table.orphanGroups.set(left.pid, { stoppable: true });
  const before = w.table.kills.filter((k) => k.pid === left.pid).length;
  assert.equal(await again.stop(1_000), 0);
  assert.ok(w.table.kills.filter((k) => k.pid === left.pid && k.group).length > before, "止めるときにグループに送る");
  assert.equal(w.table.groupAlive(left.pid), false, "グループが止まった");
  assert.doesNotMatch(readFileSync(join(w.dir, "runs.json"), "utf8"), new RegExp(String(left.pid)), "記録から外す");
});

test("I8: プロセス表の kill が投げても（権限が無い、など）、起動は止まらず、止められなかった実行として扱う", async (t) => {
  const { w, bot } = await startRunning(t);
  await request(w, bot, A, 1, 1);
  const left = w.claudeRuns[0]!;
  bot.crash();
  const original = w.table.kill.bind(w.table);
  w.table.kill = (pid, signal, group) => {
    if (pid === left.pid) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    original(pid, signal, group);
  };
  const again = w.bot();
  void again.start();
  await again.untilReady(1_000);
  assert.match(again.output(), /\/work\/one/, "止められなかった実行の作業フォルダを名指す");
  w.mention({ channel: A, ts: ts(2) });
  await again.waitFor(() => w.postsTo(A, ts(2)).length === 1, "断る");
  assert.deepEqual(w.postsTo(A, ts(2)).map((p) => p.text), [NOT_STOPPED_REPLY]);
  w.table.kill = original;
  assert.equal(await again.stop(1_000), 0);
});

// ---- API 接続モードと許可リストの "*"（#269）----

const API_KEY = "test-api-key-value";
const EVERYONE_CHANNELS = `auth: api_key\n${channelsYml([CH_A], '["*"]')}    claude_args: [--permission-mode, dontAsk, --max-budget-usd, "5"]\n`;

test("C2-34: API 接続モードなら、claude -p にだけ API キーと子の環境の掃除を渡し、優先される認証を外し、gh には渡さず、出力に値を出さない", async (t) => {
  const { w, bot } = await startRunning(t, `${ENV_OK}ANTHROPIC_API_KEY=${API_KEY}\n`, EVERYONE_CHANNELS);
  await request(w, bot, A, 1, 1);
  const claude = w.claudeRuns[0]!.options!;
  assert.deepEqual(claude.setEnv, { ANTHROPIC_API_KEY: API_KEY, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" });
  for (const name of ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) {
    assert.ok(claude.unsetEnv!.includes(name), name);
  }
  const gh = w.procCalls.filter((c) => c.command === "gh");
  assert.ok(gh.length > 0);
  for (const c of gh) {
    assert.equal(c.options?.setEnv, undefined);
    assert.ok(c.options?.unsetEnv?.includes("ANTHROPIC_API_KEY"));
  }
  assert.ok(!bot.output().includes(API_KEY));
  assert.equal(await bot.stop(), 0);
});

test("C2-35: auth の無い設定では、.env に API キーがあっても claude -p に渡さず、外す変数も今までと同じ", async (t) => {
  const { w, bot } = await startRunning(t, `${ENV_OK}ANTHROPIC_API_KEY=${API_KEY}\n`);
  await request(w, bot, A, 1, 1);
  const claude = w.claudeRuns[0]!.options!;
  assert.equal(claude.setEnv, undefined);
  assert.deepEqual(claude.unsetEnv, ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"]);
  assert.ok(w.procCalls.filter((c) => c.command === "gh").every((c) => c.options?.unsetEnv === undefined));
  assert.equal(await bot.stop(), 0);
});

test("C2-36: 許可リストが * で条件を欠けば、全員の許可を名指して止まり、Slack につながない", async (t) => {
  const r = await startFails(t, ENV_OK, channelsYml([CH_A], '["*"]'));
  assert.equal(r.code, EXIT_FAILURE);
  assert.deepEqual(r.items, ["全員の許可"]);
  assert.equal(r.w.httpCalls.length, 0);
});

test("C2-37: 許可リストと拒否リストに同じ ID があれば、起動の出力に注意を出し、起動してその人の依頼に反応しない", async (t) => {
  const { w, bot } = await startRunning(t, ENV_OK, `denied_users: [${USER}]\n${CHANNELS_OK}`);
  assert.match(bot.err, /\[注意\] 拒否リスト/);
  w.mention({ channel: A, ts: ts(1) });
  await bot.waitFor(() => bot.err.includes("反応しない（拒否リストにある）"), "拒否のログ");
  assert.equal(w.issues.length, 0);
  assert.equal(await bot.stop(), 0);
});

test("C2-38: API 接続モードの cloud のチャンネルでは、claude --cloud に API キーと優先される認証を渡さない", async (t) => {
  const { w, bot } = await startRunning(t, `${ENV_OK}ANTHROPIC_API_KEY=${API_KEY}\n`, `auth: api_key\n${channelsYml([{ ...CH_A, mode: "cloud" }])}`);
  w.mention({ channel: A, ts: ts(1) });
  const cloud = () => w.procCalls.find((c) => c.command === "claude" && c.args[0] === "--cloud");
  await bot.waitFor(() => cloud() !== undefined, "claude --cloud");
  assert.equal(cloud()!.options?.setEnv, undefined);
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) assert.ok(cloud()!.options?.unsetEnv?.includes(name), name);
  assert.equal(await bot.stop(), 0);
});

// F8 報告スレッドの指示を受け付ける（docs/v1/spec/request.md の F8 のテストケース）のうち、報告スレッドの判定と課題への紐づけ。
// Slack・GitHub は偽物の口で差し替える。
import assert from "node:assert/strict";
import { test } from "node:test";
import { REPLIES, Receiver, type AcceptSettings, type MentionEvent } from "../src/accept.js";
import { createClaude, createGitHub, type Deps, type ProcessRunner, type RunOptions, type RunResult } from "../src/deps.js";
import type { JournalFile } from "../src/journal.js";
import { PLAN_MARKER, ReportThreadIndex, issueLinks, reportThreadsPath } from "../src/report-threads.js";
import { mentionFromEnvelope } from "../src/slack-real.js";
import { ThreadIndex } from "../src/threads.js";
import { FakeClock, FakeSlack } from "./fakes.js";

const START = new Date(1700000000123);
/** 報告スレッド A・B の親投稿の時刻（定期処理が書いた。bot の起動より前でもよい）。 */
const THREAD_A = "1699999000.000001";
const THREAD_B = "1699999000.000002";
const N = 5;

const SETTINGS: AcceptSettings = {
  botUserId: "UBOT",
  allowedUsers: ["U1"],
  channels: [
    { id: "C0A", repo: "o/a", mode: "cloud", workdir: "/w/a" },
    { id: "C0B", repo: "o/b", mode: "local", workdir: "/w/b" },
  ],
};

interface Call {
  args: readonly string[];
  options: RunOptions | undefined;
}

/** gh の呼び出しを受ける偽物。既定: 課題を立てると #7、課題を読むと読める。 */
class Gh implements ProcessRunner {
  readonly calls: Call[] = [];
  constructor(private readonly respond?: (call: Call) => RunResult | undefined) {}
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    assert.equal(command, "gh");
    const call = { args: [...args], options };
    this.calls.push(call);
    const r = this.respond?.(call);
    if (r !== undefined) return r;
    const repo = args[args.indexOf("--repo") + 1] ?? "";
    if (args[1] === "create") return { code: 0, stdout: `https://github.com/${repo}/issues/7\n`, stderr: "" };
    if (args[1] === "view") return { code: 0, stdout: JSON.stringify({ number: Number(args[2]) }), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  }
  writes(): Call[] {
    return this.calls.filter((c) => c.args[1] === "comment" || c.args[1] === "create" || c.args[1] === "edit");
  }
}

class MemoryFile implements JournalFile {
  text: string | undefined;
  async read(): Promise<string | undefined> {
    return this.text;
  }
  async write(text: string): Promise<void> {
    this.text = text;
  }
}

interface SetupOptions {
  respond?: (call: Call) => RunResult | undefined;
  reportFile?: MemoryFile;
  threadsFile?: MemoryFile;
  slack?: FakeSlack;
}

async function setup(options: SetupOptions = {}) {
  const proc = new Gh(options.respond);
  const slack = options.slack ?? new FakeSlack();
  const clock = new FakeClock(new Date(START.getTime() + 1000));
  const deps: Deps = { clock, proc, slack, github: createGitHub(proc), claude: createClaude(proc) };
  const logs: string[] = [];
  const logger = { log: (line: string) => logs.push(line) };
  const reportFile = options.reportFile ?? new MemoryFile();
  const reportThreads = await ReportThreadIndex.open(reportFile, logger);
  const threads = await ThreadIndex.open(options.threadsFile ?? new MemoryFile(), logger);
  const started: unknown[] = [];
  const receiver = new Receiver(deps, SETTINGS, START, logger, {
    threads,
    reportThreads,
    startWork: (r) => {
      started.push(r);
    },
  });
  return { receiver, proc, slack, logs, reportThreads, reportFile, threads, started };
}

let nextTs = 0;
/** 起動の後の発言の時刻（呼ぶたびに違う）。 */
function freshTs(): string {
  nextTs += 1;
  return `1700000100.${String(nextTs).padStart(6, "0")}`;
}

function inThread(threadTs: string, text: string, over: Partial<MentionEvent> = {}): MentionEvent {
  return { channel: "C0B", user: "U1", text, ts: freshTs(), threadTs, ...over };
}

function parent(slack: FakeSlack, threadTs: string, text: string, channel = "C0B"): void {
  slack.messages.set(`${channel.toLowerCase()}:${threadTs}`, text);
}

const LINK_N = `<https://github.com/o/b/issues/${N}>`;

test("F8-1: 定期処理が課題の題とリンクだけの親投稿を書いても、誰もメンションしなければ、bot は何も書かず GitHub も読まない", async () => {
  const t = await setup();
  // 親投稿は message の知らせで、app_mention ではない——受付に渡らない。
  const envelope = {
    type: "events_api",
    envelope_id: "e1",
    payload: { event: { type: "message", channel: "C0B", user: "UJOB", text: `定期処理の結果 ${LINK_N}`, ts: THREAD_A } },
  };
  assert.equal(mentionFromEnvelope(envelope), undefined);
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
});

test("F8-10: 課題 #N に報告スレッド A が紐づいていれば、同じ課題をリンクする別のスレッド B では何もせず「別のスレッドで扱っている」と A へのリンクを返す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `課題 ${LINK_N}`);
  parent(t.slack, THREAD_B, `同じ課題 ${LINK_N}`);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "報告スレッドの指示");
  const before = t.proc.calls.length;

  assert.equal(await t.receiver.handleMention(inThread(THREAD_B, "<@UBOT> こちらでも直して")), "別のスレッドで扱っている");
  const linkA = await t.slack.permalink("C0B", THREAD_A);
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_B, text: `課題 #${N} は別のスレッドで扱っています <${linkA}>` });
  assert.equal(REPLIES.elsewhere(N, linkA), `課題 #${N} は別のスレッドで扱っています <${linkA}>`);
  assert.equal(t.proc.calls.length, before, "B では GitHub に何もしない");
  assert.equal(t.reportThreads.find("C0B", THREAD_B), undefined, "B は紐づけない");
  assert.equal(t.reportThreads.findByIssue("o/b", N)?.ts, THREAD_A);
});

test("F8-11: bot が立てた課題 #N のスレッドがあれば、課題 #N をリンクする親投稿のスレッドでは何もせず「別のスレッドで扱っている」とそのスレッドへのリンクを返す", async () => {
  const t = await setup();
  const ownTs = freshTs();
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: ownTs }), "課題を立てた");
  parent(t.slack, THREAD_A, "定期処理 <https://github.com/o/b/issues/7|o/b#7>");
  const before = t.proc.calls.length;

  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "別のスレッドで扱っている");
  const ownLink = await t.slack.permalink("C0B", ownTs);
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: `課題 #7 は別のスレッドで扱っています <${ownLink}>` });
  assert.equal(t.proc.calls.length, before);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
});

test("F8-12: 親投稿に作業のリポジトリの課題へのリンクが 2 つ（#N と #M）なら、報告スレッドとせず「課題の無いスレッド」を返す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `${LINK_N} と <https://github.com/o/b/issues/6>`);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.noIssueThread }]);
  assert.equal(t.proc.calls.length, 0);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
});

test("F8-13: 親投稿に作業のリポジトリの課題 #N へのリンクが 2 回と、ほかのリポジトリの課題へのリンクが 1 つなら、課題 #N の報告スレッドとして受け付ける", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `${LINK_N} 再掲 <https://github.com/O/B/issues/${N}|#${N}> 参考 <https://github.com/x/y/issues/9>`);
  assert.deepEqual(issueLinks(`${LINK_N} <https://github.com/x/y/issues/9>`, "o/b"), [N]);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドの指示");
  const bound = t.reportThreads.find("C0B", THREAD_A);
  assert.equal(bound?.issue.number, N);
  assert.equal(bound?.repo, "o/b");
  assert.equal(bound?.phase, "作業の前");
});

test("F8-14: 親投稿に課題へのリンクが無ければ「課題の無いスレッド」を返す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, "今日の定期処理は終わりました");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.noIssueThread }]);
  assert.equal(t.proc.calls.length, 0);
});

test("F8-15: 親投稿を人が書いても、課題 #N へのリンクが 1 つなら、許可リストの人のメンションを課題 #N の報告スレッドとして受け付ける", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `この課題を進めたい <https://github.com/o/b/issues/${N}|こちら>`);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドの指示");
  assert.deepEqual(t.slack.reads, [{ channel: "C0B", ts: THREAD_A }]);
  assert.deepEqual(t.proc.calls.map((c) => c.args.slice(0, 5)), [["issue", "view", String(N), "--repo", "o/b"]], "紐づける前に課題を読む");
  assert.deepEqual(t.reportThreads.find("C0B", THREAD_A)?.issue, { number: N, url: `https://github.com/o/b/issues/${N}` });
  await t.reportThreads.saved();
  assert.ok(t.reportFile.text?.includes(THREAD_A), "紐づけをファイルに残す");
});

test("F8-16: 報告スレッドで許可リストに無い人がメンションしたら、何もせずログに理由を残す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, LINK_N);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して", { user: "U9" })), "許可リストに無い");
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
  assert.equal(t.proc.calls.length, 0);
  assert.ok(t.logs.some((l) => l.includes("許可リストに無い") && l.includes("U9")), t.logs.join("\n"));
});

test("F8-17: 報告スレッドでメンションだけで本文が空なら、課題に書かず「依頼文が空」を返す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, LINK_N);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT>  ")), "依頼文が空");
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.empty }]);
  assert.deepEqual(t.proc.writes(), []);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "空の指示では紐づけない");
});

test("F8-18: 報告スレッドの課題 #N が GitHub で消されていれば、最初の指示で紐づけず、失敗したことと次にすることを返す", async () => {
  const gone = (call: Call): RunResult | undefined =>
    call.args[1] === "view" ? { code: 1, stdout: "", stderr: "GraphQL: Could not resolve to an issue or pull request with the number of 5." } : undefined;
  const t = await setup({ respond: gone });
  parent(t.slack, THREAD_A, LINK_N);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドを読めなかった");
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.reportFailed }]);
  assert.ok(REPLIES.reportFailed.includes("もう一度"), "次にすることを含む");
  assert.deepEqual(t.proc.writes(), [], "課題には書かない");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "紐づけない");
  assert.equal(t.receiver.requests().at(-1)?.state, "失敗した");
  // 紐づけていないので、同じスレッドの次の指示で親投稿を読み直す。
  await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> もう一度"));
  assert.equal(t.slack.reads.length, 2);
});

test("F8-22: 実行の方法が cloud のチャンネルで、親投稿に課題 #N へのリンクが 1 つでも、紐づけず、課題に書かず「報告スレッドを受けないチャンネル」を返す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `<https://github.com/o/a/issues/${N}>`, "C0A");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して", { channel: "C0A" })), "報告スレッドを受けないチャンネル");
  assert.deepEqual(t.slack.posted, [
    { channel: "C0A", threadTs: THREAD_A, text: "このチャンネルでは報告スレッドの指示を受けません。実行の方法が local のチャンネルで使えます" },
  ]);
  assert.equal(t.proc.calls.length, 0);
  assert.equal(t.reportThreads.find("C0A", THREAD_A), undefined);
});

test("報告スレッドの記録: 紐づけは bot を起動し直しても保ち、紐づいたスレッドでは親投稿を読み直さない（設定のフォルダの report-threads.json）", async () => {
  assert.equal(reportThreadsPath("/home/u/.config/slackbot"), "/home/u/.config/slackbot/report-threads.json");
  const reportFile = new MemoryFile();
  const first = await setup({ reportFile });
  parent(first.slack, THREAD_A, LINK_N);
  assert.equal(await first.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドの指示");
  await first.reportThreads.saved();

  const slack = new FakeSlack();
  const again = await setup({ reportFile, slack });
  assert.equal(again.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
  assert.equal(await again.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "報告スレッドの指示");
  assert.deepEqual(slack.reads, [], "紐づいたスレッドの親投稿は読まない");
  // 起動し直しても、同じ課題をリンクする別のスレッドは紐づかない。
  parent(slack, THREAD_B, LINK_N);
  assert.equal(await again.receiver.handleMention(inThread(THREAD_B, "<@UBOT> 計画を直して")), "別のスレッドで扱っている");
});

test("報告スレッドの親投稿を読めなければ、紐づけずに失敗したことをスレッドにだけ返す（F8 の「エラー」）", async () => {
  const slack = new FakeSlack();
  slack.failRead = () => true;
  const t = await setup({ slack });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドを読めなかった");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.reportFailed }]);
  assert.equal(t.proc.calls.length, 0);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
});

test("報告スレッドの紐づけ: 紐づけた課題のリポジトリがチャンネルの今の設定と違えば「課題の無いスレッド」を返す（F8 の「再起動」）", async () => {
  const reportFile = new MemoryFile();
  reportFile.text = JSON.stringify([
    { channel: "C0B", ts: THREAD_A, repo: "o/old", issue: { number: N, url: `https://github.com/o/old/issues/${N}` }, phase: "作業の前" },
  ]);
  const t = await setup({ reportFile });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.equal(t.proc.calls.length, 0);
});

test("計画の目印は [slackbot-plan] である（D-D-001）", () => {
  assert.equal(PLAN_MARKER, "[slackbot-plan]");
});

// F8 報告スレッドの指示を受け付ける（docs/v1/spec/request.md の F8 のテストケース）（報告スレッドの判定と課題への紐づけ・計画の修正・承認・作業の後の続きの依頼）。
// Slack・GitHub は偽物の口で差し替える。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APPROVAL_WORDS,
  REPLIES,
  Receiver,
  isApproval,
  approvalBody,
  followUpBody,
  type AcceptSettings,
  type AcceptedRequest,
  type ChannelSetting,
  type MentionEvent,
  type RequestState,
} from "../src/accept.js";
import { createClaude, createGitHub, type Deps, type ProcessRunner, type RunOptions, type RunResult } from "../src/deps.js";
import type { JournalFile } from "../src/journal.js";
import { resultItemFromRequest, workItemFromRequest } from "../src/followup.js";
import { PLAN_MARKER, ReportThreadIndex, hasPlanMarker, issueLinks, reportThreadsPath } from "../src/report-threads.js";
import { NOT_STOPPED_REPLY } from "../src/limit.js";
import { ResultReturner } from "../src/result.js";
import { SUMMARY_MARK, Worker, resultMarker, workPrompt } from "../src/work.js";
import { createSlackWebClient, mentionFromEnvelope, messageFromEnvelope } from "../src/slack-real.js";
import type { HttpClient, HttpRequest, HttpResponse } from "../src/check.js";
import { ThreadIndex } from "../src/threads.js";
import { FakeClock, FakeProcessRunner, FakeSlack } from "./fakes.js";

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

/** gh の呼び出しを受ける偽物。既定: 課題を立てると #7、課題を読むと本文とコメントが読め、コメントを付けると課題に足してその URL を返す。 */
class Gh implements ProcessRunner {
  readonly calls: Call[] = [];
  /** 課題の本文（計画の元）。 */
  body = "計画の本文";
  /** 課題のコメント。 */
  readonly comments: { url: string; body: string }[] = [];
  private nextComment = 100;
  constructor(private readonly respond?: (call: Call) => RunResult | undefined) {}
  /** 課題にコメントを足す（Claude Code や人が書いた）。URL を返す。 */
  addComment(body: string, repo = "o/b", n = N): string {
    this.nextComment += 1;
    const url = `https://github.com/${repo}/issues/${n}#issuecomment-${this.nextComment}`;
    this.comments.push({ url, body });
    return url;
  }
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    assert.equal(command, "gh");
    const call = { args: [...args], options };
    this.calls.push(call);
    const r = this.respond?.(call);
    if (r !== undefined) return r;
    const repo = args[args.indexOf("--repo") + 1] ?? "";
    if (args[1] === "create") return { code: 0, stdout: `https://github.com/${repo}/issues/7\n`, stderr: "" };
    if (args[1] === "view") return { code: 0, stdout: JSON.stringify({ number: Number(args[2]), body: this.body, comments: this.comments }), stderr: "" };
    if (args[1] === "comment") return { code: 0, stdout: `${this.addComment(call.options?.input ?? "", repo, Number(args[2]))}\n`, stderr: "" };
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
  /** 受付の設定（既定は SETTINGS。起動し直してチャンネルの設定を変えた場面に使う）。 */
  settings?: AcceptSettings;
  /** 止まっていない実行の口（F5。既定は無い）。 */
  refusal?: (channel: ChannelSetting) => string | undefined;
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
  const started: AcceptedRequest[] = [];
  const finished: { request: AcceptedRequest; state: RequestState }[] = [];
  const receiver = new Receiver(deps, options.settings ?? SETTINGS, START, logger, {
    threads,
    reportThreads,
    startWork: (r) => {
      started.push(r);
    },
    finished: (request, state) => {
      finished.push({ request, state });
    },
    ...(options.refusal === undefined ? {} : { refusal: options.refusal }),
  });
  return { receiver, proc, slack, logs, reportThreads, reportFile, threads, started, finished, deps, logger };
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
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "計画の修正を書いた");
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
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "計画の修正を書いた");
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
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "計画の修正を書いた");
  assert.deepEqual(t.slack.reads, [{ channel: "C0B", ts: THREAD_A }]);
  assert.deepEqual(t.proc.calls[0]?.args.slice(0, 7), ["issue", "view", String(N), "--repo", "o/b", "--json", "body,comments"], "紐づける前に課題（今の計画）を読む");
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

// ---- 回 29 の仕様（#233・Q-S-074〜076）: 権限の無いアプリ・数えるリンク・依頼のスレッド・設定を変えた後の紐づけ ----

/** 本物の Slack の口（src/slack-real.ts）に渡す偽の HTTP。本物の Slack には繋がない。 */
class FakeHttp implements HttpClient {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly respond: (req: HttpRequest) => HttpResponse) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.respond(req);
  }
}

/** 親投稿の読みを、本物の Slack の口（conversations.history）に偽の HTTP の応えを与えたものに差し替えた偽の Slack。 */
function slackReadingThrough(respond: (req: HttpRequest) => HttpResponse): { slack: FakeSlack; http: FakeHttp } {
  const http = new FakeHttp(respond);
  const real = createSlackWebClient(http, "xoxb-f8-test");
  const slack = new FakeSlack();
  slack.readMessage = (channel: string, ts: string) => real.readMessage(channel, ts);
  return { slack, http };
}

const json = (body: unknown): HttpResponse => ({ status: 200, body: JSON.stringify(body) });

test("F8-28: 報告スレッド A を紐づけた後、チャンネルの実行の方法を cloud に変えたら、A のメンションでは課題に書かず「報告スレッドを受けないチャンネル」を返す", async () => {
  const reportFile = new MemoryFile();
  const first = await setup({ reportFile });
  parent(first.slack, THREAD_A, LINK_N);
  assert.equal(await first.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "計画の修正を書いた");
  await first.reportThreads.saved();

  // channels.yml の C0B の実行の方法を cloud に変えて起動し直した。
  const toCloud: AcceptSettings = { ...SETTINGS, channels: SETTINGS.channels.map((c) => (c.id === "C0B" ? { ...c, mode: "cloud" as const } : c)) };
  const slack = new FakeSlack();
  const again = await setup({ reportFile, slack, settings: toCloud });
  assert.equal(again.reportThreads.find("C0B", THREAD_A)?.issue.number, N, "紐づけは残っている");
  assert.equal(await again.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "報告スレッドを受けないチャンネル");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.noReportChannel }]);
  assert.equal(REPLIES.noReportChannel, "このチャンネルでは報告スレッドの指示を受けません。実行の方法が local のチャンネルで使えます");
  assert.deepEqual(again.proc.calls, [], "課題を読みも書きもしない");
  assert.deepEqual(again.started, [], "作業を頼まない");
});

test("F8-33: 報告スレッド A を課題 #N に紐づけた後、チャンネルの作業のリポジトリを別のリポジトリに変えたら、A のメンションでは課題に書かず「課題の無いスレッド」を返す", async () => {
  const reportFile = new MemoryFile();
  const first = await setup({ reportFile });
  parent(first.slack, THREAD_A, LINK_N);
  assert.equal(await first.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "計画の修正を書いた");
  await first.reportThreads.saved();

  // channels.yml の C0B の作業のリポジトリを o/c に変えて起動し直した。
  const moved: AcceptSettings = { ...SETTINGS, channels: SETTINGS.channels.map((c) => (c.id === "C0B" ? { ...c, repo: "o/c" } : c)) };
  const slack = new FakeSlack();
  const again = await setup({ reportFile, slack, settings: moved });
  assert.equal(await again.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "課題の無いスレッド");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.noIssueThread }]);
  assert.deepEqual(again.proc.calls, [], "課題を読みも書きもしない");
  assert.deepEqual(slack.reads, [], "紐づいたスレッドの親投稿は読み直さない");
  assert.deepEqual(again.started, []);
});

test("F8-37: Slack のアプリに channels:history が無く親投稿を読めない（missing_scope）なら、課題に書かず紐づけず「課題の無いスレッド」を返し、権限が無いことをログに 1 行残す（失敗にしない）", async () => {
  // 本物の Slack の口が conversations.history の ok:false, error:missing_scope を受けた形（契約の正の Slack の資料の応え）。
  const { slack, http } = slackReadingThrough(() => json({ ok: false, error: "missing_scope", needed: "channels:history", provided: "app_mentions:read,chat:write" }));
  const t = await setup({ slack });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.ok(http.calls[0]?.url.endsWith("conversations.history"), "親投稿を読みに行った");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.noIssueThread }]);
  assert.deepEqual(t.proc.calls, [], "課題を読みも書きもしない");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "紐づけない");
  assert.ok(!t.receiver.requests().some((r) => r.state === "失敗した"), "依頼は失敗したにならない");
  const scopeLines = t.logs.filter((l) => l.includes("権限が無い"));
  assert.equal(scopeLines.length, 1, t.logs.join("\n"));
  assert.ok(scopeLines[0]!.includes("channels:history") && scopeLines[0]!.includes("groups:history"), scopeLines[0]);
  // 仮の依頼を外したので、同じチャンネルの次の依頼は断られない。
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: freshTs() }), "課題を立てた");
});

test("F8-18: 親投稿を読んで Slack が missing_scope でない理由で断ったら（channel_not_found）、今までどおり紐づけずに失敗したことを返す", async () => {
  const { slack } = slackReadingThrough(() => json({ ok: false, error: "channel_not_found" }));
  const t = await setup({ slack });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドを読めなかった");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.reportFailed }]);
  assert.equal(t.receiver.requests().at(-1)?.state, "失敗した");
  assert.deepEqual(t.proc.calls, []);
});

test("F8-38: 親投稿の本文に <https://github.com/OWNER/Repo/issues/5#issuecomment-1|進捗> が 1 つ・作業のリポジトリが owner/repo なら、課題 #5 の報告スレッドとして受け付ける", async () => {
  const settings: AcceptSettings = { ...SETTINGS, channels: [{ id: "C0C", repo: "owner/repo", mode: "local", workdir: "/w/c" }] };
  const slack = new FakeSlack();
  parent(slack, THREAD_A, "定期処理 <https://github.com/OWNER/Repo/issues/5#issuecomment-1|進捗>", "C0C");
  const t = await setup({ slack, settings });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して", { channel: "C0C" })), "計画の修正を書いた");
  assert.deepEqual(t.reportThreads.find("C0C", THREAD_A)?.issue, { number: 5, url: "https://github.com/owner/repo/issues/5" });
  const comment = t.proc.writes().find((c) => c.args[1] === "comment");
  assert.deepEqual(comment?.args.slice(0, 5), ["issue", "comment", "5", "--repo", "owner/repo"]);
});

test("F8-38: 課題の URL は、owner と name の大文字小文字・後ろの #…・?…・<URL> と <URL|表示> の包み方を変えても同じ課題と数え、表示の文字の中の URL は数えない（A4。全部の組み合わせを並べた例のテスト）", () => {
  const owners = ["owner/repo", "OWNER/REPO", "Owner/Repo", "oWnEr/rEpO"];
  const tails = ["", "#issuecomment-1", "?q=1", "?q=1#x", "#", "?"];
  const wraps: ((url: string) => string)[] = [
    (u) => u,
    (u) => `<${u}>`,
    (u) => `<${u}|進捗>`,
    (u) => `<${u}|https://github.com/owner/repo/issues/9>`,
    (u) => `<${u}|&lt;https://github.com/owner/repo/issues/9&gt;>`,
  ];
  let cases = 0;
  for (const owner of owners) {
    for (const tail of tails) {
      for (const wrap of wraps) {
        const link = wrap(`https://github.com/${owner}/issues/5${tail}`);
        assert.deepEqual(issueLinks(`定期処理 ${link} おわり`, "owner/repo"), [5], link);
        assert.deepEqual(issueLinks(`${link} 再掲 ${link}`, "Owner/Repo"), [5], `同じ課題は 1 つ: ${link}`);
        assert.deepEqual(issueLinks(link, "owner/other"), [], `ほかのリポジトリは数えない: ${link}`);
        cases += 1;
      }
    }
  }
  assert.equal(cases, owners.length * tails.length * wraps.length);
  // 表示の文字だけに課題の URL があるリンクは数えない（URL の部分を読む）。
  assert.deepEqual(issueLinks("<https://example.com/a|https://github.com/owner/repo/issues/5>", "owner/repo"), []);
  assert.deepEqual(issueLinks("<https://example.com/a|https://github.com/owner/repo/issues/5> と <https://github.com/owner/repo/issues/6>", "owner/repo"), [6]);
  // 表示の文字に `|` があっても、最初の `|` までが URL の部分（2 つ目の `|` の後ろの URL は表示の文字で、数えない）。
  assert.deepEqual(issueLinks("<https://github.com/owner/repo/issues/5|a|https://github.com/owner/repo/issues/6>", "owner/repo"), [5]);
  // 番号の続き・パスの続きは別の URL（数えない）。
  assert.deepEqual(issueLinks("https://github.com/owner/repo/issues/5/x <https://github.com/owner/repo/issues/5a>", "owner/repo"), []);
});

test("F8-39: 親投稿の本文に課題へのリンクが無く、添付（展開されたプレビュー）と blocks にだけ課題 #N へのリンクがあれば、報告スレッドとせず「課題の無いスレッド」を返す", async () => {
  const url = `https://github.com/o/b/issues/${N}`;
  const { slack } = slackReadingThrough(() =>
    json({
      ok: true,
      messages: [
        {
          ts: THREAD_A,
          text: "今日の定期処理の結果です",
          attachments: [{ from_url: url, original_url: url, title: `o/b#${N}`, title_link: url, text: url }],
          blocks: [{ type: "section", text: { type: "mrkdwn", text: `<${url}|課題 #${N}>` } }],
        },
      ],
    }),
  );
  const t = await setup({ slack });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.noIssueThread }]);
  assert.deepEqual(t.proc.calls, [], "課題を読みも書きもしない");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
});

test("F8-40: 親投稿が bot へのメンションで依頼文に課題 #5 の URL が 1 つ・その依頼は同じチャンネルの依頼が対応中で断られた・bot を起動し直した後に同じスレッドでメンションしても、報告スレッドとせず課題 #5 に書かず「課題の無いスレッド」を返す（Issue #227 の probe）", async () => {
  const threadsFile = new MemoryFile();
  const reportFile = new MemoryFile();
  const first = await setup({ threadsFile, reportFile });
  // 同じチャンネルの依頼を対応中にしておく（課題 #7）。
  assert.equal(await first.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: freshTs() }), "課題を立てた");
  const requestTs = freshTs();
  const asked = `<@UBOT> この課題を進めて <https://github.com/o/b/issues/${N}>`;
  assert.equal(await first.receiver.handleMention({ channel: "C0B", user: "U1", text: asked, ts: requestTs }), "断った");
  // 同じ起動の中では、依頼の記録のあるスレッドとして受ける。
  assert.equal(await first.receiver.handleMention(inThread(requestTs, "<@UBOT> ここを計画に追加して")), "課題の無いスレッド");
  await first.reportThreads.saved();

  // bot を起動し直した（メモリの記録は消え、スレッドの記録と報告スレッドの記録のファイルは残る）。親投稿は Slack に残っている。
  const slack = new FakeSlack();
  parent(slack, requestTs, asked);
  const again = await setup({ threadsFile, reportFile, slack });
  assert.equal(await again.receiver.handleMention(inThread(requestTs, "<@UBOT> ここを計画に追加して")), "課題の無いスレッド");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: requestTs, text: REPLIES.noIssueThread }]);
  assert.deepEqual(again.proc.writes(), [], "課題 #5 にコメントを付けない");
  assert.equal(again.reportThreads.find("C0B", requestTs), undefined, "紐づけない");
  assert.equal(again.reportThreads.findByIssue("o/b", N), undefined);
  assert.deepEqual(again.started, []);
  assert.ok(!again.receiver.requests().some((r) => r.state === "失敗した"));
});

test("F8-40: 親投稿のメンションが bot でない人（<@U2>・bot の ID を接頭辞に持つ <@UBOT2>）だけなら、bot へのメンションと見ず、課題の URL が 1 つなら報告スレッドとして受け付ける", async () => {
  for (const mention of ["<@U2>", "<@UBOT2>", "<@UBOT2|bot2>"]) {
    const t = await setup();
    const threadTs = freshTs();
    parent(t.slack, threadTs, `${mention} 見て ${LINK_N}`);
    assert.equal(await t.receiver.handleMention(inThread(threadTs, "<@UBOT> 計画を直して")), "計画の修正を書いた", mention);
    assert.equal(t.reportThreads.find("C0B", threadTs)?.issue.number, N, mention);
  }
});

test("F8-40: 依頼の記録もスレッドの記録も無いスレッドで、親投稿が <@ubot|slackbot> の形（小文字・表示名つき）の bot へのメンションなら、依頼文に課題の URL が 1 つあっても報告スレッドとしない", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `<@ubot|slackbot> 見て ${LINK_N}`);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.deepEqual(t.slack.reads, [{ channel: "C0B", ts: THREAD_A }]);
  assert.deepEqual(t.proc.calls, []);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
  // 仮の依頼を外したので、同じチャンネルの次の依頼は断られない。
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: freshTs() }), "課題を立てた");
});

test("F8-20: 報告スレッドの記録: 紐づけは bot を起動し直しても保ち、紐づいたスレッドでは親投稿を読み直さない（設定のフォルダの report-threads.json）", async () => {
  assert.equal(reportThreadsPath("/home/u/.config/slackbot"), "/home/u/.config/slackbot/report-threads.json");
  const reportFile = new MemoryFile();
  const first = await setup({ reportFile });
  parent(first.slack, THREAD_A, LINK_N);
  assert.equal(await first.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "計画の修正を書いた");
  await first.reportThreads.saved();

  const slack = new FakeSlack();
  const again = await setup({ reportFile, slack });
  assert.equal(again.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
  assert.equal(await again.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.deepEqual(slack.reads, [], "紐づいたスレッドの親投稿は読まない");
  // 起動し直しても、同じ課題をリンクする別のスレッドは紐づかない。
  parent(slack, THREAD_B, LINK_N);
  assert.equal(await again.receiver.handleMention(inThread(THREAD_B, "<@UBOT> 計画を直して")), "別のスレッドで扱っている");
});

test("F8-18: 報告スレッドの親投稿を読めなければ、紐づけずに失敗したことをスレッドにだけ返す（F8 の「エラー」）", async () => {
  const slack = new FakeSlack();
  slack.failRead = () => true;
  const t = await setup({ slack });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドを読めなかった");
  assert.deepEqual(slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.reportFailed }]);
  assert.equal(t.proc.calls.length, 0);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
});

test("F8-20: 報告スレッドの紐づけ: bot を起動し直した後、紐づけた課題のリポジトリがチャンネルの今の設定と違えば「課題の無いスレッド」を返す（F8 の「再起動」）", async () => {
  const reportFile = new MemoryFile();
  reportFile.text = JSON.stringify([
    { channel: "C0B", ts: THREAD_A, repo: "o/old", issue: { number: N, url: `https://github.com/o/old/issues/${N}` }, phase: "作業の前" },
  ]);
  const t = await setup({ reportFile });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.equal(t.proc.calls.length, 0);
});

test("F8-3: 計画の目印は [slackbot-plan] である（D-D-001）", () => {
  assert.equal(PLAN_MARKER, "[slackbot-plan]");
});

// ---- 計画の修正・承認・作業の後（F8-2〜9・F8-19〜21） ----

type Setup = Awaited<ReturnType<typeof setup>>;

const ISSUE_URL = `https://github.com/o/b/issues/${N}`;

/** 課題 #N にリンクする報告スレッド A を用意する（親投稿を置くだけ。紐づけは最初の指示で起きる）。 */
async function reportThread(options: SetupOptions = {}): Promise<Setup> {
  const t = await setup(options);
  parent(t.slack, THREAD_A, `定期処理の結果 ${LINK_N}`);
  return t;
}

/** gh issue comment の呼び出し（課題に書いたコメント）。 */
function commentCalls(t: Setup) {
  return t.proc.calls.filter((c) => c.args[1] === "comment");
}

/** 受付が対応を頼んだ依頼を、本物の F3 に渡し、結果のコメントを読ませる（計画の修正の結果は受付が計画のコメントとして記録する）。 */
async function returnResult(t: Setup, request: AcceptedRequest) {
  const returner = new ResultReturner(t.deps, { limitSeconds: 60, secrets: [] }, t.logger);
  const item = resultItemFromRequest(request, (r, st) => t.receiver.finish(r, st), (r, c) => t.receiver.reportResult(r, c));
  return returner.poll(item);
}

/** Claude Code が書く結果のコメント（要約の目印と 3 項目・最後の 1 行にその依頼の印。Q-R-047・Q-R-048）。plan なら計画の目印の行を足す。 */
function resultBody(request: AcceptedRequest, plan: boolean, title: string): string {
  return [plan ? `  ${PLAN_MARKER}  ` : "", `${title}の本文`, SUMMARY_MARK, `- ${title} 1`, `- ${title} 2`, `- ${title} 3`, resultMarker(request.channel.id, request.ts)].join("\n");
}

/** 計画の修正を受け付けさせ、Claude Code が計画のコメント C を書いて F3 が返すまで進める。C の URL を返す。 */
async function revisePlan(t: Setup): Promise<string> {
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "計画の修正を書いた");
  const request = t.started.at(-1) as AcceptedRequest;
  const c = t.proc.addComment(resultBody(request, true, "計画 C"));
  assert.equal(await returnResult(t, request), "返した");
  return c;
}

test("F8-2: 報告スレッドで作業の前に「ここを計画に追加して」とメンションすると、課題に計画の修正の依頼のコメントが付き、「計画の修正を受け付けた」が返り、計画の修正だけを頼む", async () => {
  const t = await reportThread();
  const event = inThread(THREAD_A, "<@UBOT> ここを計画に追加して");
  assert.equal(await t.receiver.handleMention(event), "計画の修正を書いた");
  const comments = commentCalls(t);
  assert.equal(comments.length, 1);
  assert.deepEqual(comments[0]?.args.slice(0, 4), ["issue", "comment", String(N), "--repo"]);
  const link = await t.slack.permalink("C0B", event.ts);
  assert.equal(comments[0]?.options?.input, followUpBody(" ここを計画に追加して", link), "指示文と発言へのリンク（F4 と同じ形）");
  const commentUrl = t.proc.comments[0]?.url as string;
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.planWritten(N, commentUrl) }]);
  assert.equal(REPLIES.planWritten(N, commentUrl), `課題 #${N} に計画の修正の依頼を書きました <${commentUrl}>`);
  assert.equal(t.started.length, 1);
  const request = t.started[0] as AcceptedRequest;
  assert.equal(request.state, "対応中");
  assert.deepEqual(request.report, { kind: "計画の修正", planUrl: ISSUE_URL });
  const prompt = workPrompt(workItemFromRequest(request, () => {}));
  assert.ok(prompt.includes(commentUrl), "計画の修正の依頼のコメントを指す");
  assert.ok(prompt.includes(`今の計画 ${ISSUE_URL}`), "今の計画を読ませる");
  assert.ok(prompt.includes(`前後の空白を除くと ${PLAN_MARKER} だけの行`), "計画の目印を付けさせる");
  assert.ok(prompt.includes("直した計画の全文を、課題に 1 件のコメントとして書くことだけ"), "計画の全文を 1 件書くことだけを頼む");
  assert.ok(prompt.includes("ファイル・文書は編集しないでください"), "文書の編集を頼まない");
  assert.ok(prompt.includes("質問を課題に 1 件のコメントとして書いてください"), "曖昧なら質問を頼む");
  assert.ok(prompt.includes(resultMarker("C0B", event.ts)), "結果のコメントの印");
  assert.ok(!prompt.includes("ここを計画に追加して"), "依頼文を含めない");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前", "計画の修正では作業の後に進まない");
});

test("F8-3: 計画の修正の後に Claude Code が計画の目印つきの結果のコメントを書くと、結果のリンクと要約（新しい形）が返り、そのコメントが今の計画になる", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  const result = t.slack.posted.at(-1);
  assert.equal(result?.text, `**作業結果** · [GitHub の結果コメント](${c})\n\n- 計画 C 1\n- 計画 C 2\n- 計画 C 3`, "結果のリンクと 3 項目の要約");
  assert.equal(result?.format, "markdown");
  assert.equal(result?.threadTs, THREAD_A);
  assert.deepEqual(t.reportThreads.find("C0B", THREAD_A)?.plans, [c]);
  assert.equal(t.started[0]?.state, "結果を返した");
  // 今の計画は C: 承認すると C を承認した計画にする。
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.planUrl, c);
});

test("F8-4: 作業の前・今の計画が計画のコメント C のとき「この計画で進めて」とメンションをすると、課題に承認と C へのリンクが書かれ、「承認を受け付けた」が返り、チャンネルの作業フォルダで C に沿って対応を頼む", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  const event = inThread(THREAD_A, "<@UBOT> この計画で進めて");
  const before = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(event), "承認を書いた");
  const comments = commentCalls(t).slice(before);
  assert.equal(comments.length, 1);
  const link = await t.slack.permalink("C0B", event.ts);
  assert.equal(comments[0]?.options?.input, approvalBody(" この計画で進めて", c, link), "承認と承認した計画へのリンク");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.approved(N, c) });
  assert.equal(REPLIES.approved(N, c), `課題 #${N} の計画で作業を始めます <${c}>`);
  const request = t.started.at(-1) as AcceptedRequest;
  assert.equal(request.state, "対応中");
  assert.deepEqual(request.report, { kind: "承認", planUrl: c });
  const bound = t.reportThreads.find("C0B", THREAD_A);
  assert.equal(bound?.phase, "作業の後");
  assert.equal(bound?.approved?.url, c);
  // チャンネルの作業フォルダで、C に沿って対応を頼む（F2 の本物の Worker に渡す）。
  const claude = new FakeProcessRunner();
  const worker = new Worker({ ...t.deps, proc: claude, claude: createClaude(claude), github: createGitHub(claude) }, t.logger);
  await worker.start(workItemFromRequest(request, (r, st) => t.receiver.finish(r, st)));
  const run = claude.calls.find((x) => x.command === "claude");
  assert.equal(run?.options?.cwd, "/w/b");
  assert.ok(run?.options?.input?.includes(`承認した計画 ${c} に沿って対応して`), "承認した計画へのリンクを含め、その計画に沿って対応するよう頼む");
  assert.ok(!run?.options?.input?.includes("この計画で進めて"), "依頼文を含めない");
});

test("F8-5: 作業の前・計画のコメントが無いとき「この計画で進めて」とメンションをすると、課題の本文の計画を承認した計画として対応を頼む", async () => {
  const t = await reportThread();
  t.proc.body = "本文の計画";
  t.proc.addComment(`人のコメント\n${PLAN_MARKER}`); // bot が計画のコメントと見分けていないコメントは計画にならない
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.deepEqual(t.started.at(-1)?.report, { kind: "承認", planUrl: ISSUE_URL });
  assert.deepEqual(t.reportThreads.find("C0B", THREAD_A)?.approved, { url: ISSUE_URL, body: "本文の計画", issueBody: "本文の計画" });
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.approved(N, ISSUE_URL) });
});

test("F8-6: F8-4 の承認（今の計画は計画のコメント C）を受け付けた後、起動の直前に課題の本文が書き換えられていたら、起動せず「計画が変わった <今の計画へのリンク>」を返し、指示は断ったで終わる", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  const startedBefore = t.started.length;
  // 「承認を受け付けた」を返す間（起動の前）に、課題の本文が書き換えられる（承認した計画 C は変わらない）。
  t.slack.failPost = (m) => {
    if (m.text.startsWith(`課題 #${N} の計画で作業を始めます`)) t.proc.body = "書き換えた本文";
    return false;
  };
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "計画が変わった");
  assert.equal(t.started.length, startedBefore, "Claude Code を起動しない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.planChanged(c) }, "今の計画（C）へのリンク");
  assert.equal(
    REPLIES.planChanged(c),
    `承認の後に計画が変わりました。計画を確かめて、もう一度承認の言葉（「OK」など）だけを返信してください <${c}>`,
  );
  const request = t.receiver.requests().at(-1);
  assert.equal(request?.state, "断った", "`課題に書いた` から `断った` で終わる");
  assert.equal(commentCalls(t).at(-1)?.options?.input?.includes(c), true, "承認のコメントは書いた後");
  assert.deepEqual(t.finished.map((f) => f.state), ["断った"], "依頼の記録から外す");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前", "起動していないので作業の前のまま");
  assert.equal(t.receiver.busy("C0B"), false);
  // 作業の前のままなので、もう一度の「この計画で進めて」は承認として受け付ける（書き換えた本文を承認した計画の記録に含める）。
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.deepEqual(t.reportThreads.find("C0B", THREAD_A)?.approved, { url: c, body: t.proc.comments.find((x) => x.url === c)?.body, issueBody: "書き換えた本文" });
});

test("F8-6: 計画のコメントが無いとき（今の計画は課題の本文）承認を受け付けた後、起動の直前に課題の本文が書き換えられていたら、起動せず「計画が変わった」を返し、指示は断ったで終わる", async () => {
  const t = await reportThread();
  t.slack.failPost = (m) => {
    if (m.text.startsWith(`課題 #${N} の計画で作業を始めます`)) t.proc.body = "書き換えた本文";
    return false;
  };
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "計画が変わった");
  assert.deepEqual(t.started, [], "Claude Code を起動しない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.planChanged(ISSUE_URL) });
  assert.equal(t.receiver.requests().at(-1)?.state, "断った");
  assert.deepEqual(t.finished.map((f) => f.state), ["断った"]);
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-7: 承認の作業が結果を返した後に「ここも直して」とメンションすると、F4 の続きの依頼として課題にコメントが付き、承認を待たずに対応を頼む", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  t.proc.addComment(resultBody(approval, false, "作業"));
  assert.equal(await returnResult(t, approval), "返した");
  const event = inThread(THREAD_A, "<@UBOT> ここも直して");
  assert.equal(await t.receiver.handleMention(event), "続きの依頼を書いた");
  const comment = commentCalls(t).at(-1);
  assert.equal(comment?.options?.input, followUpBody(" ここも直して", await t.slack.permalink("C0B", event.ts)));
  const commentUrl = t.proc.comments.at(-1)?.url as string;
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.followUpWritten(N, commentUrl) });
  const request = t.started.at(-1) as AcceptedRequest;
  assert.equal(request.state, "対応中");
  assert.equal(request.report, undefined, "計画の修正でも承認でもない");
  assert.equal(request.followUpCommentUrl, commentUrl);
});

test("F8-8: 承認の作業が時間の上限で打ち切られた後に「この計画で進めて」とメンションをすると、作業の後なので続きの依頼として受ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  t.receiver.finish(t.started.at(-1) as AcceptedRequest, "打ち切った");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> もう一度この計画で進めて")), "続きの依頼を書いた");
  assert.equal(t.started.at(-1)?.report, undefined);
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後", "打ち切っても戻らない");
});

test("F8-9: 同じチャンネルの依頼が対応中のとき報告スレッドで計画の修正を頼むと、課題に書かず「断った」を返す", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  assert.equal(t.receiver.busy("C0B"), true);
  const before = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "断った");
  assert.equal(commentCalls(t).length, before, "課題に書かない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.refused });
  assert.equal(t.started.length, 1, "計画の修正を頼まない");
  assert.equal(t.receiver.requests().at(-1)?.state, "断った");
});

test("F8-9: 同じチャンネルの依頼が対応中のとき、紐づいていない報告スレッドの最初の指示を断ったら、スレッドを課題に紐づけない", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "断った");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "断った指示では紐づけない（紐づけは受け付けたときに記録する）");
  assert.equal(t.reportThreads.findByIssue("o/b", N), undefined);
  assert.equal(commentCalls(t).length, 0, "課題に書かない");
});

test("F8-9: 紐づいていない報告スレッドの最初の指示が先に届けば、親投稿を読む間に届いた同じチャンネルの新しい依頼を断る", async () => {
  const slack = new FakeSlack();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const read = slack.readMessage.bind(slack);
  slack.readMessage = async (channel: string, ts: string) => {
    await gate;
    return read(channel, ts);
  };
  const t = await reportThread({ slack });
  const first = t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して"));
  assert.equal(t.receiver.busy("C0B"), true, "親投稿を読む前に同じチャンネルを塞ぐ");
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "断った");
  release();
  assert.equal(await first, "計画の修正を書いた", "先に届いた報告スレッドの指示を受け付ける");
  assert.equal(t.proc.calls.filter((c) => c.args[1] === "create").length, 0, "後から届いた依頼の課題は立てない");
});

test("F8-14: 報告スレッドでないと分かった指示は、親投稿を読む間だけ塞いだ同じチャンネルを空ける", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, "今日の定期処理は終わりました");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.equal(t.receiver.busy("C0B"), false);
  assert.equal(t.receiver.requests().length, 0, "依頼として数えない");
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
});

test("F8-18: 報告スレッドの最初の指示で課題の本文とコメント（今の計画）を読めなければ、紐づけずに失敗したことを返す", async () => {
  const planGone = (call: Call): RunResult | undefined =>
    call.args[1] === "view" && call.args.includes("body,comments") ? { code: 1, stdout: "", stderr: "HTTP 502" } : undefined;
  const t = await reportThread({ respond: planGone });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "報告スレッドを読めなかった");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "紐づけない");
  assert.equal(t.receiver.requests().at(-1)?.state, "失敗した");
  assert.equal(t.receiver.busy("C0B"), false);
  assert.deepEqual(t.proc.writes(), [], "課題には書かない");
});

test("F1-28: 依頼 1 の本文に課題へのリンクがあっても、課題が立つ前の依頼 1 のスレッドのメンションは報告スレッドにせず「課題の無いスレッド」を返し、親投稿を読まない", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const t = await setup();
  const createGate = t.proc.run.bind(t.proc);
  t.proc.run = async (command: string, args: readonly string[], options?: RunOptions) => {
    if (args[1] === "create") await gate;
    return createGate(command, args, options);
  };
  const parentTs = freshTs();
  const text = `<@UBOT> ${LINK_N} を直して`;
  parent(t.slack, parentTs, text);
  const p1 = t.receiver.handleMention({ channel: "C0B", user: "U1", text, ts: parentTs });
  assert.equal(await t.receiver.handleMention(inThread(parentTs, "<@UBOT> 続き")), "課題の無いスレッド");
  assert.deepEqual(t.slack.reads, [], "依頼の記録のあるスレッドの親投稿は読まない");
  assert.equal(t.reportThreads.findByIssue("o/b", N), undefined, "bot が立てるスレッドを報告スレッドとして紐づけない");
  release();
  assert.equal(await p1, "課題を立てた");
  assert.equal(commentCalls(t).length, 0);
});

test("F8-19: 作業の前に承認の発言が 2 回届いても、課題の承認のコメントは 1 件で、作業は 1 回だけ頼む", async () => {
  const t = await reportThread();
  const event = inThread(THREAD_A, "<@UBOT> この計画で進めて");
  const [first, second] = await Promise.all([t.receiver.handleMention(event), t.receiver.handleMention({ ...event })]);
  assert.deepEqual([first, second], ["承認を書いた", "同じ発言"]);
  assert.equal(await t.receiver.handleMention({ ...event }), "同じ発言", "作業を始めた後の再送");
  assert.equal(commentCalls(t).length, 1);
  assert.equal(t.started.length, 1);
  assert.equal(t.slack.posted.filter((m) => m.text === REPLIES.approved(N, ISSUE_URL)).length, 1);
});

test("F8-20: 報告スレッドを紐づけ、作業の前・計画のコメント C がある状態で bot を再起動し「この計画で進めて」とメンションすると、紐づけと作業の前が保たれ、C に沿って対応を頼む", async () => {
  const reportFile = new MemoryFile();
  const first = await reportThread({ reportFile });
  const c = await revisePlan(first);
  const cBody = first.proc.comments.find((x) => x.url === c)?.body as string;
  await first.reportThreads.saved();

  const slack = new FakeSlack();
  const again = await setup({ reportFile, slack });
  again.proc.comments.push({ url: c, body: cBody });
  assert.equal(again.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
  assert.equal(await again.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.deepEqual(slack.reads, [], "紐づけを保ち、親投稿を読み直さない");
  assert.deepEqual(again.started.at(-1)?.report, { kind: "承認", planUrl: c });
  assert.ok(workPrompt(workItemFromRequest(again.started.at(-1) as AcceptedRequest, () => {})).includes(`承認した計画 ${c}`));
});

test("F8-21: 計画の修正の依頼で Claude Code が計画の目印の無い質問のコメントを書くと、質問のリンクと要約が返り、今の計画は変わらない", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> いい感じにして")), "計画の修正を書いた");
  const request = t.started.at(-1) as AcceptedRequest;
  const q = t.proc.addComment(resultBody(request, false, "質問"));
  assert.equal(await returnResult(t, request), "返した");
  const result = t.slack.posted.at(-1);
  assert.ok(result?.text.includes(q) && result.text.includes("質問 1"), "質問のリンクと要約");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.plans, undefined, "計画のコメントにしない");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.planUrl, ISSUE_URL, "今の計画は課題の本文のまま");
});

test("F8-8: 報告スレッドの記録: 作業の後に進んだことと承認した計画は、bot を起動し直しても保つ", async () => {
  const reportFile = new MemoryFile();
  const first = await reportThread({ reportFile });
  assert.equal(await first.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  await first.reportThreads.saved();
  const reopened = await ReportThreadIndex.open(reportFile, { log: () => {} });
  const bound = reopened.find("C0B", THREAD_A);
  assert.equal(bound?.phase, "作業の後");
  assert.deepEqual(bound?.approved, { url: ISSUE_URL, body: "計画の本文", issueBody: "計画の本文" });
});

test("F8-21: 計画の目印の行: 前後の空白を除くと [slackbot-plan] だけの行があるときだけ計画のコメントとする（D-D-001）", () => {
  assert.equal(hasPlanMarker(`計画\n \t${PLAN_MARKER}\u3000\n本文`), true);
  assert.equal(hasPlanMarker(`計画 ${PLAN_MARKER} 本文`), false);
  assert.equal(hasPlanMarker("計画"), false);
});

// ---- 回 29 の仕様に合わせた計画の修正と承認（#234。F8-2・F8-3・F8-23〜F8-27・F8-29〜F8-32・F8-34〜F8-36） ----

/** 同じ作業のリポジトリ o/b を持つ local のチャンネルが 2 つ（C0B・C0C）の設定（別のチャンネルの報告スレッドが同じ課題をリンクする場面）。 */
const TWO_LOCAL: AcceptSettings = {
  botUserId: "UBOT",
  allowedUsers: ["U1"],
  channels: [
    { id: "C0B", repo: "o/b", mode: "local", workdir: "/w/b" },
    { id: "C0C", repo: "o/b", mode: "local", workdir: "/w/c" },
  ],
};

/** claude の呼び出しを受ける偽物（F2 の本物の Worker に渡す）。 */
class Claude implements ProcessRunner {
  readonly calls: Call[] = [];
  constructor(private readonly result: RunResult) {}
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    assert.equal(command, "claude");
    this.calls.push({ args: [...args], options });
    return this.result;
  }
}

/** 受付が対応を頼んだ承認を、本物の F2（Worker）で起動させる。起動できなければ受付の launchFailed が呼ばれる（src/start.ts の結線と同じ）。 */
async function launch(t: Setup, request: AcceptedRequest, claudeResult: RunResult) {
  const claude = new Claude(claudeResult);
  const worker = new Worker({ ...t.deps, claude: createClaude(claude) }, t.logger);
  const outcome = await worker.start(workItemFromRequest(request, (r, st) => t.receiver.finish(r, st), (r) => t.receiver.launchFailed(r)));
  return { outcome, claude };
}

const NOT_LOGGED_IN: RunResult = { code: 1, stdout: "", stderr: "Invalid API key · Please run /login" };

test("F8-2: 計画のコメント C があれば、計画の修正の頼み文は今の計画として C へのリンクを含める", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 手順をもう 1 つ足して")), "計画の修正を書いた");
  const request = t.started.at(-1) as AcceptedRequest;
  assert.deepEqual(request.report, { kind: "計画の修正", planUrl: c });
  const prompt = workPrompt(workItemFromRequest(request, () => {}));
  assert.ok(prompt.includes(`今の計画 ${c} を読み`), "今の計画（C）へのリンク");
  assert.ok(!prompt.includes(`今の計画 ${ISSUE_URL} `), "課題へのリンクを今の計画にしない");
});

test("F8-3: `打ち切った`・`失敗した` で終わった計画の修正の依頼の課題に後から付いた計画のコメントは、今の計画に数えない", async () => {
  for (const ended of ["打ち切った", "失敗した"] as const) {
    const t = await reportThread();
    assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "計画の修正を書いた");
    const request = t.started.at(-1) as AcceptedRequest;
    t.receiver.finish(request, ended);
    t.proc.addComment(resultBody(request, true, "遅れた計画"));
    assert.equal(await returnResult(t, request), "対応中でない", `${ended} の依頼の結果は返さない`);
    assert.equal(t.reportThreads.find("C0B", THREAD_A)?.plans, undefined, `${ended}: 計画のコメントにしない`);
    assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
    assert.equal(t.started.at(-1)?.report?.planUrl, ISSUE_URL, `${ended}: 今の計画は課題の本文のまま`);
  }
});

test("F8-23: F8-4 の承認を受け付けた後、起動の直前に計画のコメント C の本文が書き換えられていたら、起動せず「計画が変わった」を返し、指示は断ったで終わる", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  const startedBefore = t.started.length;
  t.slack.failPost = (m) => {
    if (m.text.startsWith(`課題 #${N} の計画で作業を始めます`)) {
      const comment = t.proc.comments.find((x) => x.url === c);
      if (comment !== undefined) comment.body = `${comment.body}。`; // 1 文字だけ足す
    }
    return false;
  };
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "計画が変わった");
  assert.equal(t.started.length, startedBefore, "Claude Code を起動しない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.planChanged(c) });
  assert.equal(t.receiver.requests().at(-1)?.state, "断った");
  assert.deepEqual(t.finished.map((f) => f.state), ["断った"]);
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-23: 承認の後に計画のコメントが足され、今の計画が承認した計画と別のコメントになったら、起動せず「計画が変わった <新しい計画へのリンク>」を返す（陽性対照: 何も変わらなければ起動する）", async () => {
  // 何も変わらなければ起動する（比べ方が常に「変わった」を返していないこと）。
  const same = await reportThread();
  await revisePlan(same);
  const before = same.started.length;
  assert.equal(await same.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal(same.started.length, before + 1);

  const t = await reportThread();
  const c = await revisePlan(t);
  let added = "";
  t.slack.failPost = (m) => {
    if (m.text.startsWith(`課題 #${N} の計画で作業を始めます`) && added === "") {
      added = t.proc.addComment(`新しい計画\n${PLAN_MARKER}`);
      t.reportThreads.addPlan("C0B", THREAD_A, added); // 別の計画の修正の結果が計画のコメントになった（排他の外の窓を記録で作る）
    }
    return false;
  };
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "計画が変わった");
  assert.notEqual(added, c);
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.planChanged(added) });
  assert.equal(t.receiver.requests().at(-1)?.state, "断った");
});

test("F8-24: 作業の前・承認を受け付けた後、起動の直前に課題を読めなければ、起動せず失敗したことと次にすることを返し、指示は失敗したで終わり、作業の前のまま", async () => {
  let failView = false;
  const t = await reportThread({
    respond: (call) => (failView && call.args[1] === "view" ? { code: 1, stdout: "", stderr: "HTTP 502" } : undefined),
  });
  t.slack.failPost = (m) => {
    if (m.text.startsWith(`課題 #${N} の計画で作業を始めます`)) failView = true;
    return false;
  };
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "報告スレッドを読めなかった");
  assert.deepEqual(t.started, [], "Claude Code を起動しない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.reportFailed });
  assert.equal(t.receiver.requests().at(-1)?.state, "失敗した");
  assert.deepEqual(t.finished.map((f) => f.state), ["失敗した"]);
  assert.equal(commentCalls(t).length, 1, "課題には承認のコメントだけ（失敗は書かない）");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前", "起動していないので作業の前のまま");
  assert.equal(t.receiver.busy("C0B"), false);
  // 作業の前のままなので、読めるようになった後の「この計画で進めて」は承認として受け付ける。
  failView = false;
  t.slack.failPost = () => false;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
});

test("F8-25: 課題 #N をリンクする紐づけていないスレッド A の計画の修正が同じチャンネルの依頼で断られた後、別のチャンネルのスレッド B でメンションすると、A は紐づかず B が課題 #N の報告スレッドになる", async () => {
  const t = await setup({ settings: TWO_LOCAL });
  parent(t.slack, THREAD_A, `定期処理の結果 ${LINK_N}`, "C0B");
  parent(t.slack, THREAD_B, `定期処理の結果 ${LINK_N}`, "C0C");
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "断った");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "A は紐づかない");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_B, "<@UBOT> ここを計画に追加して", { channel: "C0C" })), "計画の修正を書いた");
  const bound = t.reportThreads.findByIssue("o/b", N);
  assert.equal(bound?.channel, "C0C");
  assert.equal(bound?.ts, THREAD_B);
});

test("F8-26: 作業の前に計画の修正の発言が 2 回届いても、課題の計画の修正の依頼のコメントは 1 件で、Claude Code には 1 回だけ頼む", async () => {
  const t = await reportThread();
  const event = inThread(THREAD_A, "<@UBOT> ここを計画に追加して");
  const [first, second] = await Promise.all([t.receiver.handleMention(event), t.receiver.handleMention({ ...event })]);
  assert.deepEqual([first, second], ["計画の修正を書いた", "同じ発言"]);
  assert.equal(await t.receiver.handleMention({ ...event }), "同じ発言", "作業を頼んだ後の再送");
  assert.equal(commentCalls(t).length, 1);
  assert.equal(t.started.length, 1);
  assert.equal(t.slack.posted.filter((m) => m.text.startsWith(`課題 #${N} に計画の修正の依頼を書きました`)).length, 1);
});

test("F8-27: 課題 #N をリンクする紐づけていない別のチャンネルのスレッド A と B の最初の指示がほぼ同時に届くと、先に届いたほうだけに紐づき、もう一方には「別のスレッドで扱っている」が返る", async () => {
  for (const order of ["A が先", "B が先"] as const) {
    const t = await setup({ settings: TWO_LOCAL });
    parent(t.slack, THREAD_A, `定期処理の結果 ${LINK_N}`, "C0B");
    parent(t.slack, THREAD_B, `定期処理の結果 ${LINK_N}`, "C0C");
    const a = inThread(THREAD_A, "<@UBOT> ここを計画に追加して");
    const b = inThread(THREAD_B, "<@UBOT> こちらも計画に追加して", { channel: "C0C" });
    const [firstEvent, secondEvent] = order === "A が先" ? [a, b] : [b, a];
    const outcomes = await Promise.all([t.receiver.handleMention(firstEvent), t.receiver.handleMention(secondEvent)]);
    assert.deepEqual(outcomes, ["計画の修正を書いた", "別のスレッドで扱っている"], order);
    const bound = t.reportThreads.findByIssue("o/b", N);
    assert.equal(bound?.channel, firstEvent.channel, order);
    assert.equal(bound?.ts, firstEvent.threadTs, order);
    assert.equal(t.reportThreads.find(secondEvent.channel as string, secondEvent.threadTs as string), undefined, order);
    const link = await t.slack.permalink(firstEvent.channel as string, firstEvent.threadTs as string);
    assert.deepEqual(t.slack.posted.find((m) => m.threadTs === secondEvent.threadTs), {
      channel: secondEvent.channel,
      threadTs: secondEvent.threadTs,
      text: REPLIES.elsewhere(N, link),
    });
    assert.equal(commentCalls(t).length, 1, `${order}: 課題に書くのは先に届いたほうだけ`);
  }
});

test("F8-29: 課題 #N をリンクする報告スレッド A が紐づいていれば、同じ課題をリンクする別のスレッド B のメンションだけで本文が空の発言には「依頼文が空」ではなく「別のスレッドで扱っている」を返す", async () => {
  const t = await reportThread();
  await revisePlan(t);
  parent(t.slack, THREAD_B, `別の定期処理 ${LINK_N}`);
  const before = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_B, "<@UBOT>")), "別のスレッドで扱っている");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_B, text: REPLIES.elsewhere(N, await t.slack.permalink("C0B", THREAD_A)) });
  assert.ok(!t.slack.posted.some((m) => m.threadTs === THREAD_B && m.text === REPLIES.empty));
  assert.equal(commentCalls(t).length, before);
  assert.equal(t.reportThreads.find("C0B", THREAD_B), undefined);
});

test("F8-30: 作業の後・承認の作業が時間の上限で打ち切られ、その claude -p の実行が止められずに残っているとき「ここも直して」とメンションすると、課題に書かず「前の実行が止まっていない」を返す", async () => {
  let leftover: string | undefined;
  const t = await reportThread({ refusal: () => leftover });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後");
  t.receiver.finish(t.started.at(-1) as AcceptedRequest, "打ち切った");
  leftover = NOT_STOPPED_REPLY;
  const before = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここも直して")), "断った");
  assert.equal(commentCalls(t).length, before, "課題に書かない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: NOT_STOPPED_REPLY });
  assert.equal(t.started.length, 1, "作業を頼まない");
  assert.equal(t.receiver.requests().at(-1)?.state, "断った");
});

test("F8-31: 報告スレッド A の最初の指示で課題にコメントを付けられず失敗したで終わったら、A でもう一度指示すると親投稿と課題を読み直し、課題 #N の報告スレッドとして受け付ける", async () => {
  let failComment = true;
  const t = await reportThread({
    respond: (call) => {
      if (failComment && call.args[1] === "comment") {
        failComment = false;
        return { code: 1, stdout: "", stderr: "HTTP 502" };
      }
      return undefined;
    },
  });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "続きの依頼を書けなかった");
  assert.equal(t.receiver.requests().at(-1)?.state, "失敗した");
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "課題に書く前に失敗したので紐づけを外す");
  assert.equal(t.reportThreads.findByIssue("o/b", N), undefined);
  assert.equal(t.receiver.busy("C0B"), false);
  assert.equal(t.slack.reads.length, 1);
  const viewsBefore = t.proc.calls.filter((c) => c.args[1] === "view").length;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "計画の修正を書いた");
  assert.equal(t.slack.reads.length, 2, "親投稿を読み直す");
  assert.equal(t.proc.calls.filter((c) => c.args[1] === "view").length, viewsBefore + 1, "課題を読み直す");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.issue.number, N, "課題 #N の報告スレッドとして紐づける");
  assert.equal(t.started.length, 1);
});

test("F8-31: 報告スレッドの紐づけた後の指示（最初の指示でない）が課題にコメントを付けられずに失敗しても、紐づけは外さない", async () => {
  let failComment = false;
  const t = await reportThread({
    respond: (call) => (failComment && call.args[1] === "comment" ? { code: 1, stdout: "", stderr: "HTTP 502" } : undefined),
  });
  await revisePlan(t);
  failComment = true;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> もう 1 つ足して")), "続きの依頼を書けなかった");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.issue.number, N, "紐づけを保つ");
  assert.equal(t.slack.reads.length, 1, "親投稿を読み直さない");
});

test("F8-32: 報告スレッド A が紐づいている課題 #N をリンクする別のスレッド B で「別のスレッドで扱っている」を返した後、Slack が同じ発言を送り直しても、B に 2 回目は返さず、ログに 1 行残る", async () => {
  const t = await reportThread();
  await revisePlan(t);
  parent(t.slack, THREAD_B, `別の定期処理 ${LINK_N}`);
  const event = inThread(THREAD_B, "<@UBOT> これも直して");
  assert.equal(await t.receiver.handleMention(event), "別のスレッドで扱っている");
  const logsBefore = t.logs.length;
  assert.equal(await t.receiver.handleMention({ ...event }), "同じ発言");
  assert.equal(t.slack.posted.filter((m) => m.threadTs === THREAD_B).length, 1, "2 回目は返さない");
  const added = t.logs.slice(logsBefore);
  assert.equal(added.length, 1, "ログに 1 行");
  assert.ok(added[0]?.includes("同じ発言") && added[0].includes(event.ts));
});

test("F8-34: 作業の前・承認で Claude Code を起動できず（claude にログインしていない）承認が失敗したで終わった後、「この計画で進めて」とメンションをすると、作業の前のままなので承認として受け付ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  const { outcome, claude } = await launch(t, approval, NOT_LOGGED_IN);
  assert.equal(outcome, "失敗した");
  assert.equal(claude.calls.length, 1);
  assert.equal(approval.state, "失敗した");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前", "起動できなかったので作業の前のまま");
  const approvalsBefore = commentCalls(t).filter((c) => c.options?.input?.includes("承認した計画: ")).length;
  const event = inThread(THREAD_A, "<@UBOT> この計画で進めて。");
  assert.equal(await t.receiver.handleMention(event), "承認を書いた");
  const approvals = commentCalls(t).filter((c) => c.options?.input?.includes("承認した計画: "));
  assert.equal(approvals.length, approvalsBefore + 1, "課題に承認のコメントが付く");
  assert.equal(approvals.at(-1)?.options?.input, approvalBody(" この計画で進めて。", ISSUE_URL, await t.slack.permalink("C0B", event.ts)));
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.approved(N, ISSUE_URL) }, "「承認を受け付けた」が返る");
  assert.equal(t.started.at(-1)?.report?.kind, "承認");
});

test("F8-34: 承認で claude を起こせない（コマンドが無い）・claude -p が 0 以外で終わり課題のコメントも読めないときも、作業の前のまま", async () => {
  // コマンドが無い。
  const a = await reportThread();
  assert.equal(await a.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const noCommand = new (class implements ProcessRunner {
    async run(): Promise<RunResult> {
      throw Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" });
    }
  })();
  const workerA = new Worker({ ...a.deps, claude: createClaude(noCommand) }, a.logger);
  const approvalA = a.started.at(-1) as AcceptedRequest;
  assert.equal(await workerA.start(workItemFromRequest(approvalA, (r, st) => a.receiver.finish(r, st), (r) => a.receiver.launchFailed(r))), "失敗した");
  assert.equal(a.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");

  // 0 以外で終わり、課題のコメントも読めない（Q-D-010）。
  let failView = false;
  const b = await reportThread({ respond: (call) => (failView && call.args[1] === "view" ? { code: 1, stdout: "", stderr: "HTTP 502" } : undefined) });
  assert.equal(await b.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  failView = true;
  assert.equal((await launch(b, b.started.at(-1) as AcceptedRequest, NOT_LOGGED_IN)).outcome, "失敗した");
  assert.equal(b.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-34: 起動できた承認は作業の後に進み、戻らない——0 で終わって結果のコメントが無い（失敗した）・0 以外で終わっても結果のコメントがある（Q-D-109 の推奨 A の境の陽性対照）", async () => {
  // 0 で終わり、結果のコメントが無い: 起動したが結果を付けずに終わった（失敗した）。作業の後のまま。
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  assert.equal((await launch(t, approval, { code: 0, stdout: "done", stderr: "" })).outcome, "失敗した");
  assert.equal(approval.state, "失敗した");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後", "起動できたので作業の後");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "続きの依頼を書いた", "作業の後なので続きの依頼");

  // 0 以外で終わったが、結果のコメントがある: 起動できた。
  const u = await reportThread();
  assert.equal(await u.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approvalU = u.started.at(-1) as AcceptedRequest;
  u.proc.addComment(resultBody(approvalU, false, "作業"));
  assert.equal((await launch(u, approvalU, { code: 1, stdout: "", stderr: "後片付けで落ちた" })).outcome, "結果のコメントがある");
  assert.equal(u.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後");

  // 起動できなかったことを知らせる口は、承認でない依頼（計画の修正）では何もしない。
  const v = await reportThread();
  assert.equal(await v.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "計画の修正を書いた");
  assert.equal((await launch(v, v.started.at(-1) as AcceptedRequest, NOT_LOGGED_IN)).outcome, "失敗した");
  assert.equal(v.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-34: 作業の前に戻したことは、bot を起動し直しても保つ", async () => {
  const reportFile = new MemoryFile();
  const t = await reportThread({ reportFile });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  await launch(t, t.started.at(-1) as AcceptedRequest, NOT_LOGGED_IN);
  await t.reportThreads.saved();
  const reopened = await ReportThreadIndex.open(reportFile, { log: () => {} });
  assert.equal(reopened.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-35: 紐づけた報告スレッド・作業の前・同じチャンネルの依頼が対応中のとき「この計画で進めて」とメンションをすると、課題に承認のコメントを書かず、作業を頼まず「断った」を返す", async () => {
  const t = await reportThread();
  await revisePlan(t);
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  const startedBefore = t.started.length;
  const commentsBefore = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "断った");
  assert.equal(commentCalls(t).length, commentsBefore, "課題に承認のコメントを書かない");
  assert.equal(t.started.length, startedBefore, "作業を頼まない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.refused });
  const bound = t.reportThreads.find("C0B", THREAD_A);
  assert.equal(bound?.approved, undefined, "承認した計画を記録しない");
  assert.equal(bound?.phase, "作業の前");
});

test("F8-36: F8-9 の後・同じチャンネルの対応中だった依頼が結果を返したで終わり、その claude -p の実行も止まったら、同じ報告スレッドの計画の修正を断らずに受け付ける", async () => {
  let running: string | undefined;
  const t = await reportThread({ refusal: () => running });
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  const other = t.started.at(-1) as AcceptedRequest;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "断った", "F8-9");
  // 結果を返したが、claude -p の実行はまだ止まっていない: 断る（共通「依頼の状態」）。
  t.receiver.finish(other, "結果を返した");
  running = REPLIES.refused;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "断った");
  // 実行も止まった: 断らない。
  running = undefined;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを計画に追加して")), "計画の修正を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "計画の修正");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.issue.number, N);
});

test("F8-34: 承認の claude -p が 0 以外で終わった後、結果のコメントを読む間に bot を止めて承認が打ち切ったになっても、起動できなかったので作業の前に戻す", async () => {
  let approval: AcceptedRequest | undefined;
  let viewing = false;
  const t = await reportThread({
    respond: (call) => {
      // 承認の後、F2 が結果のコメントを読む間に止めはじめる（止める処理が受付の状態を `打ち切った` にする）。
      if (viewing && call.args[1] === "view" && approval !== undefined) t.receiver.finish(approval, "打ち切った");
      return undefined;
    },
  });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  approval = t.started.at(-1) as AcceptedRequest;
  viewing = true;
  assert.equal((await launch(t, approval, NOT_LOGGED_IN)).outcome, "終わっていた");
  assert.equal(approval.state, "打ち切った");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前", "起動できなかったので作業の前に戻す");
});

test("F8-34: 承認の claude -p が終わる前に時間の上限か止める処理で承認が打ち切ったになったら（起動できていた）、0 以外で終わっても作業の後のまま", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  const claude = new (class implements ProcessRunner {
    async run(): Promise<RunResult> {
      t.receiver.finish(approval, "打ち切った"); // 実行中に打ち切られ、止められて 0 以外で終わる
      return { code: 143, stdout: "", stderr: "" };
    }
  })();
  const worker = new Worker({ ...t.deps, claude: createClaude(claude) }, t.logger);
  assert.equal(await worker.start(workItemFromRequest(approval, (r, st) => t.receiver.finish(r, st), (r) => t.receiver.launchFailed(r))), "終わっていた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後");
});

test("F8-34: 承認の対応を頼む口が投げたら（Claude Code を起動できていない）、作業の前に戻す", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `定期処理の結果 ${LINK_N}`);
  // 対応を頼む口が投げる受付を作り直す（同じ記録・同じ偽物）。
  const receiver = new Receiver(t.deps, SETTINGS, START, t.logger, {
    threads: await ThreadIndex.open(new MemoryFile(), t.logger),
    reportThreads: t.reportThreads,
    startWork: () => {
      throw new Error("頼めない");
    },
  });
  assert.equal(await receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
  assert.ok(t.logs.some((l) => l.includes("対応を頼む口が投げた")));
});

test("F8-34: 承認が時間の上限で打ち切られた後に同じスレッドの続きの依頼を受け付けていたら、承認の起動できなかったことが後から分かっても作業の前に戻さない", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  // F2 が結果のコメントを読む gh issue view を、門で止める（その間に上限で打ち切り、続きの依頼を受け付ける）。
  let viewing!: () => void;
  const viewStarted = new Promise<void>((resolve) => (viewing = resolve));
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const gated: ProcessRunner = {
    run: async (command, args, options) => {
      if (args[1] === "view") {
        viewing();
        await gate;
      }
      return t.proc.run(command, args, options);
    },
  };
  const claude: ProcessRunner = { run: async () => NOT_LOGGED_IN };
  const worker = new Worker({ ...t.deps, github: createGitHub(gated), claude: createClaude(claude) }, t.logger);
  const running = worker.start(workItemFromRequest(approval, (r, st) => t.receiver.finish(r, st), (r) => t.receiver.launchFailed(r)));
  await viewStarted;
  t.receiver.finish(approval, "打ち切った"); // F5 の時間の上限
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここも直して")), "続きの依頼を書いた", "作業の後なので続きの依頼");
  open();
  assert.equal(await running, "終わっていた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後", "続きの依頼を受け付けた後なので戻さない");
});

test("F8-34: 作業の後の続きの依頼の claude -p が 0 以外で終わり結果のコメントが無くても、作業の後のまま", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  t.proc.addComment(resultBody(approval, false, "作業"));
  assert.equal((await launch(t, approval, { code: 0, stdout: "", stderr: "" })).outcome, "結果のコメントがある");
  t.receiver.finish(approval, "結果を返した");
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここも直して")), "続きの依頼を書いた");
  const followUp = t.started.at(-1) as AcceptedRequest;
  assert.equal(followUp.report, undefined);
  assert.equal((await launch(t, followUp, NOT_LOGGED_IN)).outcome, "失敗した");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後");
});

/** 承認を本物の F2 で起動し、claude -p はログインしていないで終わり、結果のコメントを読む gh issue view を門で止める。門を開けると F2 が終わる。 */
async function launchGated(t: Setup, approval: AcceptedRequest) {
  let viewing!: () => void;
  const viewStarted = new Promise<void>((resolve) => (viewing = resolve));
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const gated: ProcessRunner = {
    run: async (command, args, options) => {
      if (args[1] === "view") {
        viewing();
        await gate;
      }
      return t.proc.run(command, args, options);
    },
  };
  const claude: ProcessRunner = { run: async () => NOT_LOGGED_IN };
  const worker = new Worker({ ...t.deps, github: createGitHub(gated), claude: createClaude(claude) }, t.logger);
  const running = worker.start(workItemFromRequest(approval, (r, st) => t.receiver.finish(r, st), (r) => t.receiver.launchFailed(r)));
  await viewStarted;
  return {
    finish: async () => {
      open();
      return running;
    },
  };
}

test("F8-34: 同じスレッドで先に計画の修正を終えた後の承認が起動できなかったら、作業の前に戻す（先の指示は承認の後の指示に数えない）", async () => {
  const t = await reportThread();
  await revisePlan(t);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal((await launch(t, t.started.at(-1) as AcceptedRequest, NOT_LOGGED_IN)).outcome, "失敗した");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-34: 承認が打ち切られた後に、別のスレッドの依頼と同じスレッドの断った指示があっても、承認が起動できなかったら作業の前に戻す", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  const gated = await launchGated(t, approval);
  t.receiver.finish(approval, "打ち切った");
  // 同じチャンネルの別のスレッドの依頼（新しい依頼）を受け付け、対応中のまま。
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  // 同じスレッドの指示は、その依頼が動いているので断る。
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここも直して")), "断った");
  assert.equal(await gated.finish(), "終わっていた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

test("F8-34: 承認が打ち切られた後に、同じスレッドの指示が課題に書く前に失敗していても、承認が起動できなかったら作業の前に戻す", async () => {
  let failComment = false;
  const t = await reportThread({
    respond: (call) => (failComment && call.args[1] === "comment" ? { code: 1, stdout: "", stderr: "HTTP 502" } : undefined),
  });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  const gated = await launchGated(t, approval);
  t.receiver.finish(approval, "打ち切った");
  failComment = true;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここも直して")), "続きの依頼を書けなかった");
  assert.equal(await gated.finish(), "終わっていた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前");
});

// ---- メンションの無い返信（Issue #225・Q-R-050〜053。F8-41〜55・F8-76〜78・F8-84） ----

/** 報告スレッドの中の、メンションの無い返信（発言の知らせ message で届く）。 */
function reply(threadTs: string, text: string, over: Partial<MentionEvent> = {}): MentionEvent {
  return inThread(threadTs, text, { via: "message", ...over });
}

/** 承認を受け付けさせ、作業の結果を返させて、報告スレッドを作業の後に進める。 */
async function finishApproval(t: Setup): Promise<void> {
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK")), "承認を書いた");
  const approval = t.started.at(-1) as AcceptedRequest;
  t.proc.addComment(resultBody(approval, false, "作業"));
  assert.equal(await returnResult(t, approval), "返した");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の後");
}

test("F8-41: 報告スレッドで許可リストの人がメンションせずに「ここを計画に追加して」と返信すると、親投稿を読んで課題 #N に紐づけ、計画の修正の依頼として受け付ける", async () => {
  const t = await reportThread();
  const event = reply(THREAD_A, "ここを計画に追加して");
  assert.equal(await t.receiver.handleMention(event), "計画の修正を書いた");
  assert.deepEqual(t.slack.reads, [{ channel: "C0B", ts: THREAD_A }]);
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.issue.number, N);
  assert.equal(commentCalls(t).at(-1)?.options?.input, followUpBody("ここを計画に追加して", await t.slack.permalink("C0B", event.ts)));
  const commentUrl = t.proc.comments.at(-1)?.url as string;
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.planWritten(N, commentUrl) }]);
  assert.deepEqual(t.started.at(-1)?.report, { kind: "計画の修正", planUrl: ISSUE_URL });
});

test("F8-42: 作業の前・今の計画が計画のコメント C のとき、メンションせずに「OK」と返信すると、承認として受け付け、C に沿って対応を頼む", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK")), "承認を書いた");
  assert.deepEqual(t.started.at(-1)?.report, { kind: "承認", planUrl: c });
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.approved(N, c) });
  assert.ok(workPrompt(workItemFromRequest(t.started.at(-1) as AcceptedRequest, () => {})).includes(`承認した計画 ${c}`));
});

test("F8-43: 作業の前にメンションせずに「ｏｋ！」と返信すると、承認として受け付ける（NFKC・大文字小文字・句読点）", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ｏｋ！")), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "承認");
});

test("F8-43: 承認の言葉は「OK」「この計画で進めて」「進めて」「お願いします」の 4 つで、前後の空白と句読点を除いて比べる", () => {
  assert.deepEqual(APPROVAL_WORDS, ["OK", "この計画で進めて", "進めて", "お願いします"]);
  for (const text of ["OK", " ok ", "Ok。", "ＯＫ", "ｏｋ！", "この計画で進めて", "この計画で進めて。", "進めて!", "お願いします、", "\u3000お願いします\u3000", "!?OK?!"]) {
    assert.equal(isApproval(text), true, text);
  }
  for (const text of ["OK、ただしテストも足して", "この計画で進めてください", "OK って書けば実行されますか", "進めないで", "", "  ", "O K"]) {
    assert.equal(isApproval(text), false, text);
  }
});

test("F8-44: 作業の前にメンションせずに「OK、ただしテストも足して」と返信すると、承認とせず計画の修正の依頼として受け付ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK、ただしテストも足して")), "計画の修正を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "計画の修正");
});

test("F8-45: 作業の前に「この計画で進めてください、急ぎで」とメンションすると、承認とせず計画の修正の依頼として受け付ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めてください、急ぎで")), "計画の修正を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "計画の修正");
});

test("F8-46: 「OK」とメンションした発言が、メンションの知らせと発言の知らせの 2 つで届いても、承認のコメントは 1 件・作業は 1 回で、2 つ目には何も書かない", async () => {
  for (const order of ["message が先", "app_mention が先"] as const) {
    const t = await reportThread();
    const mention = inThread(THREAD_A, "<@UBOT> OK");
    const message: MentionEvent = { ...mention, via: "message" };
    const [a, b] = order === "message が先" ? [message, mention] : [mention, message];
    assert.equal(await t.receiver.handleMention(a), "承認を書いた", order);
    const posted = t.slack.posted.length;
    assert.equal(await t.receiver.handleMention(b), "同じ発言", order);
    assert.equal(commentCalls(t).length, 1, order);
    assert.equal(t.started.length, 1, order);
    assert.equal(t.slack.posted.length, posted, `${order}: 2 つ目には何も書かない`);
  }
});

test("F8-47: bot が依頼から立てた課題 #N のスレッドで、許可リストの人がメンションせずに「ここも直して」と返信しても、何もせず何も書かない", async () => {
  const t = await setup();
  const ownTs = freshTs();
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: ownTs }), "課題を立てた");
  const calls = t.proc.calls.length;
  const posted = t.slack.posted.length;
  assert.equal(await t.receiver.handleMention(reply(ownTs, "ここも直して")), "通常返信の対象外");
  assert.equal(t.proc.calls.length, calls);
  assert.equal(t.slack.posted.length, posted);
  assert.deepEqual(t.slack.reads, [], "親投稿も読まない");
});

test("F8-48: 設定したチャンネルで、許可リストの人がスレッドの外にメンションの無い投稿をしても、何もせず何も書かない", async () => {
  const t = await setup();
  const ts = freshTs();
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: `定期処理 ${LINK_N}`, ts, via: "message" }), "通常返信の対象外");
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "おはよう", ts: freshTs(), threadTs: undefined, via: "message" }), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
  assert.equal(t.proc.calls.length, 0);
});

test("F8-49: 報告スレッドで、許可リストに無い人がメンションせずに「OK」と返信しても、何もせず何も書かない", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK", { user: "U9" })), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
  assert.equal(t.proc.calls.length, 0);
});

test("F8-50: 報告スレッドに bot の発言が付いても、許可リストの人が前の返信を書き換えても・消しても、何もせず何も書かない", async () => {
  const t = await reportThread();
  const events: MentionEvent[] = [
    reply(THREAD_A, "課題 #5 に計画の修正の依頼を書きました", { user: "UBOT" }),
    reply(THREAD_A, "ボットの投稿", { user: "UJOB", subtype: "bot_message" }),
    reply(THREAD_A, "OK", { subtype: "message_changed" }),
    reply(THREAD_A, "", { user: undefined, subtype: "message_deleted" }),
  ];
  for (const e of events) assert.equal(await t.receiver.handleMention(e), "通常返信の対象外", JSON.stringify(e));
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
  assert.equal(t.proc.calls.length, 0);
});

test("F8-51: 親投稿に課題へのリンクが無いスレッドで、許可リストの人がメンションせずに返信しても、何も書かない（「課題の無いスレッド」も返さない）", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, "今日のお昼どうする？");
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "カレー")), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
  assert.equal(t.proc.calls.length, 0);
  // 親投稿が bot へのメンションのスレッド（依頼のスレッド。記録が無くても）も同じ。
  parent(t.slack, THREAD_B, `<@UBOT> ${LINK_N} を調べて`);
  assert.equal(await t.receiver.handleMention(reply(THREAD_B, "OK")), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
});

test("F8-52: 実行の方法が cloud のチャンネルで、親投稿に課題 #N へのリンクが 1 つのスレッドに、許可リストの人がメンションせずに返信しても、何も書かない", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, `定期処理 <https://github.com/o/a/issues/${N}>`, "C0A");
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ここを計画に追加して", { channel: "C0A" })), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
  assert.equal(t.proc.calls.length, 0);
});

test("F8-53: 紐づけた報告スレッドで、同じチャンネルの依頼が対応中にメンションせずに「ここを計画に追加して」と返信すると、課題に書かず「断った」を返す", async () => {
  const t = await reportThread();
  await revisePlan(t);
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> 別の依頼", ts: freshTs() }), "課題を立てた");
  const before = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ここを計画に追加して")), "断った");
  assert.equal(commentCalls(t).length, before, "課題に書かない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.refused });
});

test("F8-54: 承認の作業が結果を返した後に bot を止め、止めていたあいだの返信には何もせず、起動後のメンションの無い「ここも直して」を続きの依頼として同じ課題に積む", async () => {
  const reportFile = new MemoryFile();
  const first = await reportThread({ reportFile });
  await finishApproval(first);
  await first.reportThreads.saved();

  const slack = new FakeSlack();
  const again = await setup({ reportFile, slack });
  // 止めていたあいだの返信（起動した時刻より前）が、送り直しで届く。
  assert.equal(await again.receiver.handleMention(reply(THREAD_A, "止めている間のメモ", { ts: "1699999999.000001" })), "古い発言");
  assert.deepEqual(again.proc.writes(), []);
  const event = reply(THREAD_A, "ここも直して");
  assert.equal(await again.receiver.handleMention(event), "続きの依頼を書いた");
  assert.deepEqual(slack.reads, [], "紐づけを保ち、親投稿を読み直さない");
  const comment = commentCalls(again).at(-1);
  assert.deepEqual(comment?.args.slice(0, 5), ["issue", "comment", String(N), "--repo", "o/b"]);
  assert.equal(again.started.at(-1)?.report, undefined, "続きの依頼");
  // 処理した返信の送り直しはもう一度動かさない。
  assert.equal(await again.receiver.handleMention({ ...event }), "同じ発言");
  assert.equal(again.started.length, 1);
});

test("F8-55: 発言の知らせが無いアプリでは、メンションの無い返信は届かず、続けてメンションした返信は今までどおり受け付ける", async () => {
  const t = await reportThread();
  // 発言の知らせ（message.channels）が無ければ、メンションの無い返信は受付に渡らない（Socket Mode は app_mention だけを渡す）。
  const envelope = {
    type: "events_api",
    envelope_id: "e1",
    payload: { event: { type: "app_mention", channel: "C0B", user: "U1", text: "<@UBOT> ここを計画に追加して", ts: freshTs(), thread_ts: THREAD_A } },
  };
  const mention = mentionFromEnvelope(envelope) as MentionEvent;
  assert.equal(await t.receiver.handleMention(mention), "計画の修正を書いた");
  assert.equal(commentCalls(t).length, 1);
});

test("F8-76: 作業の前にメンションせずに、ファイルを付けて「OK」と返信すると（file_share）、承認として受け付ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK", { subtype: "file_share" })), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "承認");
});

test("F8-76: チャンネルにも送った返信（thread_broadcast）も新しい発言として受け付ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ここを計画に追加して", { subtype: "thread_broadcast" })), "計画の修正を書いた");
});

test("F8-77: 前の返信「メモ」を受け付けて計画の修正が結果を返した後、その返信を書き換えて bot へのメンションと「OK」を足しても、何もせず何も書かない", async () => {
  const t = await reportThread();
  const memo = reply(THREAD_A, "メモ");
  assert.equal(await t.receiver.handleMention(memo), "計画の修正を書いた");
  const request = t.started.at(-1) as AcceptedRequest;
  t.proc.addComment(resultBody(request, true, "計画 C"));
  assert.equal(await returnResult(t, request), "返した");
  const posted = t.slack.posted.length;
  const writes = t.proc.writes().length;
  assert.equal(await t.receiver.handleMention({ ...memo, text: "<@UBOT> OK", subtype: "message_changed" }), "通常返信の対象外");
  assert.equal(t.slack.posted.length, posted);
  assert.equal(t.proc.writes().length, writes);
});

test("F8-78: 親投稿に課題 #N へのリンクが 1 つの紐づけていないスレッドで、Slack が親投稿の読み取りに応えないとき、メンションの無い返信には何も書かず、ログに 1 行残す", async () => {
  const slack = new FakeSlack();
  slack.readMessage = async () => {
    throw new Error("timeout");
  };
  const t = await setup({ slack });
  const logs = t.logs.length;
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ここを計画に追加して")), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
  assert.equal(t.proc.calls.length, 0);
  assert.equal(t.logs.length - logs, 1, t.logs.join("\n"));
});

test("F8-84: 承認の作業が結果を返した後にメンションせずに「ここも直して」と返信すると、頼み文のリンクと対応する範囲はその続きの依頼のコメントで、今の計画・前の結果を書き足さない", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  await finishApproval(t);
  const previous = t.proc.comments.at(-1)?.url as string;
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ここも直して")), "続きの依頼を書いた");
  const request = t.started.at(-1) as AcceptedRequest;
  const commentUrl = t.proc.comments.at(-1)?.url as string;
  const prompt = workPrompt(workItemFromRequest(request, () => {}));
  assert.ok(prompt.includes(`続きの依頼のコメント ${commentUrl}`), prompt);
  assert.ok(prompt.includes("対応する範囲は、この続きの依頼のコメントだけ"), prompt);
  assert.ok(!prompt.includes(c), "今の計画を書き足さない");
  assert.ok(!prompt.includes(previous), "前の結果を書き足さない");
});

test("F8-85: 作業の前に許可リストの人が Slack のアプリ経由で自分の名義で「OK」と返信すると（発言の知らせに bot_id が付く）、メンバー ID が許可リストにあるので承認として受け付ける", async () => {
  const t = await reportThread();
  // Socket Mode は bot_id を受付に渡さない（形を写すだけ）——見分けはメンバー ID だけで決まる。
  const envelope = {
    type: "events_api",
    envelope_id: "e1",
    payload: { event: { type: "message", channel_type: "channel", channel: "C0B", user: "U1", bot_id: "B0APP", text: "OK", ts: freshTs(), thread_ts: THREAD_A } },
  };
  const event = messageFromEnvelope(envelope) as MentionEvent;
  assert.equal(await t.receiver.handleMention(event), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "承認");
});

test("F8-86: 紐づけていない雑談のスレッドで、メンションの無い返信「メモ」に何も書かなかった後、その返信を書き換えて bot へのメンションと「OK」を足しても、何もせず何も書かない", async () => {
  for (const via of ["message_changed", "app_mention"] as const) {
    const t = await setup();
    parent(t.slack, THREAD_A, "今日のお昼どうする？");
    const memo = reply(THREAD_A, "メモ");
    assert.equal(await t.receiver.handleMention(memo), "通常返信の対象外", via);
    // 書き換えの知らせは種類が message_changed。書き換えで届く app_mention は元の発言と同じ時刻。
    const edited: MentionEvent =
      via === "message_changed" ? { ...memo, text: "<@UBOT> OK", subtype: "message_changed" } : { channel: memo.channel, user: memo.user, text: "<@UBOT> OK", ts: memo.ts, threadTs: THREAD_A };
    assert.notEqual(await t.receiver.handleMention(edited), "承認を書いた", via);
    assert.deepEqual(t.slack.posted, [], `${via}: 何も書かない`);
    assert.equal(t.proc.calls.length, 0, `${via}: GitHub に何もしない`);
  }
});

test("F8-87: 紐づけていない、親投稿に課題 #N へのリンクが 1 つのスレッドで Slack が親投稿の読み取りに失敗を返すと（権限の不足でない）、メンションの返信には課題に書かず紐づけず失敗の文を返し、次のメンションで読み直す", async () => {
  const slack = new FakeSlack();
  parent(slack, THREAD_A, `定期処理 ${LINK_N}`);
  const read = slack.readMessage.bind(slack);
  let failing = true;
  slack.readMessage = async (channel, ts) => {
    if (failing) throw new Error("ratelimited");
    return read(channel, ts);
  };
  const t = await setup({ slack });
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを直して")), "報告スレッドを読めなかった");
  assert.deepEqual(t.slack.posted, [{ channel: "C0B", threadTs: THREAD_A, text: REPLIES.reportFailed }]);
  assert.deepEqual(t.proc.writes(), []);
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined);
  assert.equal(t.receiver.requests().at(-1)?.state, "失敗した");
  failing = false;
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> ここを直して")), "計画の修正を書いた");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.issue.number, N);
});

test("F8-88: 作業の前に許可リストの人が Slack のアプリ経由で自分の名義で「OK」と返信すると（種類が bot_message で、メンバー ID が付く）、承認として受け付ける", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK", { subtype: "bot_message" })), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.kind, "承認");
});

test("F8-89: 作業の前に、発言した人のメンバー ID が付いていない発言（種類 bot_message）で「OK」が届いても、bot の発言として何もせず何も書かない", async () => {
  const t = await reportThread();
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "OK", { user: undefined, subtype: "bot_message" })), "通常返信の対象外");
  assert.deepEqual(t.slack.posted, []);
  assert.deepEqual(t.slack.reads, []);
  assert.equal(t.proc.calls.length, 0);
});

test("F8-51: 雑談のスレッドへのメンションの無い返信は、親投稿を読む間も同じチャンネルを塞がず、その間に届いた依頼を断らない", async () => {
  const slack = new FakeSlack();
  parent(slack, THREAD_A, "今日のお昼どうする？");
  const read = slack.readMessage.bind(slack);
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  slack.readMessage = async (channel, ts) => {
    await gate;
    return read(channel, ts);
  };
  const t = await setup({ slack });
  const chatting = t.receiver.handleMention(reply(THREAD_A, "カレー"));
  assert.equal(t.receiver.busy("C0B"), false, "親投稿を読む間も塞がない");
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: freshTs() }), "課題を立てた");
  open();
  assert.equal(await chatting, "通常返信の対象外");
});

test("F8-51: 報告スレッドでないと分かったスレッドへのメンションの無い返信は、2 回目から親投稿を読み直さない（メンションの付いた返信は読む）", async () => {
  const t = await setup();
  parent(t.slack, THREAD_A, "今日のお昼どうする？");
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "カレー")), "通常返信の対象外");
  assert.equal(await t.receiver.handleMention(reply(THREAD_A, "ラーメン")), "通常返信の対象外");
  assert.equal(t.slack.reads.length, 1, "親投稿は 1 回だけ読む");
  assert.deepEqual(t.slack.posted, []);
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> 計画を直して")), "課題の無いスレッド");
  assert.equal(t.slack.reads.length, 2, "メンションの付いた返信は親投稿を読む");
});

test("F8-41: メンションの無い返信は、報告スレッドと分かってから同じチャンネルを塞ぐ（読む間に届いた依頼が先なら、その返信を断る）", async () => {
  const slack = new FakeSlack();
  parent(slack, THREAD_A, `定期処理の結果 ${LINK_N}`);
  const read = slack.readMessage.bind(slack);
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  slack.readMessage = async (channel, ts) => {
    await gate;
    return read(channel, ts);
  };
  const t = await setup({ slack });
  const instruction = t.receiver.handleMention(reply(THREAD_A, "ここを計画に追加して"));
  assert.equal(await t.receiver.handleMention({ channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: freshTs() }), "課題を立てた");
  open();
  assert.equal(await instruction, "断った");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.refused });
  assert.equal(t.reportThreads.find("C0B", THREAD_A), undefined, "断った指示では紐づけない");
});

test("F8-46: メンションの付いた発言の 1 つ目の知らせで課題を作れなかったら、もう一方の知らせは同じ発言として何も書かず、同じ種類の知らせの送り直しだけを受け付け直す", async () => {
  let failing = true;
  const t = await setup({ respond: (call) => (call.args[1] === "create" && failing ? { code: 1, stdout: "", stderr: "HTTP 401" } : undefined) });
  const mention: MentionEvent = { channel: "C0B", user: "U1", text: "<@UBOT> README を直して", ts: freshTs() };
  assert.equal(await t.receiver.handleMention({ ...mention, via: "message" }), "課題を作れなかった");
  assert.equal(await t.receiver.handleMention(mention), "同じ発言", "app_mention の知らせは同じ発言");
  assert.equal(t.slack.posted.filter((m) => m.text === REPLIES.createFailed).length, 1, "失敗の文は 1 回");
  assert.equal(t.proc.calls.filter((c) => c.args[1] === "create").length, 1, "課題を作るのも 1 回");
  failing = false;
  assert.equal(await t.receiver.handleMention({ ...mention, via: "message" }), "課題を立てた", "同じ種類の送り直しは受け付け直す");
});

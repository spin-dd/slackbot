// F8 報告スレッドの指示を受け付ける（docs/v1/spec/request.md の F8 のテストケース）（報告スレッドの判定と課題への紐づけ・計画の修正・承認・作業の後の続きの依頼）。
// Slack・GitHub は偽物の口で差し替える。
import assert from "node:assert/strict";
import { test } from "node:test";
import { REPLIES, Receiver, approvalBody, followUpBody, type AcceptSettings, type AcceptedRequest, type MentionEvent, type RequestState } from "../src/accept.js";
import { createClaude, createGitHub, type Deps, type ProcessRunner, type RunOptions, type RunResult } from "../src/deps.js";
import type { JournalFile } from "../src/journal.js";
import { resultItemFromRequest, workItemFromRequest } from "../src/followup.js";
import { PLAN_MARKER, ReportThreadIndex, hasPlanMarker, issueLinks, reportThreadsPath } from "../src/report-threads.js";
import { ResultReturner } from "../src/result.js";
import { SUMMARY_MARK, Worker, resultMarker, workPrompt } from "../src/work.js";
import { createSlackWebClient, mentionFromEnvelope } from "../src/slack-real.js";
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

/** Claude Code が書く結果のコメント（その依頼の印・要約の目印つき）。plan なら計画の目印の行を足す。 */
function resultBody(request: AcceptedRequest, plan: boolean, title: string): string {
  return [resultMarker(request.channel.id, request.ts), plan ? `  ${PLAN_MARKER}  ` : "", `${title}の本文`, SUMMARY_MARK, `${title} 1`, `${title} 2`, `${title} 3`].join("\n");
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

test("F8-3: 計画の修正の後に Claude Code が計画の目印つきの結果のコメントを書くと、結果のリンクと 3 行の要約が返り、そのコメントが今の計画になる", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  const result = t.slack.posted.at(-1);
  assert.ok(result?.text.includes(c), "結果のリンク");
  assert.ok(result?.text.includes("計画 C 1") && result.text.includes("計画 C 3"), "3 行の要約");
  assert.equal(result?.threadTs, THREAD_A);
  assert.deepEqual(t.reportThreads.find("C0B", THREAD_A)?.plans, [c]);
  assert.equal(t.started[0]?.state, "結果を返した");
  // 今の計画は C: 承認すると C を承認した計画にする。
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.equal(t.started.at(-1)?.report?.planUrl, c);
});

test("F8-4: 作業の前・今の計画が計画のコメント C のとき「この計画で進めて」を含むメンションをすると、課題に承認と C へのリンクが書かれ、「承認を受け付けた」が返り、チャンネルの作業フォルダで C に沿って対応を頼む", async () => {
  const t = await reportThread();
  const c = await revisePlan(t);
  const event = inThread(THREAD_A, "<@UBOT> よさそう。この計画で進めてください");
  const before = commentCalls(t).length;
  assert.equal(await t.receiver.handleMention(event), "承認を書いた");
  const comments = commentCalls(t).slice(before);
  assert.equal(comments.length, 1);
  const link = await t.slack.permalink("C0B", event.ts);
  assert.equal(comments[0]?.options?.input, approvalBody(" よさそう。この計画で進めてください", c, link), "承認と承認した計画へのリンク");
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

test("F8-5: 作業の前・計画のコメントが無いとき「この計画で進めて」を含むメンションをすると、課題の本文の計画を承認した計画として対応を頼む", async () => {
  const t = await reportThread();
  t.proc.body = "本文の計画";
  t.proc.addComment(`人のコメント\n${PLAN_MARKER}`); // bot が計画のコメントと見分けていないコメントは計画にならない
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "承認を書いた");
  assert.deepEqual(t.started.at(-1)?.report, { kind: "承認", planUrl: ISSUE_URL });
  assert.deepEqual(t.reportThreads.find("C0B", THREAD_A)?.approved, { url: ISSUE_URL, body: "本文の計画" });
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.approved(N, ISSUE_URL) });
});

test("F8-6: 承認を受け付けた後、起動の直前に課題の本文が書き換えられていたら、起動せず「計画が変わった」を返し、指示は断ったで終わる", async () => {
  const t = await reportThread();
  // 「承認を受け付けた」を返す間（起動の前）に、課題の本文が書き換えられる。
  t.slack.failPost = (m) => {
    if (m.text.startsWith(`課題 #${N} の計画で作業を始めます`)) t.proc.body = "書き換えた本文";
    return false;
  };
  assert.equal(await t.receiver.handleMention(inThread(THREAD_A, "<@UBOT> この計画で進めて")), "計画が変わった");
  assert.deepEqual(t.started, [], "Claude Code を起動しない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0B", threadTs: THREAD_A, text: REPLIES.planChanged(ISSUE_URL) });
  assert.equal(
    REPLIES.planChanged(ISSUE_URL),
    `承認の後に計画が変わりました。計画を確かめて、もう一度「この計画で進めて」とメンションしてください <${ISSUE_URL}>`,
  );
  const request = t.receiver.requests().at(-1);
  assert.equal(request?.state, "断った");
  assert.deepEqual(t.finished.map((f) => f.state), ["断った"], "依頼の記録から外す");
  assert.equal(t.reportThreads.find("C0B", THREAD_A)?.phase, "作業の前", "起動していないので作業の前のまま");
  assert.equal(t.receiver.busy("C0B"), false);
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

test("F8-8: 承認の作業が時間の上限で打ち切られた後に「この計画で進めて」を含むメンションをすると、作業の後なので続きの依頼として受ける", async () => {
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
  assert.deepEqual(bound?.approved, { url: ISSUE_URL, body: "計画の本文" });
});

test("F8-21: 計画の目印の行: 前後の空白を除くと [slackbot-plan] だけの行があるときだけ計画のコメントとする（D-D-001）", () => {
  assert.equal(hasPlanMarker(`計画\n \t${PLAN_MARKER}\u3000\n本文`), true);
  assert.equal(hasPlanMarker(`計画 ${PLAN_MARKER} 本文`), false);
  assert.equal(hasPlanMarker("計画"), false);
});

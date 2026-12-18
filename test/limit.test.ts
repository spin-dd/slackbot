// F5 打ち切りと同時の依頼（docs/v1/spec/request.md の F5 のテストケース）と、#62 の F7-3。
// 受付（F1 の Receiver）から依頼を入れ、F2 の Worker と F5 の Limiter をつないだ形で確かめる（つなぎ方は C2 の周が slackbot start に入れる形と同じ）。
// Slack・GitHub・Claude Code・時計は偽物の口（test/fakes.ts・test/limit-fakes.ts）で差し替える。
import assert from "node:assert/strict";
import { test } from "node:test";
import { REPLIES, Receiver, type AcceptedRequest, type ChannelSetting, type MentionOutcome } from "../src/accept.js";
import { createClaude, createGitHub, type Deps } from "../src/deps.js";
import { RequestJournal, abortedIssueText, abortedReply, type JournalFile } from "../src/journal.js";
import { CHECK_INTERVAL_MS, Limiter, NOT_STOPPED_REPLY, READ_WAIT_MS, STOP_WAIT_MS, elapsedSeconds, overLimit, type ResultComment } from "../src/limit.js";
import { Worker, resultMarker, workItemFromAccepted, type WorkItem } from "../src/work.js";
import { FakeProcessRunner, FakeSlack } from "./fakes.js";
import { LimitRunner, ManualClock, commentsJson, never, settle } from "./limit-fakes.js";

const START = new Date("2026-01-01T00:00:00Z");
/** 始まりから s 秒後の時刻（GitHub の記録した時刻として使う）。 */
const at = (s: number) => new Date(START.getTime() + s * 1000).toISOString();
const LOCAL_A: ChannelSetting = { id: "C0A", repo: "o/a", mode: "local", workdir: "/w/o-a" };
const CLOUD_A: ChannelSetting = { id: "C0A", repo: "o/a", mode: "cloud", workdir: "/w/o-a" };
const LOCAL_B: ChannelSetting = { id: "C0B", repo: "o/b", mode: "local", workdir: "/w/o-b" };
const ISSUE_A1 = { number: 1, url: "https://github.com/o/a/issues/1" };

/** 依頼の発言の時刻（起動した時刻より後）。 */
const ts = (n: number) => `1767225600.${String(n).padStart(6, "0")}`;

function memoryFile(): JournalFile & { text: string | undefined } {
  const f = {
    text: undefined as string | undefined,
    async read() {
      return f.text;
    },
    async write(text: string) {
      f.text = text;
    },
  };
  return f;
}

interface Setup {
  clock: ManualClock;
  proc: LimitRunner;
  slack: FakeSlack;
  logs: string[];
  results: { item: WorkItem; comment: ResultComment }[];
  limiter: Limiter;
  receiver: Receiver;
  deps: Deps;
  journal: RequestJournal | undefined;
  mention(channel: ChannelSetting, n: number): Promise<MentionOutcome>;
  request(n: number): AcceptedRequest;
  thread(n: number): string[];
  issueComments(): string[];
}

/**
 * 受付・F2・F5 をつなぐ。onResult は F3 の代わり（F3 は #33）: 渡された依頼を `結果を返した` にするだけ。
 * 記録のファイルを渡せば、依頼の記録（F7）を開き、課題に書いた依頼を記録し、打ち切った依頼を記録から外す。
 */
async function setup(channels: readonly ChannelSetting[], journalFile?: JournalFile): Promise<Setup> {
  const clock = new ManualClock(START);
  const proc = new LimitRunner();
  const slack = new FakeSlack();
  const deps: Deps = { clock, proc, slack, github: createGitHub(proc), claude: createClaude(proc) };
  const logs: string[] = [];
  const logger = { log: (line: string) => logs.push(line) };
  const journal = journalFile === undefined ? undefined : await RequestJournal.open(deps, journalFile, logger);
  const results: { item: WorkItem; comment: ResultComment }[] = [];
  const limiter = new Limiter(deps, logger, {
    limitMinutes: 1,
    onResult(item, comment) {
      results.push({ item, comment });
      item.finish("結果を返した");
    },
    journal,
  });
  const worker = new Worker(limiter.workerDeps(), logger);
  const receiver: Receiver = new Receiver(deps, { botUserId: "UBOT", allowedUsers: ["U1"], channels }, START, logger, {
    startWork: (r) => limiter.start(worker, workItemFromAccepted(r, (req, state) => receiver.finish(req, state))),
    refusal: (channel) => limiter.refusal(channel),
    ...(journal === undefined ? {} : { issueWritten: (r: AcceptedRequest) => journal.working(r) }),
  });
  return {
    clock,
    proc,
    slack,
    logs,
    results,
    limiter,
    receiver,
    deps,
    journal,
    async mention(channel, n) {
      const outcome = await receiver.handleMention({ channel: channel.id, user: "U1", text: "<@UBOT> 直して", ts: ts(n) });
      await settle();
      return outcome;
    },
    request(n) {
      const r = receiver.requests().find((x) => x.ts === ts(n));
      assert.ok(r, `依頼 ${n} が無い`);
      return r;
    },
    thread(n) {
      return slack.posted.filter((m) => m.threadTs === ts(n)).map((m) => m.text);
    },
    issueComments() {
      return proc.ghCalls("comment").map((c) => c.options?.input ?? "");
    },
  };
}

const ABORT_A1 = abortedReply(ISSUE_A1.number, ISSUE_A1.url);
const ABORT_A1_ISSUE = abortedIssueText(ISSUE_A1.number);
const count = (list: readonly string[], text: string) => list.filter((t) => t === text).length;

// ---- 時間の上限で打ち切る ----

test("F5-1: local・止められる claude -p で 61 秒たっても結果のコメントが無いと、実行が止まり、スレッドと課題に「打ち切った」が書かれ、依頼が `打ち切った` になる", async () => {
  const s = await setup([LOCAL_A]);
  assert.equal(await s.mention(LOCAL_A, 1), "課題を立てた");
  assert.equal(s.request(1).state, "対応中");
  await s.clock.advanceTo(START, 61_000);
  const run = s.proc.claudeRuns[0]!;
  assert.equal(run.aborted, true);
  assert.equal(run.ended, true);
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
  assert.equal(s.request(1).state, "打ち切った");
  await s.clock.advance(60_000);
  await s.limiter.settled();
  // 止まった claude -p の失敗（F2）は書かない・打ち切りを 2 回書かない。
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.equal(s.thread(1).length, 2); // 課題を作りました・打ち切りました
  assert.ok(s.logs.some((l) => l.includes("claude -p を止めた")));
});

test("F5-2: 対応を頼んでからちょうど 60 秒の時点では打ち切らない（61 秒で打ち切る）", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 60_000);
  assert.equal(s.request(1).state, "対応中");
  assert.equal(s.proc.claudeRuns[0]!.aborted, false);
  assert.deepEqual(s.issueComments(), []);
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  // 陽性対照: 1 秒進めると打ち切る。
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
});

test("F5-21: local・対応を頼んでから 60.5 秒の時点（秒未満を切り捨てて 60 秒）では打ち切らない", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 60_500);
  assert.equal(s.request(1).state, "対応中");
  assert.equal(s.proc.claudeRuns[0]!.aborted, false);
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
});

test("F5-7: 課題に書けないまま上限を超えると、スレッドには「打ち切った」が書かれ、ログに書けなかったことが残る", async () => {
  const s = await setup([LOCAL_A]);
  s.proc.ghComment = () => ({ code: 1, stdout: "", stderr: "HTTP 502" });
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 61_000);
  await s.clock.advance(STOP_WAIT_MS);
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.equal(s.request(1).state, "打ち切った");
  assert.ok(s.logs.some((l) => l.includes("打ち切りを課題に書けなかった") && l.includes("issue=#1")));
});

test("F5-26: Slack への返信が失敗しても、課題には「打ち切った」が書かれ、スレッドへは送り直さず、ログに残り、依頼は `打ち切った` で終わる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  s.slack.failPost = (m) => m.text === ABORT_A1;
  await s.clock.advanceTo(START, 61_000);
  await s.clock.advance(120_000);
  await s.limiter.settled();
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
  assert.equal(s.slack.failed.length, 1); // 送り直さない
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  assert.equal(s.request(1).state, "打ち切った");
  assert.ok(s.logs.some((l) => l.includes("打ち切りをスレッドに返せなかった（送り直さない）")));
});

// ---- 測る値（上限までに付いた結果・スリープ・読めない・時計のずれ） ----

test("F5-11: 対応を頼んでから 59 秒の時刻に結果のコメントが付き、bot が見つけたのが 62 秒でも、打ち切らずに結果を返す", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  const body = `### 結果の要約\n- なおした\n${resultMarker("C0A", ts(1))}`;
  s.proc.ghView = () => commentsJson([{ body, createdAt: at(59) }]);
  await s.clock.advanceTo(START, 60_000);
  await s.clock.sleepPC(1_000); // 1 秒スリープし、見張りの待ち（残り 1 秒）は戻った後に起きる——壁の時計で 62 秒の時点
  await s.clock.advance(1_000);
  await s.limiter.settled();
  assert.equal(s.results.length, 1);
  assert.equal(s.results[0]!.comment.createdAt, at(59));
  assert.equal(s.request(1).state, "結果を返した");
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  assert.deepEqual(s.issueComments(), []);
});

test("F5-12: 対応中に PC が 2 分スリープし、その間に結果のコメントが付いていなければ、スリープから戻ったときに打ち切る", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  await s.clock.advanceTo(START, 10_000);
  await s.clock.sleepPC(120_000);
  assert.equal(s.request(1).state, "対応中"); // タイマーはスリープの間は進まない
  // 戻ってから見張りの刻み（CHECK_INTERVAL_MS）のうちに気づいて打ち切る。
  await s.clock.advance(CHECK_INTERVAL_MS);
  assert.equal(s.request(1).state, "打ち切った"); // settled より前に見る（刻みが無いと見張りが残って settled が返らない）
  await s.limiter.settled();
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
});

test("F5-13: 対応中に PC が 2 分スリープし、対応を頼んでから 50 秒の時刻に結果のコメントが付いていれば、スリープから戻っても打ち切らずに結果を返す", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(1))}\n結果`, createdAt: at(50) }]);
  await s.clock.advanceTo(START, 10_000);
  await s.clock.sleepPC(120_000);
  await s.clock.advance(CHECK_INTERVAL_MS);
  assert.equal(s.results.length, 1); // settled より前に見る
  await s.limiter.settled();
  assert.equal(s.request(1).state, "結果を返した");
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  assert.deepEqual(s.issueComments(), []);
});

test("F5-20: PC の時計が GitHub より 5 秒遅れ、結果のコメントの時刻が bot の時計で 62 秒後（ずれを補えば 57 秒後）なら、ずれを補わずに上限を超えたとして打ち切る", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(1))}\n結果`, createdAt: at(62) }]);
  await s.clock.advanceTo(START, 61_000);
  await s.limiter.settled();
  assert.equal(s.results.length, 0);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
});

test("測る値: 結果のコメントの時刻がちょうど 60 秒なら上限までに付いた結果として返し、印の違うコメント・bot の続きの依頼のコメントは結果にしない", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () =>
    commentsJson([
      { body: `${resultMarker("C0A", ts(99))}\n別の依頼`, createdAt: at(10) },
      { body: `${resultMarker("C0A", ts(1))}\n上限の後`, createdAt: at(61) },
      { body: `${resultMarker("C0A", ts(1))}\nちょうど`, createdAt: at(60), url: "https://github.com/o/a/issues/1#issuecomment-60" },
    ]);
  await s.clock.advanceTo(START, 61_000);
  await s.limiter.settled();
  assert.equal(s.results.length, 1);
  assert.equal(s.results[0]!.comment.url, "https://github.com/o/a/issues/1#issuecomment-60");
  assert.equal(s.request(1).state, "結果を返した");
});

test("F5-22: GitHub がコメントの読み取りに応えないまま 61 秒たつと、読めるまで待たずに打ち切り、スレッドに「打ち切った」（課題 #N とリンクつき）が返り、`打ち切った` で終わる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  s.proc.ghView = () => never();
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "対応中"); // 読みの待ちの上限まで
  await s.clock.advance(READ_WAIT_MS);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.ok(ABORT_A1.includes("課題 #1") && ABORT_A1.includes("<https://github.com/o/a/issues/1>"));
  assert.ok(s.logs.some((l) => l.includes("GitHub が応えない")));
});

test("測る値: 上限を過ぎた時点で gh がコメントを読めずに終わったら、待たずにその場で打ち切る", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () => ({ code: 1, stdout: "", stderr: "HTTP 503" });
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
});

test("F5-23: cloud・結果のコメントは上限の前に付いているが GitHub が読み取りに応えないまま 61 秒たつと、F5-22 と同じ「打ち切った」が返り `打ち切った` で終わる", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () => never();
  await s.clock.advanceTo(START, 61_000 + READ_WAIT_MS);
  await s.limiter.settled();
  assert.equal(s.results.length, 0);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
});

test("原則 P-2（#62。仕様のテストケースから外れた）: 課題を立てた後に GitHub が応えなくなっても、結果を待つ依頼に「打ち切った」がスレッドに返り、課題へのリンクが添えてある", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  // 課題を立てた後から、GitHub は読み取りにも書き込みにも応えない。
  s.proc.ghView = () => never();
  s.proc.ghComment = () => never();
  await s.clock.advanceTo(START, 61_000 + READ_WAIT_MS);
  const replies = s.thread(1).filter((t) => t.startsWith("打ち切りました"));
  assert.deepEqual(replies, [ABORT_A1]);
  assert.ok(replies[0]!.includes(`<${ISSUE_A1.url}>`));
  assert.equal(s.request(1).state, "打ち切った");
});

test("F5-18: cloud・61 秒たって「打ち切った」を書いた後に依頼 1 の印の付いたコメントが付いても、スレッドには結果を返さず、コメントは課題に残る", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(1))}\n遅れた結果`, createdAt: at(65) }]);
  await s.clock.advance(300_000);
  await s.limiter.settled();
  assert.equal(s.results.length, 0);
  assert.deepEqual(s.thread(1).slice(1), [ABORT_A1]);
  assert.equal(s.request(1).state, "打ち切った");
  // bot はコメントを消さない・書き換えない（課題に残る）。
  assert.ok(s.proc.calls.every((c) => c.command !== "gh" || ["create", "view", "comment"].includes(c.args[1] ?? "")));
});

// ---- 同時の依頼 ----

test("F5-3: チャンネル A で依頼 1 が対応中に A で依頼 2 が来ると、依頼 2 の課題は立たず、スレッドに「断った」が返り、`断った` で終わる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  assert.equal(await s.mention(LOCAL_A, 2), "断った");
  assert.deepEqual(s.thread(2), ["前の依頼が動いています。終わってから、もう一度依頼してください"]);
  assert.equal(s.proc.ghCalls("create").length, 1);
  assert.equal(s.request(2).state, "断った");
});

test("F5-4: 依頼 1 が対応中に依頼 2 が断られ、依頼 1 が終わった後に依頼 3 が来ると、依頼 2 は動かず、依頼 3 の課題が立って `対応中` になる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  assert.equal(await s.mention(LOCAL_A, 2), "断った");
  // 依頼 1 が終わる（F3 が結果を返し、claude -p が終わる）。
  s.receiver.finish(s.request(1), "結果を返した");
  s.proc.claudeRuns[0]!.exit();
  await settle();
  assert.equal(await s.mention(LOCAL_A, 3), "課題を立てた");
  assert.equal(s.request(3).state, "対応中");
  assert.equal(s.request(2).state, "断った");
  assert.equal(s.proc.claudeCalls().length, 2); // 依頼 1 と 3 だけ
  assert.equal(s.proc.ghCalls("create").length, 2);
});

test("F5-5: チャンネル A で依頼 1 が対応中に、チャンネル B の依頼はすぐ `対応中` になる", async () => {
  const s = await setup([LOCAL_A, LOCAL_B]);
  await s.mention(LOCAL_A, 1);
  assert.equal(await s.mention(LOCAL_B, 2), "課題を立てた");
  assert.equal(s.request(2).state, "対応中");
  assert.deepEqual(
    s.proc.claudeCalls().map((c) => c.options?.cwd),
    ["/w/o-a", "/w/o-b"],
  );
});

test("F5-9: local で依頼 1 の実行を止められないまま上限を超えると、依頼 1 に「打ち切った」が書かれて `打ち切った` で終わり、依頼 2 は課題が立たずに「前の実行が止まっていない」で断られる", async () => {
  const s = await setup([LOCAL_A]);
  s.proc.stoppable = false;
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
  await s.clock.advance(STOP_WAIT_MS);
  assert.ok(s.logs.some((l) => l.includes("claude -p を止められなかった") && l.includes("workdir=/w/o-a")));
  assert.equal(await s.mention(LOCAL_A, 2), "断った");
  assert.deepEqual(s.thread(2), [NOT_STOPPED_REPLY]);
  assert.equal(s.proc.ghCalls("create").length, 1);
  assert.equal(s.request(2).state, "断った");
});

test("依頼の状態: 止められなかった実行が後から止まったら、同じチャンネルの次の依頼は断られずに `対応中` になる（断った依頼は動かない）", async () => {
  const s = await setup([LOCAL_A]);
  s.proc.stoppable = false;
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 61_000 + STOP_WAIT_MS);
  assert.equal(await s.mention(LOCAL_A, 2), "断った");
  s.proc.claudeRuns[0]!.exit({ code: 1, stdout: "", stderr: "" });
  await settle();
  assert.ok(s.logs.some((l) => l.includes("止められなかった実行が止まった")));
  assert.equal(await s.mention(LOCAL_A, 3), "課題を立てた");
  assert.equal(s.request(3).state, "対応中");
  assert.equal(s.request(2).state, "断った");
  assert.equal(count(s.thread(1), ABORT_A1), 1); // 依頼 1 にはもう何も書かない
});

test("F5-10: cloud で依頼 1 のセッションを止められないまま上限を超えると、依頼 1 に「打ち切った」が書かれて `打ち切った` で終わり、依頼 2 は断られずに `対応中` になる", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
  assert.equal(await s.mention(CLOUD_A, 2), "課題を立てた");
  assert.equal(s.request(2).state, "対応中");
});

// ---- 結果を返した後も動く local の実行 ----

test("F5-14: local で依頼 1 の結果を返したが claude -p がまだ動いている間（上限の前）に依頼 2 が来ると、「断った」の文で断られる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 30_000);
  s.receiver.finish(s.request(1), "結果を返した"); // F3 が結果を返した
  await s.clock.advanceTo(START, 40_000);
  assert.equal(await s.mention(LOCAL_A, 2), "断った");
  assert.deepEqual(s.thread(2), [REPLIES.refused]);
  assert.equal(s.proc.ghCalls("create").length, 1);
});

test("F5-19: local で依頼 1 は 30 秒で結果を返したが claude -p がまだ動いている・ちょうど 60 秒の時点では、まだ実行を止めない", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 30_000);
  s.receiver.finish(s.request(1), "結果を返した");
  await s.clock.advanceTo(START, 60_000);
  assert.equal(s.proc.claudeRuns[0]!.aborted, false);
  // 陽性対照: 61 秒で止める。
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.proc.claudeRuns[0]!.aborted, true);
});

test("F5-16: local で依頼 1 は 30 秒で結果を返したが claude -p が動いている・61 秒たつと bot が実行を止め、依頼 1 のスレッドと課題には何も書かず、止まった後の依頼 2 は `対応中` になる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 30_000);
  s.receiver.finish(s.request(1), "結果を返した");
  await s.clock.advanceTo(START, 61_000);
  const run = s.proc.claudeRuns[0]!;
  assert.equal(run.aborted, true);
  assert.equal(run.ended, true);
  assert.deepEqual(s.thread(1), ["課題 #1 を作りました <https://github.com/o/a/issues/1>"]);
  assert.deepEqual(s.issueComments(), []);
  assert.equal(s.request(1).state, "結果を返した");
  assert.equal(await s.mention(LOCAL_A, 2), "課題を立てた");
  assert.equal(s.request(2).state, "対応中");
});

test("F5-17: local で依頼 1 は結果を返したが実行を止められない・61 秒たつと、依頼 1 のスレッドと課題には何も書かれず、ログに止められなかったことが残り、依頼 2 は「前の実行が止まっていない」で断られる", async () => {
  const s = await setup([LOCAL_A]);
  s.proc.stoppable = false;
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 30_000);
  s.receiver.finish(s.request(1), "結果を返した");
  await s.clock.advanceTo(START, 61_000 + STOP_WAIT_MS);
  assert.equal(s.proc.claudeRuns[0]!.aborted, true);
  assert.equal(s.proc.claudeRuns[0]!.ended, false);
  assert.deepEqual(s.thread(1), ["課題 #1 を作りました <https://github.com/o/a/issues/1>"]);
  assert.deepEqual(s.issueComments(), []);
  assert.ok(s.logs.some((l) => l.includes("claude -p を止められなかった") && l.includes("workdir=/w/o-a")));
  assert.equal(await s.mention(LOCAL_A, 2), "断った");
  assert.deepEqual(s.thread(2), [NOT_STOPPED_REPLY]);
});

// ---- 再起動と記録（F7 の依頼の記録） ----

test("F5-25: local で依頼 1 が上限を超えてスレッドと課題に「打ち切った」を書いた後、bot を Ctrl-C で止めて起動し直しても、打ち切りは 1 回だけで書き直さない", async () => {
  const file = memoryFile();
  const s = await setup([LOCAL_A], file);
  await s.mention(LOCAL_A, 1);
  assert.equal(s.journal!.entries().length, 1);
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.equal(s.journal!.entries().length, 0); // 打ち切った依頼は記録から外れた
  // Ctrl-C で止める（受付の側も打ち切った にする口を渡す——#36 の結線と同じ）。
  await s.journal!.stop((r) => s.receiver.finish(r, "打ち切った"));
  // 起動し直す（同じ記録のファイル）。
  const again = await RequestJournal.open(s.deps, file, { log: () => undefined });
  await again.recover();
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
});

test("依頼の記録: 陽性対照——上限で打ち切る前に Ctrl-C で止めると、記録に残っていた依頼 1 にはそのとき「打ち切った」が書かれる", async () => {
  const file = memoryFile();
  const s = await setup([LOCAL_A], file);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 30_000);
  await s.journal!.stop((r) => s.receiver.finish(r, "打ち切った"));
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  // その後に上限を過ぎても、見張りは打ち切りを 2 回目に書かない（依頼は既に 打ち切った）。
  await s.clock.advanceTo(START, 61_000 + STOP_WAIT_MS);
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
});

// ---- 部品 ----

test("経過時間: 秒未満を切り捨て、上限ちょうどは超えていない", () => {
  assert.equal(elapsedSeconds(START, new Date(START.getTime() + 60_999)), 60);
  assert.equal(overLimit(START, new Date(START.getTime() + 60_999), 1), false);
  assert.equal(overLimit(START, new Date(START.getTime() + 61_000), 1), true);
  assert.equal(overLimit(START, new Date(START.getTime() + 60_000), 1), false);
});

test("呼ぶ処理がやり直される: 同じ依頼で 2 回見張りを始めても、Claude Code は 1 回だけ起動し、打ち切りはスレッドと課題に 1 回ずつ", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  const item = workItemFromAccepted(s.request(1), (r, st) => s.receiver.finish(r, st));
  s.limiter.start(new Worker(s.limiter.workerDeps(), { log: () => undefined }), item);
  await s.clock.advanceTo(START, 61_000);
  await s.limiter.settled();
  assert.equal(s.proc.claudeCalls().length, 1);
  assert.equal(count(s.thread(1), ABORT_A1), 1);
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
  assert.ok(s.logs.some((l) => l.includes("同じ依頼なので見張らない")));
});

test("上限の前に claude -p が結果のコメントを付けずに終わったら（F2 の失敗）、上限で打ち切りを書かず、同じチャンネルの次の依頼は `対応中` になる", async () => {
  const s = await setup([LOCAL_A]);
  await s.mention(LOCAL_A, 1);
  await s.clock.advanceTo(START, 20_000);
  s.proc.claudeRuns[0]!.exit();
  await settle();
  assert.equal(s.request(1).state, "失敗した");
  await s.clock.advanceTo(START, 120_000);
  await s.limiter.settled();
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  assert.equal(await s.mention(LOCAL_A, 2), "課題を立てた");
});

test("止める指定: local の claude -p には止める指定が渡り、cloud の claude --cloud と gh には渡らない", async () => {
  const s = await setup([LOCAL_A, { id: "C0C", repo: "o/c", mode: "cloud", workdir: "/w/o-c" }]);
  await s.mention(LOCAL_A, 1);
  await s.mention({ id: "C0C", repo: "o/c", mode: "cloud", workdir: "/w/o-c" }, 2);
  const [local, cloud] = s.proc.claudeCalls();
  assert.ok(local!.options?.signal instanceof AbortSignal);
  assert.deepEqual(local!.args, ["-p", "--session-id", local!.args[2], "--permission-mode", "bypassPermissions"]);
  assert.match(local!.args[2]!, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(cloud!.options?.signal, undefined);
  assert.ok(s.proc.calls.filter((c) => c.command === "gh").every((c) => c.options?.signal === undefined));
});

test("止める指定: createClaude の print は止める指定をプロセスの口に渡し、渡さなければ今までどおり付けない", async () => {
  const proc = new FakeProcessRunner();
  const claude = createClaude(proc);
  const controller = new AbortController();
  await claude.print("頼み", { cwd: "/w", signal: controller.signal });
  await claude.print("頼み", { cwd: "/w" });
  assert.equal(proc.calls[0]!.options?.signal, controller.signal);
  assert.equal(proc.calls[1]!.options !== undefined && "signal" in proc.calls[1]!.options, false);
});

test("時間の上限は 0 より大きい分の数でなければ作れない", async () => {
  const s = await setup([LOCAL_A]);
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => new Limiter(s.deps, { log: () => undefined }, { limitMinutes: bad, onResult: () => undefined }), RangeError);
  }
});

test("見張りは CHECK_INTERVAL_MS より長くは待たない: 上限のずっと前に PC がスリープしても、戻ってから CHECK_INTERVAL_MS のうちに打ち切る", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  await s.clock.advanceTo(START, 1_000);
  await s.clock.sleepPC(120_000);
  await s.clock.advance(CHECK_INTERVAL_MS);
  assert.equal(s.request(1).state, "打ち切った");
});

test("測る値: 結果のコメントの時刻が 60.5 秒（秒未満を切り捨てて 60 秒）なら、上限までに付いた結果として返す", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(1))}\n結果`, createdAt: new Date(START.getTime() + 60_500).toISOString() }]);
  await s.clock.advanceTo(START, 61_000);
  await s.limiter.settled();
  assert.equal(s.results.length, 1);
  assert.equal(s.request(1).state, "結果を返した");
});

test("測る値: bot が課題に付けた続きの依頼のコメントは、依頼の印を含んでいても結果にせず、上限で打ち切る（別の URL の印のコメントなら結果にする）", async () => {
  for (const [url, expected] of [
    ["https://github.com/o/a/issues/1#issuecomment-follow", "打ち切った"],
    ["https://github.com/o/a/issues/1#issuecomment-other", "結果を返した"],
  ] as const) {
    const s = await setup([CLOUD_A]);
    await s.mention(CLOUD_A, 1);
    // 続きの依頼（F4）として見張る: 最初の依頼を終わらせてから、続きの依頼のコメントの URL を持つ依頼を渡す。
    s.receiver.finish(s.request(1), "結果を返した");
    let state: "対応中" | "結果を返した" | "打ち切った" = "対応中";
    const item: WorkItem = {
      channel: CLOUD_A,
      issue: ISSUE_A1,
      ts: ts(2),
      threadTs: ts(1),
      followUpCommentUrl: "https://github.com/o/a/issues/1#issuecomment-follow",
      state: () => state,
      finish: (st) => {
        if (state === "対応中") state = st as typeof state;
      },
    };
    s.proc.ghView = () => commentsJson([{ body: `続きの依頼 ${resultMarker("C0A", ts(2))}`, createdAt: at(1), url }]);
    s.limiter.start(new Worker(s.limiter.workerDeps(), { log: () => undefined }), item);
    await s.clock.advanceTo(START, 61_000);
    await s.limiter.settled();
    assert.equal(state, expected, url);
  }
});

test("測る値: 上限を過ぎてコメントを読んでいる間に依頼が終わりの状態に入ったら（F3 が返した）、結果の口に渡さず、打ち切りも書かない", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  let release!: () => void;
  s.proc.ghView = () =>
    new Promise((resolve) => {
      release = () => resolve(commentsJson([{ body: `${resultMarker("C0A", ts(1))}\n結果`, createdAt: at(30) }]));
    });
  await s.clock.advanceTo(START, 61_000);
  s.receiver.finish(s.request(1), "結果を返した"); // 読んでいる間に F3 が返した
  release();
  await settle();
  await s.limiter.settled();
  assert.equal(s.results.length, 0);
  assert.equal(count(s.thread(1), ABORT_A1), 0);
  assert.deepEqual(s.issueComments(), []);
});

test("測る値: 結果を返す口（F3）が投げて依頼が `対応中` のまま残ったら、打ち切ってチャンネルを空ける", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(1))}\n結果`, createdAt: at(30) }]);
  // 口を投げるものに差し替えた Limiter を同じ口で作る。
  const limiter = new Limiter(s.deps, { log: (l) => s.logs.push(l) }, {
    limitMinutes: 1,
    onResult() {
      throw new Error("返せない");
    },
  });
  let state: "対応中" | "打ち切った" = "対応中";
  const item: WorkItem = {
    channel: CLOUD_A,
    issue: ISSUE_A1,
    ts: ts(5),
    threadTs: ts(5),
    state: () => state,
    finish: (st) => {
      if (state === "対応中") state = st as typeof state;
    },
  };
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(5))}\n結果`, createdAt: at(30) }]);
  limiter.start(new Worker(limiter.workerDeps(), { log: () => undefined }), item);
  await s.clock.advanceTo(START, 61_000);
  await limiter.settled();
  assert.equal(state, "打ち切った");
  assert.ok(s.logs.some((l) => l.includes("結果を返す口が投げた")));
});

test("F5 エラー: Slack が返信に応えなくても（失敗でなく返らない）、課題には「打ち切った」を書く", async () => {
  const s = await setup([CLOUD_A]);
  await s.mention(CLOUD_A, 1);
  s.slack.postMessage = () => never();
  await s.clock.advanceTo(START, 61_000);
  assert.equal(s.request(1).state, "打ち切った");
  assert.deepEqual(s.issueComments(), [ABORT_A1_ISSUE]);
});

/** 口を差し替えた Limiter で、local の依頼 1 件を見張る。 */
async function soloLocal(onResult: (item: WorkItem) => unknown) {
  const s = await setup([LOCAL_A]);
  const limiter = new Limiter(s.deps, { log: (l) => s.logs.push(l) }, { limitMinutes: 1, onResult: (item) => onResult(item) as void });
  let state: "対応中" | "結果を返した" | "打ち切った" | "失敗した" = "対応中";
  const item: WorkItem = {
    channel: LOCAL_A,
    issue: ISSUE_A1,
    ts: ts(7),
    threadTs: ts(7),
    state: () => state,
    finish: (st) => {
      if (state === "対応中") state = st as typeof state;
    },
  };
  s.proc.ghView = () => commentsJson([{ body: `${resultMarker("C0A", ts(7))}\n結果`, createdAt: at(30) }]);
  limiter.start(new Worker(limiter.workerDeps(), { log: () => undefined }), item);
  await settle();
  return { s, limiter, item, state: () => state };
}

test("L6: 上限を過ぎて結果を返すとき、結果を返す口（F3）の返り（Slack の送り直しなど）を待たずに local の実行を止める", async () => {
  const t = await soloLocal((item) => {
    item.finish("結果を返した");
    return never(); // 送り直しが続いて返らない
  });
  await t.s.clock.advanceTo(START, 61_000);
  assert.equal(t.s.proc.claudeRuns[0]!.aborted, true);
  assert.equal(t.s.proc.claudeRuns[0]!.ended, true);
  assert.equal(t.state(), "結果を返した");
  assert.equal(t.limiter.refusal(LOCAL_A), undefined); // 実行が止まったのでチャンネルは空く
});

test("L2: 結果を返す口がすぐ返り、依頼を後から `結果を返した` にしても、「打ち切った」は書かない", async () => {
  let later!: () => void;
  const t = await soloLocal((item) => {
    later = () => item.finish("結果を返した");
  });
  await t.s.clock.advanceTo(START, 61_000);
  later();
  await t.s.clock.advance(STOP_WAIT_MS);
  await t.limiter.settled();
  assert.equal(t.state(), "結果を返した");
  assert.equal(t.s.slack.posted.filter((m) => m.text.startsWith("打ち切りました")).length, 0);
  assert.deepEqual(t.s.issueComments(), []);
});

// F4 続きの依頼を受け付ける（docs/v1/spec/request.md の F4 のテストケース）。Slack・GitHub・Claude Code は偽物の口で差し替える。
// F4-2（メンションしない発言には何もしない）は、Slack の購読（C2・D1）がまだ無いので、この周では確かめられない（計画の BLOCKED）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { REPLIES, Receiver, type AcceptSettings, type AcceptedRequest, type MentionEvent } from "../src/accept.js";
import { createClaude, createGitHub, type Deps, type ProcessRunner, type RunOptions, type RunResult } from "../src/deps.js";
import { resultItemFromRequest, workItemFromRequest } from "../src/followup.js";
import type { JournalFile } from "../src/journal.js";
import { NOT_STOPPED_REPLY } from "../src/limit.js";
import { ResultReturner } from "../src/result.js";
import { ThreadIndex, threadsPath } from "../src/threads.js";
import { SUMMARY_MARK, Worker, resultMarker } from "../src/work.js";
import { FakeClock, FakeSlack } from "./fakes.js";

/** 1 回目の起動の検査を通った時刻: 1700000000.123 秒。 */
const START = new Date(1700000000123);
/** 再起動した時刻: 1700000200 秒。 */
const RESTART = new Date(1700000200000);
/** 依頼 1（スレッドの親）の発言の時刻。 */
const PARENT = "1700000100.000001";
/** 課題の番号（偽物の gh が立てる課題は #7）。 */
const N = 7;

const SETTINGS: AcceptSettings = {
  botUserId: "UBOT",
  allowedUsers: ["U1"],
  channels: [
    { id: "C0A", repo: "o/a", mode: "cloud", workdir: "/w/a" },
    { id: "C0B", repo: "o/b", mode: "local", workdir: "/w/b" },
  ],
};

interface Call {
  command: string;
  args: readonly string[];
  options: RunOptions | undefined;
}

type Respond = (call: Call, n: number) => RunResult | undefined | Promise<RunResult | undefined>;

function repoOf(call: Call): string {
  return call.args[call.args.indexOf("--repo") + 1] ?? "";
}

function isComment(call: Call): boolean {
  return call.command === "gh" && call.args[0] === "issue" && call.args[1] === "comment";
}

/** 既定の答え: 課題を立てると #7、コメントを付けると #7 のコメントの URL、課題を読むとコメント無し、claude は 0 で終わる。 */
function answer(call: Call, n: number): RunResult {
  if (call.command === "gh" && call.args[1] === "create") return { code: 0, stdout: `https://github.com/${repoOf(call)}/issues/${N}\n`, stderr: "" };
  if (isComment(call)) return { code: 0, stdout: `https://github.com/${repoOf(call)}/issues/${call.args[2]}#issuecomment-${100 + n}\n`, stderr: "" };
  if (call.command === "gh" && call.args[1] === "view") return { code: 0, stdout: JSON.stringify({ comments: [] }), stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
}

/** gh と claude の呼び出しを受ける偽物。respond が undefined を返せば既定の答え。 */
class Runner implements ProcessRunner {
  readonly calls: Call[] = [];
  private n = 0;
  constructor(private readonly respond?: Respond) {}
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    const call = { command, args: [...args], options };
    this.calls.push(call);
    this.n += 1;
    const r = this.respond === undefined ? undefined : await this.respond(call, this.n);
    return r ?? answer(call, this.n);
  }
  comments(): Call[] {
    return this.calls.filter(isComment);
  }
}

/** 記録のファイル（メモリ）。再起動をまたいで同じものを渡す。 */
class MemoryFile implements JournalFile {
  text: string | undefined;
  async read(): Promise<string | undefined> {
    return this.text;
  }
  async write(text: string): Promise<void> {
    this.text = text;
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

interface SetupOptions {
  respond?: Respond;
  /** スレッドの記録のファイル。渡さなければ新しい空のもの。null ならスレッドの記録を渡さない。 */
  file?: MemoryFile | null;
  startedAt?: Date;
  settings?: AcceptSettings;
  /** F5 の断る理由の口（src/limit.ts の Limiter.refusal の代わり）。 */
  refusal?: (channel: { id: string }) => string | undefined;
}

async function setup(options: SetupOptions = {}) {
  const proc = new Runner(options.respond);
  const slack = new FakeSlack();
  const startedAt = options.startedAt ?? START;
  const clock = new FakeClock(new Date(startedAt.getTime() + 1000));
  const deps: Deps = { clock, proc, slack, github: createGitHub(proc), claude: createClaude(proc) };
  const logs: string[] = [];
  const logger = { log: (line: string) => logs.push(line) };
  const started: AcceptedRequest[] = [];
  const file = options.file === undefined ? new MemoryFile() : options.file;
  const threads = file === null ? undefined : await ThreadIndex.open(file, logger);
  const receiver = new Receiver(deps, options.settings ?? SETTINGS, startedAt, logger, {
    ...(threads === undefined ? {} : { threads }),
    ...(options.refusal === undefined ? {} : { refusal: options.refusal }),
    startWork: (r) => {
      started.push(r);
    },
  });
  return { receiver, proc, slack, clock, deps, logs, logger, started, file };
}

type T = Awaited<ReturnType<typeof setup>>;

function mention(text: string, over: Partial<MentionEvent> = {}): MentionEvent {
  return { channel: "C0A", user: "U1", text, ts: PARENT, ...over };
}

/** スレッド PARENT での続きの依頼の発言。 */
function followUp(text: string, ts: string, over: Partial<MentionEvent> = {}): MentionEvent {
  return mention(text, { ts, threadTs: PARENT, ...over });
}

/** 依頼 1 の課題 #7 を立てる。done なら依頼 1 を終わらせて、チャンネルに動いている依頼が無い状態にする。 */
async function parent(t: T, done: boolean, channel = "C0A"): Promise<AcceptedRequest> {
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { channel })), "課題を立てた");
  const request = t.started[0]!;
  if (done) t.receiver.finish(request, "結果を返した");
  return request;
}

function requestAt(t: T, ts: string): AcceptedRequest {
  const found = t.receiver.requests().filter((r) => r.ts === ts);
  assert.ok(found.length > 0, `依頼 ${ts} が無い`);
  return found[found.length - 1]!;
}

test("F4-1: 課題 #N のスレッドで続きを頼むと、課題 #N にコメントが付き、「課題 #N に続きの依頼を書きました」が返り、そのチャンネルの実行の方法で対応を頼む", async () => {
  for (const [channel, mode, repo, workdir] of [
    ["C0A", "cloud", "o/a", "/w/a"],
    ["C0B", "local", "o/b", "/w/b"],
  ] as const) {
    const ts = "1700000101.000001";
    const t = await setup({
      respond: (call) =>
        call.command === "gh" && call.args[1] === "view"
          ? { code: 0, stdout: JSON.stringify({ comments: [{ body: `${SUMMARY_MARK}\n- x\n${resultMarker(channel, ts)}`, url: `https://github.com/${repo}/issues/7#issuecomment-900` }] }), stderr: "" }
          : undefined,
    });
    await parent(t, true, channel);
    assert.equal(await t.receiver.handleMention(followUp("<@UBOT> テストも足して", ts, { channel })), "続きの依頼を書いた");

    // 課題 #N に、依頼文と発言へのリンクのコメントが 1 件付く（メンションの文字列だけを除き、前後の空白は残す。F1 の入出力と同じ）。
    const comments = t.proc.comments();
    assert.equal(comments.length, 1);
    assert.deepEqual(comments[0]!.args, ["issue", "comment", String(N), "--repo", repo, "--body-file", "-"]);
    assert.equal(comments[0]!.options?.input, ` テストも足して\n\nSlack の発言: https://example.slack.com/archives/${channel}/p1700000101000001\n`);
    const commentUrl = `https://github.com/${repo}/issues/${N}#issuecomment-${100 + t.proc.calls.indexOf(comments[0]!) + 1}`;

    // スレッドの親に「課題 #N に続きの依頼を書きました <コメントへのリンク>」が返る。
    assert.deepEqual(t.slack.posted.at(-1), { channel, threadTs: PARENT, text: `課題 #${N} に続きの依頼を書きました <${commentUrl}>\n\n追記した依頼\n> テストも足して` });

    // 依頼は対応中で、F2 に渡る。そのチャンネルの実行の方法で、続きの依頼のコメントを範囲にした頼み文で頼む。
    assert.equal(t.started.length, 2);
    const request = t.started[1]!;
    assert.equal(request.state, "対応中");
    assert.equal(request.followUpCommentUrl, commentUrl);
    const worker = new Worker(t.deps, t.logger);
    const outcome = await worker.start(workItemFromRequest(request, (r, s) => t.receiver.finish(r, s)));
    const claude = t.proc.calls.filter((c) => c.command === "claude");
    assert.equal(claude.length, 1);
    assert.equal(claude[0]!.options?.cwd, workdir);
    const prompt = mode === "cloud" ? claude[0]!.args[1]! : claude[0]!.options?.input ?? "";
    assert.deepEqual(claude[0]!.args[0], mode === "cloud" ? "--cloud" : "-p");
    assert.ok(prompt.includes(`課題 #${N} に付いた続きの依頼のコメント ${commentUrl} を対応して`), prompt);
    assert.ok(prompt.includes("対応する範囲は、この続きの依頼のコメントだけです。"), prompt);
    assert.ok(prompt.includes(resultMarker(channel, ts)), "続きの依頼の印で頼む");
    assert.equal(outcome, mode === "cloud" ? "セッションを作った" : "結果のコメントがある");
  }
});

test("F4-3: 同じチャンネルの依頼が対応中なら、課題にコメントせず「前の依頼が動いています…」をスレッドに返し、対応を頼まない", async () => {
  const t = await setup();
  await parent(t, false);
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", "1700000101.000001")), "断った");
  assert.equal(t.proc.comments().length, 0);
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0A", threadTs: PARENT, text: REPLIES.refused });
  assert.equal(REPLIES.refused, "前の依頼が動いています。終わってから、もう一度依頼してください");
  assert.equal(t.started.length, 1, "続きの依頼の対応は頼まない");
  assert.equal(requestAt(t, "1700000101.000001").state, "断った");
});

test("F4-4: bot を再起動した後、課題 #N のスレッドで続きを頼むと、課題 #N に続きの依頼のコメントが付く", async () => {
  const file = new MemoryFile();
  const before = await setup({ file });
  await parent(before, false); // 対応中のまま bot が止まる
  assert.ok(file.text?.includes(`"ts": "${PARENT}"`), "課題を立てたスレッドが記録に残る");

  const after = await setup({ file, startedAt: RESTART });
  assert.equal(await after.receiver.handleMention(followUp("<@UBOT> 続き", "1700000300.000001")), "続きの依頼を書いた");
  const comments = after.proc.comments();
  assert.equal(comments.length, 1);
  assert.deepEqual(comments[0]!.args.slice(2, 5), [String(N), "--repo", "o/a"]);
  assert.equal(after.started.length, 1);

  // スレッドの記録を渡さない受付では、再起動の後は課題の無いスレッドになる（陽性対照: 記録が課題を引いている）。
  const without = await setup({ file: null, startedAt: RESTART });
  assert.equal(await without.receiver.handleMention(followUp("<@UBOT> 続き", "1700000300.000001")), "課題の無いスレッド");
});

test("F4-5: 課題 #N のスレッドで許可リストに無い人がメンションすると、何もせず、ログに理由を残す", async () => {
  const t = await setup();
  await parent(t, true);
  const posted = t.slack.posted.length;
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", "1700000101.000001", { user: "U9" })), "許可リストに無い");
  assert.equal(t.slack.posted.length, posted);
  assert.equal(t.proc.comments().length, 0);
  assert.equal(t.started.length, 1);
  assert.ok(t.logs.some((l) => l.includes("許可リストに無い") && l.includes("U9")), t.logs.join("\n"));
});

test("F4-6: 課題 #N のスレッドでメンションだけで本文が空なら、コメントを付けず、「依頼の内容を書いて」と返す", async () => {
  const t = await setup();
  await parent(t, true);
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT>  　", "1700000101.000001")), "依頼文が空");
  assert.equal(t.proc.comments().length, 0);
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0A", threadTs: PARENT, text: REPLIES.empty });
  assert.ok(REPLIES.empty.startsWith("依頼の内容を書いて"));
  assert.equal(t.started.length, 1);
});

test("F4-7: 課題 #N が GitHub で消されていると、失敗したことと次にすることが返り、依頼が `失敗した` になり、対応を頼まない", async () => {
  const t = await setup({
    respond: (call) =>
      isComment(call) ? { code: 1, stdout: "", stderr: "GraphQL: Could not resolve to an issue or pull request with the number of 7. (repository.issue)" } : undefined,
  });
  await parent(t, true);
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", "1700000101.000001")), "続きの依頼を書けなかった");
  assert.equal(requestAt(t, "1700000101.000001").state, "失敗した");
  assert.equal(t.started.length, 1, "対応を頼まない");
  const reply = t.slack.posted.at(-1)!;
  assert.equal(reply.threadTs, PARENT);
  assert.equal(reply.text, REPLIES.followUpFailed(N, `https://github.com/o/a/issues/${N}`));
  assert.ok(reply.text.includes("書けませんでした") && reply.text.includes("spin-slackbot check") && reply.text.includes("課題を確かめて"));
  assert.ok(!reply.text.includes("Could not resolve"), "理由の細部は返さない");
  assert.ok(t.logs.some((l) => l.includes("Could not resolve")), "理由の細部はログに残す");
  assert.equal(t.slack.posted.filter((m) => m.text === reply.text).length, 1, "1 回だけ返す");
});

test("F4-8: 課題 #N のスレッドで同じ発言が 2 回届くと、課題のコメントは 1 件だけ付き、「続きの依頼を書きました」も 1 回だけ返る", async () => {
  const t = await setup();
  await parent(t, true);
  const e = followUp("<@UBOT> 続き", "1700000101.000001");
  assert.equal(await t.receiver.handleMention(e), "続きの依頼を書いた");
  assert.equal(await t.receiver.handleMention({ ...e }), "同じ発言");
  assert.equal(t.proc.comments().length, 1);
  assert.equal(t.slack.posted.filter((m) => m.text.includes("に続きの依頼を書きました")).length, 1);
  assert.equal(t.started.length, 2);
});

test("F4-9: 1 回目に GitHub が応えずコメントを付けられず `失敗した` になった発言がもう一度届くと、課題 #N にコメントが 1 件付き、対応を頼む", async () => {
  let failed = false;
  const t = await setup({
    respond: (call) => {
      if (isComment(call) && !failed) {
        failed = true;
        return { code: 1, stdout: "", stderr: "error connecting to api.github.com" };
      }
      return undefined;
    },
  });
  await parent(t, true);
  const e = followUp("<@UBOT> 続き", "1700000101.000001");
  assert.equal(await t.receiver.handleMention(e), "続きの依頼を書けなかった");
  assert.equal(t.started.length, 1);
  assert.equal(await t.receiver.handleMention({ ...e }), "続きの依頼を書いた");
  assert.equal(t.proc.comments().length, 2, "1 回目は失敗、2 回目でコメントが 1 件付く");
  assert.equal(t.started.length, 2);
  assert.equal(t.started[1]!.ts, e.ts);
  // もう一度届いても、今度は付けない。
  assert.equal(await t.receiver.handleMention({ ...e }), "同じ発言");
  assert.equal(t.proc.comments().length, 2);
});

test("F4-10: bot が止まる 1 分前に課題 #N のスレッドで続きを頼んだ発言が、起動した後に送り直されても、拾わず、コメントを付けない", async () => {
  const file = new MemoryFile();
  const before = await setup({ file });
  await parent(before, false);
  const after = await setup({ file, startedAt: RESTART });
  assert.equal(await after.receiver.handleMention(followUp("<@UBOT> 続き", "1700000140.000000")), "古い発言");
  assert.equal(after.proc.calls.length, 0);
  assert.deepEqual(after.slack.posted, []);
  // 起動した時刻ちょうどの発言は拾う（陽性対照）。
  assert.equal(await after.receiver.handleMention(followUp("<@UBOT> 続き", "1700000200.000000")), "続きの依頼を書いた");
});

test("F4-11: 「続きの依頼を書きました」の返信が失敗しても、対応は頼まれ、送り直さず、結果の返信に課題 #N へのリンクが添えられる", async () => {
  const ts = "1700000101.000001";
  const resultUrl = `https://github.com/o/a/issues/${N}#issuecomment-900`;
  const respond: Respond = (call) =>
    call.command === "gh" && call.args[1] === "view"
      ? { code: 0, stdout: JSON.stringify({ comments: [{ body: `${SUMMARY_MARK}\n- 直した\n${resultMarker("C0A", ts)}`, url: resultUrl }] }), stderr: "" }
      : undefined;
  for (const fail of [true, false]) {
    const t = await setup({ respond });
    await parent(t, true);
    t.slack.failPost = (m) => fail && m.text.includes("に続きの依頼を書きました");
    assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", ts)), "続きの依頼を書いた");
    assert.equal(t.started.length, 2, "対応は頼まれる");
    const request = t.started[1]!;
    assert.equal(request.createdNoticeDelivered, !fail);
    assert.equal(t.slack.failed.length, fail ? 1 : 0, "1 回だけ試し、送り直さない");
    if (fail) assert.ok(t.logs.some((l) => l.includes("スレッドに返せなかった")));
    t.slack.failPost = () => false;

    const returner = new ResultReturner(t.deps, { limitSeconds: 60, secrets: [] }, t.logger);
    assert.equal(await returner.poll(resultItemFromRequest(request, (r, s) => t.receiver.finish(r, s))), "返した");
    const reply = t.slack.posted.at(-1)!;
    assert.equal(reply.threadTs, PARENT, "結果はスレッドの親に返す");
    const link = ` · [課題 #${N}](https://github.com/o/a/issues/${N})`;
    assert.equal(reply.text, `**作業結果** · [GitHub の結果コメント](${resultUrl})${fail ? link : ""}\n\n- 直した`);
    assert.equal(t.slack.posted.filter((m) => m.text.includes("に続きの依頼を書きました")).length, fail ? 0 : 1);
  }
});

test("F4-12: 続きの依頼 2 と 3 が逆の順（3 が先）で届くと、先に届いた 3 だけが課題 #N にコメントされて対応を頼まれ、2 は断られる", async () => {
  const gate = deferred<void>();
  const t = await setup({
    respond: async (call) => {
      if (isComment(call)) await gate.promise;
      return undefined;
    },
  });
  await parent(t, true);
  const three = followUp("<@UBOT> 3 件目", "1700000103.000001");
  const two = followUp("<@UBOT> 2 件目", "1700000102.000001");
  const all = Promise.all([t.receiver.handleMention(three), t.receiver.handleMention(two)]);
  gate.resolve();
  assert.deepEqual(await all, ["続きの依頼を書いた", "断った"]);
  const comments = t.proc.comments();
  assert.equal(comments.length, 1);
  assert.ok(comments[0]!.options?.input?.startsWith(" 3 件目\n"));
  assert.equal(t.started.length, 2);
  assert.equal(t.started[1]!.ts, three.ts);
  assert.deepEqual(t.slack.posted.filter((m) => m.text === REPLIES.refused), [{ channel: "C0A", threadTs: PARENT, text: REPLIES.refused }]);
});

test("F4-13: 依頼文が GitHub の課題のコメントの上限を超えると、コメントが付かず、失敗したことと次にすることが返り、対応を頼まない", async () => {
  const t = await setup({
    respond: (call) =>
      isComment(call) && (call.options?.input ?? "").length > 65536
        ? { code: 1, stdout: "", stderr: "GraphQL: Body is too long (maximum is 65536 characters) (addComment)" }
        : undefined,
  });
  await parent(t, true);
  assert.equal(await t.receiver.handleMention(followUp(`<@UBOT> ${"あ".repeat(70000)}`, "1700000101.000001")), "続きの依頼を書けなかった");
  assert.equal(t.proc.comments().length, 1, "bot は長さを比べずに gh に渡し、GitHub が拒む");
  assert.equal(t.proc.calls.filter((c) => c.command === "gh" && c.args[1] === "comment" && (c.options?.input ?? "").length <= 65536).length, 0, "課題に失敗の文も書かない");
  assert.equal(t.slack.posted.at(-1)!.text, REPLIES.followUpFailed(N, `https://github.com/o/a/issues/${N}`));
  assert.equal(t.started.length, 1);
  assert.equal(requestAt(t, "1700000101.000001").state, "失敗した");
});

test("F4-14: クラウドの形が立てた課題 #N のスレッドで PC の形の bot にメンションすると、課題にコメントを付けず、「課題の無いスレッド」が返る", async () => {
  // この bot（PC の形）の記録には、自分が立てた課題のスレッドだけがある。クラウドの形が立てた課題のスレッド 1700000150.000001 は無い。
  const file = new MemoryFile();
  const before = await setup({ file });
  await parent(before, true);
  const t = await setup({ file, startedAt: RESTART });
  const cloudThread = "1700000150.000001";
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> 続き", { ts: "1700000300.000001", threadTs: cloudThread })), "課題の無いスレッド");
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.posted, [{ channel: "C0A", threadTs: cloudThread, text: REPLIES.noIssueThread }]);
  assert.equal(REPLIES.noIssueThread, "スレッドの外で依頼してください");
});

test("F4-15: 「@Claude にも見せて」と続きを頼むと、続きの依頼のコメントの `@Claude` が作業を起動しない形で書かれる", async () => {
  const t = await setup();
  await parent(t, true);
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> README を直して @Claude にも見せて", "1700000101.000001")), "続きの依頼を書いた");
  const body = t.proc.comments()[0]!.options?.input ?? "";
  assert.ok(body.startsWith(" README を直して @ Claude にも見せて\n"), JSON.stringify(body));
  assert.doesNotMatch(body, /@claude/i, "大文字小文字を問わず @claude の綴りが残らない");
});

test("F4-16: 断った続きの依頼 2 を Slack が送り直しても（対応中・終わった後）、「断った」は 2 回目を返さず、コメントせず、頼まず、ログに 1 行残る", async () => {
  const t = await setup();
  const first = await parent(t, false);
  const two = followUp("<@UBOT> 2 件目", "1700000102.000001");
  assert.equal(await t.receiver.handleMention(two), "断った");
  const before = t.logs.length;
  assert.equal(await t.receiver.handleMention({ ...two }), "同じ発言");
  assert.equal(t.logs.length, before + 1);
  t.receiver.finish(first, "結果を返した");
  assert.equal(t.receiver.busy("C0A"), false);
  assert.equal(await t.receiver.handleMention({ ...two }), "同じ発言");
  assert.equal(t.logs.length, before + 2);
  assert.ok(t.logs.slice(before).every((l) => l.includes("同じ発言")));
  assert.equal(t.slack.posted.filter((m) => m.text === REPLIES.refused).length, 1);
  assert.equal(t.proc.comments().length, 0);
  assert.equal(t.started.length, 1);
});

test("スレッドの記録: 設定のフォルダの threads.json に置き、JSON の配列でない記録は空で始めてログに残し、上書きしない（前の記録を消さない）", async () => {
  assert.equal(threadsPath("/home/u/.config/slackbot"), "/home/u/.config/slackbot/threads.json");
  const good = JSON.stringify([{ channel: "C0A", ts: PARENT, repo: "o/a", issue: { number: N, url: `https://github.com/o/a/issues/${N}` } }]);
  for (const text of ["{", "", `${good.slice(0, -3)}`, `${good.slice(0, -1)},]`, JSON.stringify({ channel: "C0A" })]) {
    const file = new MemoryFile();
    file.text = text;
    const logs: string[] = [];
    const index = await ThreadIndex.open(file, { log: (l) => logs.push(l) });
    assert.equal(index.find("C0A", PARENT), undefined);
    assert.equal(logs.length, 1);
    assert.match(logs[0]!, /空の記録で始め、この起動のあいだは書かない/);
    await index.remember({ channel: "C0B", ts: "1700000500.000001", repo: "o/b", issue: { number: 8, url: "https://github.com/o/b/issues/8" } });
    assert.equal(file.text, text, "読めなかった記録を上書きしない");
  }
});

test("スレッドの記録: 形の違う記録が混ざっていても、正しい記録は残り、新しく足しても消えない", async () => {
  const good = { channel: "C0A", ts: PARENT, repo: "o/a", issue: { number: N, url: `https://github.com/o/a/issues/${N}` } };
  const file = new MemoryFile();
  file.text = JSON.stringify([{ channel: "C0A" }, good]);
  const logs: string[] = [];
  const index = await ThreadIndex.open(file, { log: (l) => logs.push(l) });
  assert.deepEqual(index.find("C0A", PARENT), good);
  assert.ok(logs.some((l) => l.includes("形の違う 1 件")), logs.join("\n"));
  await index.remember({ channel: "C0B", ts: "1700000500.000001", repo: "o/b", issue: { number: 8, url: "https://github.com/o/b/issues/8" } });
  const saved = JSON.parse(file.text ?? "[]") as unknown[];
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0], good, "前に立てた課題のスレッドを消さない");
});

test("スレッドの記録: 記録のファイルを読めなかった起動では、新しい記録で上書きしない（前の記録を消さない）", async () => {
  const file = new MemoryFile();
  file.text = "前の記録";
  file.read = async () => {
    throw new Error("EMFILE: too many open files");
  };
  const logs: string[] = [];
  const index = await ThreadIndex.open(file, { log: (l) => logs.push(l) });
  assert.ok(logs.some((l) => l.includes("この起動のあいだは書かない")), logs.join("\n"));
  await index.remember({ channel: "C0A", ts: PARENT, repo: "o/a", issue: { number: N, url: `https://github.com/o/a/issues/${N}` } });
  assert.equal(file.text, "前の記録", "ファイルに書かない");
  assert.equal(index.find("C0A", PARENT)?.issue.number, N, "同じ起動ではメモリから引ける");
});

test("F7-11: 止まっていない claude -p の実行があるチャンネルでは、別の課題のスレッドの続きの依頼も課題にコメントされず、「前の実行が止まっていない」の文で断られる", async () => {
  // 断る理由の口は src/limit.ts の Limiter.refusal が答える。ここでは「止められなかった」ときの答えを返す口で差し替える。
  const notStopped = NOT_STOPPED_REPLY;
  let stuck = false;
  const t = await setup({ refusal: (channel) => (stuck && channel.id === "C0A" ? notStopped : undefined) });
  await parent(t, true);
  stuck = true;
  const three = followUp("<@UBOT> 続き", "1700000103.000001");
  assert.equal(await t.receiver.handleMention(three), "断った");
  assert.equal(t.proc.comments().length, 0, "課題にコメントしない");
  assert.deepEqual(t.slack.posted.at(-1), { channel: "C0A", threadTs: PARENT, text: notStopped });
  assert.equal(t.started.length, 1);
  assert.equal(requestAt(t, three.ts).state, "断った");
  // 送り直しには何も書かない。実行が止まった後でも、断った続きの依頼は動かない。
  stuck = false;
  assert.equal(await t.receiver.handleMention({ ...three }), "同じ発言");
  assert.equal(t.proc.comments().length, 0);
  // 実行が止まった後の新しい続きの依頼は受け付ける（陽性対照）。
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", "1700000104.000001")), "続きの依頼を書いた");
});

test("スレッドの記録: 書けなくても受付は続け、ログに残す", async () => {
  const file = new MemoryFile();
  file.write = async () => {
    throw new Error("EACCES: permission denied");
  };
  const t = await setup({ file });
  await parent(t, true);
  assert.ok(t.logs.some((l) => l.includes("記録のファイルに書けなかった")), t.logs.join("\n"));
  // 同じ起動では、メモリの中の依頼で課題を引く。
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", "1700000101.000001")), "続きの依頼を書いた");
});

test("スレッドの記録: 課題を立てた後に作業のリポジトリを書き換えたチャンネルでは、再起動の後の続きの依頼を課題の無いスレッドとして返す（Q-D-051 の推奨 A）", async () => {
  const file = new MemoryFile();
  file.text = JSON.stringify([{ channel: "C0A", ts: PARENT, repo: "o/old", issue: { number: N, url: `https://github.com/o/old/issues/${N}` } }]);
  const t = await setup({ file, startedAt: RESTART });
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> 続き", "1700000300.000001")), "課題の無いスレッド");
  assert.equal(t.proc.calls.length, 0);
  // 同じリポジトリなら引ける（陽性対照）。
  const same = new MemoryFile();
  same.text = JSON.stringify([{ channel: "c0a", ts: PARENT, repo: "O/A", issue: { number: N, url: `https://github.com/o/a/issues/${N}` } }]);
  const u = await setup({ file: same, startedAt: RESTART });
  assert.equal(await u.receiver.handleMention(followUp("<@UBOT> 続き", "1700000300.000001")), "続きの依頼を書いた");
});

test("F4-22: API 接続モードでは、続きの依頼のコメントに、続きを頼んだ人の表示名とメンバー ID を書く", async () => {
  const t = await setup({ settings: { ...SETTINGS, allowedUsers: ["U1", "U2"], recordRequester: true } });
  t.slack.user = (user) => ({ id: user, profile: { display_name: `name-${user}` } });
  await parent(t, true);
  assert.equal(await t.receiver.handleMention(followUp("<@UBOT> テストも足して", "1700000101.000001", { user: "U2" })), "続きの依頼を書いた");
  assert.equal(t.proc.comments()[0]!.options?.input, " テストも足して\n\n依頼者: `name-U2`（U2）\n\nSlack の発言: https://example.slack.com/archives/C0A/p1700000101000001\n");
});

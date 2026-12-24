// F1 依頼を受け付ける（docs/v1/spec/request.md の F1 のテストケース）。Slack・GitHub は偽物の口で差し替える。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REPLIES,
  Receiver,
  TITLE_LIMIT,
  TITLE_PREFIX,
  issueTitle,
  requestText,
  stripSendFooter,
  type AcceptSettings,
  type AcceptedRequest,
  type MentionEvent,
} from "../src/accept.js";
import { createClaude, createGitHub, type Deps, type ProcessRunner, type RunOptions, type RunResult } from "../src/deps.js";
import { FakeClock, FakeSlack } from "./fakes.js";

/** 起動の検査を通った時刻: 1700000000.123 秒。 */
const START = new Date(1700000000123);
const AFTER = "1700000100.000100";

const SETTINGS: AcceptSettings = {
  botUserId: "UBOT",
  allowedUsers: ["U1"],
  channels: [
    { id: "C0A", repo: "o/a", mode: "cloud", workdir: "/w/a" },
    { id: "C0B", repo: "o/b", mode: "local", workdir: "/w/b" },
  ],
};

interface GhCall {
  args: readonly string[];
  options: RunOptions | undefined;
}

/** gh の呼び出しを受ける偽物。respond は非同期でもよい（遅い・止まる課題の作成を作る）。 */
class GhRunner implements ProcessRunner {
  readonly calls: GhCall[] = [];
  private n = 0;
  constructor(private readonly respond?: (call: GhCall, n: number) => RunResult | Promise<RunResult>) {}
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    assert.equal(command, "gh");
    const call = { args: [...args], options };
    this.calls.push(call);
    this.n += 1;
    if (this.respond) return this.respond(call, this.n);
    return created(call, this.n);
  }
}

function repoOf(call: GhCall): string {
  return call.args[call.args.indexOf("--repo") + 1] ?? "";
}

function titleOf(call: GhCall): string {
  return call.args[call.args.indexOf("--title") + 1] ?? "";
}

function bodyOf(call: GhCall): string {
  return call.options?.input ?? "";
}

function created(call: GhCall, n: number): RunResult {
  if (call.args[1] === "comment") {
    // 続きの依頼のコメント（F4）: gh issue comment はコメントの URL を返す。
    return { code: 0, stdout: `https://github.com/${repoOf(call)}/issues/${call.args[2]}#issuecomment-${n}\n`, stderr: "" };
  }
  return { code: 0, stdout: `https://github.com/${repoOf(call)}/issues/${n}\n`, stderr: "" };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function setup(respond?: (call: GhCall, n: number) => RunResult | Promise<RunResult>, settings: AcceptSettings = SETTINGS) {
  const proc = new GhRunner(respond);
  const slack = new FakeSlack();
  const clock = new FakeClock(new Date(START.getTime() + 1000));
  const deps: Deps = { clock, proc, slack, github: createGitHub(proc), claude: createClaude(proc) };
  const logs: string[] = [];
  const started: AcceptedRequest[] = [];
  const receiver = new Receiver(deps, settings, START, { log: (line) => logs.push(line) }, {
    startWork: (r) => {
      started.push(r);
    },
  });
  return { receiver, proc, slack, clock, logs, started };
}

function mention(text: string, over: Partial<MentionEvent> = {}): MentionEvent {
  return { channel: "C0A", user: "U1", text, ts: AFTER, ...over };
}

test("F1-1: チャンネルが設定に無ければ、Slack に何も返さず、課題も立てず、ログに理由を残す", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { channel: "C0ZZ" })), "チャンネルが設定に無い");
  assert.deepEqual(t.slack.posted, []);
  assert.equal(t.proc.calls.length, 0);
  assert.equal(t.started.length, 0);
  assert.ok(t.logs.some((l) => l.includes("チャンネルが設定に無い") && l.includes("C0ZZ")), t.logs.join("\n"));
});

test("F1-2: 許可リストに無い人なら、Slack に何も返さず、課題も立てず、ログに理由を残す", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { user: "U9" })), "許可リストに無い");
  assert.deepEqual(t.slack.posted, []);
  assert.equal(t.proc.calls.length, 0);
  assert.ok(t.logs.some((l) => l.includes("許可リストに無い") && l.includes("U9")), t.logs.join("\n"));
});

test("F1-3: cloud のチャンネルで依頼すると、課題が 1 件立ち、題・本文（依頼文とスレッドへのリンク）・「課題 #N を作りました」とリンクが返る", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を立てた");
  assert.equal(t.proc.calls.length, 1);
  const call = t.proc.calls[0]!;
  assert.deepEqual(call.args.slice(0, 2), ["issue", "create"]);
  assert.equal(repoOf(call), "o/a");
  assert.equal(titleOf(call), "Slack からの依頼: README を直して");
  assert.ok(bodyOf(call).includes("README を直して"));
  assert.ok(bodyOf(call).includes(`https://example.slack.com/archives/C0A/p${AFTER.replace(".", "")}`), bodyOf(call));
  assert.deepEqual(t.slack.posted, [
    { channel: "C0A", threadTs: AFTER, text: "課題 #1 を作りました <https://github.com/o/a/issues/1>" },
  ]);
  assert.equal(t.started.length, 1);
  assert.equal(t.started[0]!.channel.mode, "cloud");
});

test("F1-4: local のチャンネルで依頼すると、課題が 1 件立ち、リンクが返り、作業フォルダで対応を頼む口（F2）に渡る", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { channel: "C0B" })), "課題を立てた");
  assert.equal(t.proc.calls.length, 1);
  assert.equal(repoOf(t.proc.calls[0]!), "o/b");
  assert.equal(t.slack.posted.length, 1);
  assert.match(t.slack.posted[0]!.text, /^課題 #1 を作りました <https:\/\/github\.com\/o\/b\/issues\/1>$/);
  assert.equal(t.started.length, 1);
  const r = t.started[0]!;
  assert.equal(r.channel.mode, "local");
  assert.equal(r.channel.workdir, "/w/b");
  assert.equal(r.issue?.number, 1);
  assert.equal(r.state, "対応中");
});

test("F1-5: メンションだけで本文が空なら、課題を立てず「依頼の内容を書いて、もう一度メンションしてください」と返す", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT>")), "依頼文が空");
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.posted, [{ channel: "C0A", threadTs: AFTER, text: "依頼の内容を書いて、もう一度メンションしてください" }]);
  assert.equal(t.receiver.requests().length, 0);
});

test("F1-6: 同じ発言が 2 回届いても、課題は 1 件だけ立ち、「課題 #N を作りました」も 1 回だけ返る", async () => {
  const t = setup();
  const e = mention("<@UBOT> README を直して");
  // 1 回目の処理中に 2 回目が届き、終わった後に 3 回目が届く。
  const outcomes = await Promise.all([t.receiver.handleMention(e), t.receiver.handleMention({ ...e })]);
  outcomes.push(await t.receiver.handleMention({ ...e }));
  assert.deepEqual(outcomes, ["課題を立てた", "同じ発言", "同じ発言"]);
  assert.equal(t.proc.calls.length, 1);
  assert.equal(t.slack.posted.filter((m) => m.text.startsWith("課題 #")).length, 1);
  assert.equal(t.slack.posted.length, 1);
  assert.equal(t.started.length, 1);
});

test("F1-7: GitHub が課題の作成を拒むと、失敗と次にすることが 1 回返り、頼まず、`失敗した` になり、返信にパス・トークンが出ない", async () => {
  const t = setup(() => ({
    code: 1,
    stdout: "",
    stderr: "HTTP 422: Validation Failed (https://api.github.com/repos/o/a/issues)\ntoken ghp_abcdefABCDEF0123456789 /Users/someone/work/a",
  }));
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を作れなかった");
  assert.equal(t.slack.posted.length, 1);
  const reply = t.slack.posted[0]!;
  assert.equal(reply.text, REPLIES.createFailed);
  assert.ok(reply.text.includes("spin-slackbot check"), "次にすることを案内する");
  assert.doesNotMatch(reply.text, /\/Users|\/home|ghp_|xox[bpa]-|token/i);
  assert.equal(t.started.length, 0);
  assert.equal(t.receiver.requests()[0]!.state, "失敗した");
  assert.ok(t.logs.some((l) => l.includes("HTTP 422")), "理由の細部はログにだけ残す");
});

test("F1-8: 他の bot（許可リストに無い）がメンションしても反応しない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { user: "UOTHERBOT" })), "許可リストに無い");
  assert.deepEqual(t.slack.posted, []);
  assert.equal(t.proc.calls.length, 0);
});

test("F1-9: 1 回目に GitHub が応えず `失敗した` になった発言がもう一度届くと、課題が 1 件立ち、対応を頼む", async () => {
  const t = setup((call, n) => (n === 1 ? { code: 1, stdout: "", stderr: "error connecting to api.github.com" } : created(call, n)));
  const e = mention("<@UBOT> README を直して");
  assert.equal(await t.receiver.handleMention(e), "課題を作れなかった");
  assert.equal(await t.receiver.handleMention({ ...e }), "課題を立てた");
  assert.equal(t.proc.calls.length, 2);
  assert.equal(t.started.length, 1);
  assert.equal(t.started[0]!.issue?.number, 2);
  // もう一度届いても、今度は立てない。
  assert.equal(await t.receiver.handleMention({ ...e }), "同じ発言");
  assert.equal(t.proc.calls.length, 2);
});

test("F1-10: 課題を立てた後に Slack への返信が失敗しても、対応は頼まれ、「課題 #N を作りました」は送り直さず、届いていないことが依頼に残る", async () => {
  const t = setup();
  t.slack.failPost = (m) => m.text.startsWith("課題 #");
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を立てた");
  assert.equal(t.slack.failed.length, 1, "1 回だけ試す");
  assert.equal(t.slack.posted.length, 0, "送り直さない");
  assert.equal(t.started.length, 1);
  assert.equal(t.started[0]!.createdNoticeDelivered, false);
  assert.equal(t.started[0]!.issue?.url, "https://github.com/o/a/issues/1");
  assert.ok(t.logs.some((l) => l.includes("スレッドに返せなかった")));
  // 返信が届いたときは届いたと残る（陽性対照）。
  const u = setup();
  await u.receiver.handleMention(mention("<@UBOT> README を直して"));
  assert.equal(u.started[0]!.createdNoticeDelivered, true);
});

test("F1-11: 依頼文が GitHub の課題の本文の上限を超えると、課題は立たず、失敗したことと次にすることが返る", async () => {
  const t = setup((call) =>
    bodyOf(call).length > 65536
      ? { code: 1, stdout: "", stderr: "GraphQL: Body is too long (maximum is 65536 characters) (createIssue)" }
      : created(call, 1),
  );
  assert.equal(await t.receiver.handleMention(mention(`<@UBOT> ${"あ".repeat(70000)}`)), "課題を作れなかった");
  assert.equal(t.proc.calls.length, 1, "bot は長さを比べずに gh に渡す");
  assert.deepEqual(t.slack.posted.map((m) => m.text), [REPLIES.createFailed]);
  assert.equal(t.started.length, 0);
});

test("F1-12: 課題の無いスレッドの中でメンションすると、課題を立てず、そのスレッドに「スレッドの外で依頼してください」と返す", async () => {
  const t = setup();
  const outcome = await t.receiver.handleMention(mention("<@UBOT> これも直して", { ts: "1700000200.000001", threadTs: "1700000150.000001" }));
  assert.equal(outcome, "課題の無いスレッド");
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.posted, [{ channel: "C0A", threadTs: "1700000150.000001", text: "スレッドの外で依頼してください" }]);
  assert.equal(t.started.length, 0);
});

test("F1-14: gh にログインしていないと、失敗したことと次にすることが返り、ログに理由が残る", async () => {
  const t = setup(() => ({ code: 4, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login" }));
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を作れなかった");
  assert.deepEqual(t.slack.posted.map((m) => m.text), [REPLIES.createFailed]);
  assert.ok(t.logs.some((l) => l.includes("gh auth login")), t.logs.join("\n"));
  assert.equal(t.started.length, 0);
});

test("F1-15: メンションの後に改行し、2 行目に「README を直して」と書くと、課題の題が「Slack からの依頼: README を直して」になる", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("<@UBOT>\nREADME を直して"));
  assert.equal(titleOf(t.proc.calls[0]!), "Slack からの依頼: README を直して");
});

test("F1-36: 断った発言を Slack が送り直しても（動いている間・終わった後）、「断った」は 2 回目を返さず、課題も立てず、ログに 1 行残る", async () => {
  const t = setup();
  const first = mention("<@UBOT> 1 件目", { ts: "1700000100.000001" });
  const second = mention("<@UBOT> 2 件目", { ts: "1700000100.000002" });
  assert.equal(await t.receiver.handleMention(first), "課題を立てた");
  assert.equal(await t.receiver.handleMention(second), "断った");
  const before = t.logs.length;
  // 動いている間の送り直し。
  assert.equal(await t.receiver.handleMention({ ...second }), "同じ発言");
  assert.equal(t.logs.length, before + 1);
  // 1 件目が終わった後の送り直し。
  t.receiver.finish(t.started[0]!, "結果を返した");
  assert.equal(t.receiver.busy("C0A"), false);
  assert.equal(await t.receiver.handleMention({ ...second }), "同じ発言");
  assert.equal(t.logs.length, before + 2);
  assert.ok(t.logs.slice(before).every((l) => l.includes("同じ発言")));
  assert.equal(t.slack.posted.filter((m) => m.text === REPLIES.refused).length, 1);
  assert.equal(t.proc.calls.length, 1);
});

test("F1-17: bot が止まる 1 分前の発言が、起動した後に送り直されても、拾わず、課題を立てない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { ts: "1700000000.000000" })), "古い発言");
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { ts: "1699999940.123000" })), "古い発言");
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.posted, []);
});

test("F1-18: チャンネル A に 2 件、B に 1 件が同時に届くと、B と A の先の 1 件に課題が立ち、A の後の 1 件は「断った」が返る", async () => {
  const gate = deferred<void>();
  const t = setup(async (call, n) => {
    await gate.promise;
    return created(call, n);
  });
  const a1 = mention("<@UBOT> A の 1", { ts: "1700000100.000001" });
  const a2 = mention("<@UBOT> A の 2", { ts: "1700000100.000002" });
  const b1 = mention("<@UBOT> B の 1", { channel: "C0B", ts: "1700000100.000003" });
  const all = Promise.all([a1, a2, b1].map((e) => t.receiver.handleMention(e)));
  gate.resolve();
  assert.deepEqual(await all, ["課題を立てた", "断った", "課題を立てた"]);
  assert.deepEqual(t.proc.calls.map(repoOf).sort(), ["o/a", "o/b"]);
  assert.deepEqual(t.slack.posted.filter((m) => m.text === REPLIES.refused), [{ channel: "C0A", threadTs: a2.ts, text: REPLIES.refused }]);
});

test("F1-19: 発言の時刻がちょうど起動した時刻なら、受け付けて課題を立てる", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { ts: "1700000000.123000" })), "課題を立てた");
  assert.equal(t.proc.calls.length, 1);
});

test("F1-20: 起動の検査を通った時刻が 1700000000.123 秒で、発言の時刻が 1700000000.122999 なら、拾わず、課題を立てない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { ts: "1700000000.122999" })), "古い発言");
  assert.equal(t.proc.calls.length, 0);
});

test("F1-21: 起動した後に Slack とつなぎ直しても、つなぎ直す前の T より後の発言は受け付けて課題を立てる", async () => {
  const t = setup();
  // つなぎ直した時刻まで時計を進める。起動した時刻は変わらない。
  await t.clock.sleep(60 * 60 * 1000);
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { ts: "1700000000.500000" })), "課題を立てた");
  assert.equal(t.proc.calls.length, 1);
});

const PREFIX_LEN = Array.from(TITLE_PREFIX).length;

test("F1-22: 「Slack からの依頼: 」を含めて題がちょうど 256 文字になる依頼は、題を切らずに課題が立つ", async () => {
  const t = setup();
  const line = "あ".repeat(TITLE_LIMIT - PREFIX_LEN);
  await t.receiver.handleMention(mention(`<@UBOT> ${line}`));
  const title = titleOf(t.proc.calls[0]!);
  assert.equal(Array.from(title).length, 256);
  assert.equal(title, `${TITLE_PREFIX}${line}`);
});

test("F1-23: 題が 257 文字になる依頼は、末尾の 1 文字が切られて 256 文字になり、本文には依頼文の全文がある", async () => {
  const t = setup();
  const line = `${"あ".repeat(TITLE_LIMIT - PREFIX_LEN)}ん`;
  await t.receiver.handleMention(mention(`<@UBOT> ${line}`));
  const call = t.proc.calls[0]!;
  assert.equal(titleOf(call), `${TITLE_PREFIX}${"あ".repeat(TITLE_LIMIT - PREFIX_LEN)}`);
  assert.equal(Array.from(titleOf(call)).length, 256);
  assert.ok(bodyOf(call).includes(line), "本文は全文");
});

test("F1-23: P1: 題の長さは、任意の長さとサロゲートペアの依頼で、コードポイントで 256 以下・256 以下なら切らず・超えたら先頭 256 文字", () => {
  const units = ["a", "あ", "😀", "\u{20BB7}", "é"];
  for (const unit of units) {
    for (let n = 0; n <= 300; n += 1) {
      const line = unit.repeat(n);
      const full = `${TITLE_PREFIX}${line}`;
      const fullChars = Array.from(full);
      const title = issueTitle(line);
      const chars = Array.from(title);
      assert.ok(chars.length <= TITLE_LIMIT, `${unit}×${n}`);
      if (fullChars.length <= TITLE_LIMIT) assert.equal(title, full, `${unit}×${n} は切らない`);
      else assert.equal(title, fullChars.slice(0, TITLE_LIMIT).join(""), `${unit}×${n} は先頭 256 文字`);
      assert.ok(!/[\uD800-\uDBFF]$/.test(title), "サロゲートペアの片方で終わらない");
    }
  }
});

test("F1-24: Slack が `&lt;`・`&amp;` に置き換えた本文は戻し、他の人へのメンションは変えずに課題の本文に書く", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("<@UBOT> a &lt; b &amp;&amp; <@U012ABCDEF> に確認"));
  const body = bodyOf(t.proc.calls[0]!);
  assert.ok(body.includes("a < b && <@U012ABCDEF> に確認"), body);
  assert.doesNotMatch(body, /&lt;|&amp;/);
  // 置き換えは 1 回だけ（`&amp;lt;` は `&lt;` に戻る）。
  assert.equal(requestText("x &amp;lt; y &gt; z", "UBOT"), "x &lt; y > z");
});

test("F1-25: 依頼 1 の課題の作成に時間がかかる間に依頼 2 が届くと、依頼 2 は課題を立てずに `断った` で終わり、決めた文が返り、依頼 1 は `対応中` になる", async () => {
  const gate = deferred<void>();
  const t = setup(async (call, n) => {
    await gate.promise;
    return created(call, n);
  });
  const p1 = t.receiver.handleMention(mention("<@UBOT> 1 件目", { ts: "1700000100.000001" }));
  assert.equal(t.receiver.requests()[0]!.state, "受け付けた");
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> 2 件目", { ts: "1700000101.000001" })), "断った");
  gate.resolve();
  assert.equal(await p1, "課題を立てた");
  const [r1, r2] = t.receiver.requests();
  assert.equal(r2!.state, "断った");
  assert.equal(r1!.state, "対応中");
  assert.equal(t.proc.calls.length, 1);
  assert.deepEqual(t.slack.posted.find((m) => m.threadTs === "1700000101.000001"), {
    channel: "C0A",
    threadTs: "1700000101.000001",
    text: "前の依頼が動いています。終わってから、もう一度依頼してください",
  });
});

test("F1-26: 依頼 1 の課題の作成が失敗して `失敗した` で終わった後の依頼 2 は、断られずに課題が立ち、`対応中` に進む", async () => {
  const t = setup((call, n) => (n === 1 ? { code: 1, stdout: "", stderr: "HTTP 502" } : created(call, n)));
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> 1 件目", { ts: "1700000100.000001" })), "課題を作れなかった");
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> 2 件目", { ts: "1700000101.000001" })), "課題を立てた");
  const [r1, r2] = t.receiver.requests();
  assert.equal(r1!.state, "失敗した");
  assert.equal(r2!.state, "対応中");
  assert.equal(t.started.length, 1);
});

test("F1-27: 最初の行の前後に空白がある依頼は、題が「Slack からの依頼: README を直して」になる", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("<@UBOT>   README を直して  　"));
  assert.equal(titleOf(t.proc.calls[0]!), "Slack からの依頼: README を直して");
});

test("F1-28: 依頼 1 の課題が立つ前に、依頼 1 のスレッドでメンションすると、課題にコメントせず「スレッドの外で依頼してください」と返す", async () => {
  const gate = deferred<void>();
  const t = setup(async (call, n) => {
    await gate.promise;
    return created(call, n);
  });
  const p1 = t.receiver.handleMention(mention("<@UBOT> 1 件目", { ts: "1700000100.000001" }));
  const outcome = await t.receiver.handleMention(mention("<@UBOT> 続き", { ts: "1700000101.000001", threadTs: "1700000100.000001" }));
  assert.equal(outcome, "課題の無いスレッド");
  assert.deepEqual(t.slack.posted, [{ channel: "C0A", threadTs: "1700000100.000001", text: "スレッドの外で依頼してください" }]);
  gate.resolve();
  await p1;
  assert.equal(t.proc.calls.length, 1, "課題は 1 件、コメントは無い");
  assert.deepEqual(t.proc.calls[0]!.args.slice(0, 2), ["issue", "create"]);
  // 課題が立った後のメンションは続きの依頼（F4）として課題にコメントする（陽性対照）。1 件目が対応中なので断られ、コメントは付かない。
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> 続き", { ts: "1700000102.000001", threadTs: "1700000100.000001" })), "断った");
  assert.equal(t.proc.calls.length, 1);
  t.receiver.finish(t.started[0]!, "結果を返した");
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> 続き", { ts: "1700000103.000001", threadTs: "1700000100.000001" })), "続きの依頼を書いた");
  assert.deepEqual(t.proc.calls[1]!.args.slice(0, 2), ["issue", "comment"]);
});

test("F1-29: 本文の途中の bot へのメンションは、メンションの文字列だけ除き、前後の空白 2 つは残る", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("README を直して <@UBOT> 急ぎで"));
  const body = bodyOf(t.proc.calls[0]!);
  assert.ok(body.startsWith("## 依頼内容\n\nREADME を直して  急ぎで\n"), JSON.stringify(body));
});

test("F1-30: 本文が全角空白（U+3000）だけの依頼は、課題を立てず「依頼文が空」を返す", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT>　　")), "依頼文が空");
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.posted.map((m) => m.text), [REPLIES.empty]);
  // 幅の無い文字（U+200B・U+FEFF）は空白に含めない（陽性対照）。
  const u = setup();
  assert.equal(await u.receiver.handleMention(mention("<@UBOT>​")), "課題を立てた");
  const v = setup();
  assert.equal(await v.receiver.handleMention(mention("<@UBOT>﻿")), "課題を立てた");
});

test("F1-35: 課題の無いスレッドで、メンションだけで本文が空の発言は、「課題の無いスレッド」だけが返り、「依頼文が空」は返らない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT>", { ts: "1700000200.000001", threadTs: "1700000150.000001" })), "課題の無いスレッド");
  assert.deepEqual(t.slack.posted.map((m) => m.text), [REPLIES.noIssueThread]);
});

test("F1-37: 返信が失敗しても、本文が空の発言には課題を立てず、「依頼文が空」は送り直さず、ログに残る", async () => {
  const t = setup();
  t.slack.failPost = () => true;
  assert.equal(await t.receiver.handleMention(mention("<@UBOT>  ")), "依頼文が空");
  assert.equal(t.proc.calls.length, 0);
  assert.deepEqual(t.slack.failed.map((m) => m.text), [REPLIES.empty]);
  assert.deepEqual(t.slack.posted, []);
  assert.ok(t.logs.some((l) => l.includes("スレッドに返せなかった")), t.logs.join("\n"));
});

test("F1-38: 「依頼文が空」を返した発言を Slack が送り直しても、2 回目は返さず、課題も立てず、ログに 1 行残る", async () => {
  const t = setup();
  const empty = mention("<@UBOT>");
  assert.equal(await t.receiver.handleMention(empty), "依頼文が空");
  const before = t.logs.length;
  assert.equal(await t.receiver.handleMention({ ...empty }), "同じ発言");
  assert.equal(t.logs.length, before + 1);
  assert.ok(t.logs[before]!.includes("同じ発言"));
  assert.equal(t.slack.posted.filter((m) => m.text === REPLIES.empty).length, 1);
  assert.equal(t.proc.calls.length, 0);
});

test("F1-39: 「課題の無いスレッド」を返した発言を Slack が送り直しても、2 回目は返さず、課題も立てず、ログに 1 行残る", async () => {
  const t = setup();
  const inThread = mention("<@UBOT> README を直して", { ts: "1700000200.000001", threadTs: "1700000150.000001" });
  assert.equal(await t.receiver.handleMention(inThread), "課題の無いスレッド");
  const before = t.logs.length;
  assert.equal(await t.receiver.handleMention({ ...inThread }), "同じ発言");
  assert.equal(t.logs.length, before + 1);
  assert.ok(t.logs[before]!.includes("同じ発言"));
  assert.equal(t.slack.posted.filter((m) => m.text === REPLIES.noIssueThread).length, 1);
  assert.equal(t.proc.calls.length, 0);
});

test("F1-31: 依頼文の `@claude` は、課題の本文で作業を起動しない形（`@ claude`）で書かれる", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("<@UBOT> README を直して @claude にも見せて"));
  const call = t.proc.calls[0]!;
  assert.ok(bodyOf(call).includes("README を直して @ claude にも見せて"), bodyOf(call));
  assert.doesNotMatch(bodyOf(call), /@claude/i);
  assert.doesNotMatch(titleOf(call), /@claude/i);
});

test("F1-32: `@Claude!`・`(@CLAUDE)`・`@claudebot` は `@ Claude!`・`(@ CLAUDE)`・`@ claudebot` と書かれ、大文字小文字を問わず `@claude` の綴りが残らない", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("<@UBOT> README を直して @Claude! と (@CLAUDE) と @claudebot にも見せて"));
  const body = bodyOf(t.proc.calls[0]!);
  assert.ok(body.includes("README を直して @ Claude! と (@ CLAUDE) と @ claudebot にも見せて"), body);
  assert.doesNotMatch(body, /@claude/i);
});

test("F1-33: 最初の 1 行が「@claude README を直して」なら、題が「Slack からの依頼: @ claude README を直して」になる", async () => {
  const t = setup();
  await t.receiver.handleMention(mention("<@UBOT> @claude README を直して"));
  const title = titleOf(t.proc.calls[0]!);
  assert.equal(title, "Slack からの依頼: @ claude README を直して");
  assert.doesNotMatch(title, /@claude/i);
});

test("F1-34: 題の 254 文字目から `@claude` が始まる依頼は、変換の後の長さで 256 文字に切られて `@ c` で終わり、`@claude` の綴りが残らない", async () => {
  const t = setup();
  const line = `${"x".repeat(253 - PREFIX_LEN)}@claude README`;
  await t.receiver.handleMention(mention(`<@UBOT> ${line}`));
  const title = titleOf(t.proc.calls[0]!);
  assert.equal(Array.from(title).length, 256);
  assert.ok(title.endsWith("@ c"), title.slice(-10));
  assert.equal(Array.from(title).indexOf("@"), 253, "@ は 254 文字目");
  assert.doesNotMatch(title, /@claude/i);
});

test("F1-34: P2: `@claude` の綴り（大文字小文字・前後の文字）がどの位置にあっても、題と依頼文に `@claude` の綴りが残らない", () => {
  const spellings = ["@claude", "@Claude", "@CLAUDE", "@cLaUdE", "@claude!", "(@claude)", "@claudebot", "@@claude", "@claude@claude"];
  for (const s of spellings) {
    for (let pad = 230; pad <= 260; pad += 1) {
      const line = `${"x".repeat(pad)}${s} y`;
      const text = requestText(`<@UBOT> ${line}\n2 行目 ${s}`, "UBOT");
      assert.doesNotMatch(text, /@claude/i, `${s} pad=${pad}`);
      assert.doesNotMatch(issueTitle(text), /@claude/i, `${s} pad=${pad}`);
      // メンションを除いてつながった綴り（`@<@UBOT>claude`）も残らない。
      assert.doesNotMatch(requestText(`${"x".repeat(pad)}@<@UBOT>${s.replace("@", "")}`, "UBOT"), /@claude/i);
    }
  }
});

const FOOTER = "*使用して送信されました*";

test("F1-42: 末尾に Slack の送信の表示がある依頼は、課題の題が「Slack からの依頼: README を直して」で、本文の依頼文に送信の表示が残らない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention(`<@UBOT> README を直して ${FOOTER} <@U0APP>`)), "課題を立てた");
  const call = t.proc.calls[0]!;
  assert.equal(titleOf(call), "Slack からの依頼: README を直して");
  assert.ok(bodyOf(call).startsWith("## 依頼内容\n\n README を直して\n\n## Slack\n\n"), bodyOf(call));
  assert.ok(!bodyOf(call).includes("使用して送信されました"), bodyOf(call));
  assert.ok(!bodyOf(call).includes("<@U0APP>"), bodyOf(call));
});

// P-F の部品: 表示の文字を含まない本文の部品（幅の無い文字を含む）と、White_Space の文字（主な種類）と、表示のメンションの形。
const FOOTER_FREE_PIECES = [
  "a", "0", " ", "\t", "\n", "\r\n", "\u3000", "\u00A0", "\u200B", "\uFEFF", "\u0085", "\v", "\f", "\u2003", "\u2028",
  "@claude", "<@UBOT>", "<@ubot>", "<@UOTHER>", "<@U0APP>", "&amp;", "&lt;", "&gt;", "<https://x.example|x>",
  "README を直して", "*太字*", "*使用して送信されました", "使用して送信されました*", "*Sent using*", "𠮷", "😀",
];
const WHITE_SPACES = [" ", "\t", "\n", "\r", "\r\n", "\u3000", "\u00A0", "\v", "\f", "\u0085", "\u2003", "\u2028", "\u2029", "\u205F", "\u1680"];
const FOOTER_MENTIONS = ["<@U0APP>", "<@UBOT>", "<@ubot>", "<@W0APP|アプリ>", "<@U0APP|名前 の 表示>"];

function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(Math.random() * xs.length)]!;
}
function randomFrom(pieces: readonly string[], max: number): string {
  let s = "";
  for (let n = Math.floor(Math.random() * max); n > 0; n--) s += pick(pieces);
  return s;
}
function trimEndWhiteSpace(s: string): string {
  return s.replace(/\p{White_Space}+$/u, "");
}

test("F1-42: P-F: 表示の文字を含まない任意の本文に、空白・送信の表示・空白・メンション 1 つ・空白を続けると、依頼文は末尾の空白を除いた本文の依頼文と同じ（乱数の 2000 例。A2）", () => {
  for (let i = 0; i < 2000; i++) {
    // 部品をつなぐと表示の文字になることがある（`*Sent using*` ＋ `使用して送信されました*`）ので、その x は引き直す。
    let x = randomFrom(FOOTER_FREE_PIECES, i % 10 === 0 ? 200 : 20);
    while (x.includes(FOOTER)) x = randomFrom(FOOTER_FREE_PIECES, 20);
    const w1 = randomFrom(WHITE_SPACES, 4);
    const w2 = pick(WHITE_SPACES) + randomFrom(WHITE_SPACES, 3);
    const w3 = randomFrom(WHITE_SPACES, 3);
    const raw = `${x}${w1}${FOOTER}${w2}${pick(FOOTER_MENTIONS)}${w3}`;
    const got = requestText(raw, "UBOT");
    assert.equal(got, requestText(trimEndWhiteSpace(x), "UBOT"), JSON.stringify(raw));
    assert.equal(issueTitle(got), issueTitle(requestText(trimEndWhiteSpace(x), "UBOT")), JSON.stringify(raw));
  }
});

test("F1-43: 送信の表示の文字が末尾でない依頼は、依頼文と題からその文字を除かない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention(`<@UBOT> ${FOOTER} <@U0APP> の表示を消して`)), "課題を立てた");
  const call = t.proc.calls[0]!;
  assert.equal(titleOf(call), `Slack からの依頼: ${FOOTER} <@U0APP> の表示を消して`);
  assert.ok(bodyOf(call).startsWith(`## 依頼内容\n\n ${FOOTER} <@U0APP> の表示を消して\n\n`), bodyOf(call));
});

test("F1-43: P-K: 送信の表示とメンションの後ろに空白でない文字（幅の無い文字・2 つ目のメンションを含む）が続くと、依頼文は表示の文字を残す（乱数の 2000 例。A3）", () => {
  const tails = ["a", "\u200B", "\uFEFF", "<@U0APP>", "<@UBOT>", "。", "&amp;", "@claude", "*", "😀"];
  for (let i = 0; i < 2000; i++) {
    const x = randomFrom(FOOTER_FREE_PIECES, 20);
    let y = randomFrom([...WHITE_SPACES, ...tails], 6);
    const at = Math.floor(Math.random() * (y.length + 1));
    y = y.slice(0, at) + pick(tails) + y.slice(at);
    const raw = `${x} ${FOOTER} <@U0APP>${y}`;
    // 末尾でない表示は本文ごと変えない（除かない・前の空白も後ろのメンションも残す）。x が部品をつないで表示の文字を含んでも同じ。
    assert.equal(stripSendFooter(raw), raw, JSON.stringify(raw));
    assert.ok(requestText(raw, "UBOT").includes(FOOTER), JSON.stringify(raw));
  }
  // ほかの言語の表示・表示の後ろにメンションが無い形・表示とメンションの間が幅の無い文字（空白でない）の形は除かない。
  for (const raw of [
    "README を直して *Sent using* <@U0APP>", `README を直して ${FOOTER}`, `README を直して ${FOOTER}<@U0APP>`, `README を直して ${FOOTER} <@>`,
    `README を直して ${FOOTER}\u200B<@U0APP>`, `README を直して ${FOOTER}\uFEFF<@U0APP>`, `README を直して ${FOOTER} \uFEFF<@U0APP>`, `README を直して ${FOOTER}\u200B <@U0APP>`,
  ]) {
    assert.equal(requestText(raw, "UBOT"), raw, raw);
  }
});

// ---- 許可リストの "*" と拒否リスト（#269）----

const EVERYONE: AcceptSettings = { ...SETTINGS, allowedUsers: ["*", "U1"], deniedUsers: ["U6"], teamId: "T1" };

test("F1-46: 拒否リストの人の依頼は、許可リストに ID か * があっても、大文字小文字が違っても、何も返さず課題も立てず、ログに理由を残す", async () => {
  for (const allowedUsers of [["U6"], ["*"]]) {
    const t = setup(undefined, { ...EVERYONE, allowedUsers, deniedUsers: ["u6"] });
    assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { user: "U6" })), "拒否リストにある");
    assert.deepEqual(t.slack.posted, []);
    assert.deepEqual(t.slack.userReads, []);
    assert.equal(t.proc.calls.length, 0);
    assert.ok(t.logs.some((l) => l.includes("拒否リストにある") && l.includes("U6")), t.logs.join("\n"));
  }
});

test("F1-47: 許可リストが * なら、一覧に無い正式メンバーの依頼に課題を立てる", async () => {
  const t = setup(undefined, EVERYONE);
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { user: "U7" })), "課題を立てた");
  assert.deepEqual(t.slack.userReads, ["U7"]);
  assert.equal(t.started.length, 1);
});

test("F1-48: 許可リストが * でも、ゲスト・社外の人・bot の依頼には何も返さず、課題も立てず、ログに理由を残す", async () => {
  for (const over of [{ is_restricted: true }, { is_ultra_restricted: true, is_restricted: true }, { is_bot: true }, { is_sidekick_bot: true }, { is_profile_only_user: true }, { is_stranger: true }, { team_id: "T2" }, { deleted: true }]) {
    const t = setup(undefined, EVERYONE);
    const base = t.slack.user;
    t.slack.user = async (user) => ({ ...(await base(user)), ...over });
    assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { user: "U7" })), "正式メンバーでない", JSON.stringify(over));
    assert.deepEqual(t.slack.posted, []);
    assert.equal(t.proc.calls.length, 0);
    assert.ok(t.logs.some((l) => l.includes("正式メンバーでない") && l.includes("U7")), t.logs.join("\n"));
  }
});

test("F1-49: 許可リストが * で、正式メンバーかを確かめられなければ、作業を始めず、時間をおいて依頼し直すようスレッドに返す", async () => {
  const unreadable = [
    () => {
      throw new Error("届かない");
    },
    (user: string) => ({ id: user, team_id: "T1" }),
    (user: string) => ({ id: user, team_id: "T1", is_bot: false, is_restricted: false, is_ultra_restricted: false }),
  ];
  for (const user of unreadable) {
    const t = setup(undefined, EVERYONE);
    t.slack.user = user;
    assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して", { user: "U7" })), "正式メンバーか確認できない");
    assert.deepEqual(t.slack.posted, [{ channel: "C0A", threadTs: AFTER, text: REPLIES.memberUnknown }]);
    assert.equal(t.proc.calls.length, 0);
    assert.equal(t.started.length, 0);
  }
});

test("F1-50: 許可リストに * と ID があれば、ID のある人はゲストでも、users.info を呼ばずに許可する", async () => {
  const t = setup(undefined, EVERYONE);
  t.slack.user = () => {
    throw new Error("呼ばない");
  };
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を立てた");
  assert.deepEqual(t.slack.userReads, []);
});

test("F1-51: 正式メンバーかを確かめている間に、同じチャンネルに ID のある人の依頼が届いても、先に届いたほうを受け付ける", async () => {
  const t = setup(undefined, EVERYONE);
  const gate = deferred<void>();
  const base = t.slack.user;
  t.slack.user = async (user) => {
    await gate.promise;
    return base(user);
  };
  const first = t.receiver.handleMention(mention("<@UBOT> 先の依頼", { user: "U7" }));
  const second = t.receiver.handleMention(mention("<@UBOT> 後の依頼", { ts: "1700000100.000200" }));
  gate.resolve();
  assert.equal(await first, "課題を立てた");
  assert.equal(await second, "断った");
});

const RECORDING: AcceptSettings = { ...SETTINGS, recordRequester: true };

test("F1-52: API 接続モードでは、課題の本文に依頼した人の表示名とメンバー ID を書く", async () => {
  const t = setup(undefined, RECORDING);
  const base = t.slack.user;
  t.slack.user = async (user) => ({ ...(await base(user)), profile: { display_name: "表示名\n@claude `x`" } });
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を立てた");
  const body = String(t.proc.calls.find((c) => c.args[1] === "create")?.options?.input);
  assert.match(body, /\n## 依頼者\n\n`表示名 @ claude 'x'`（U1）\n\n## Slack\n/);
});

test("F1-53: API 接続モードで表示名を取れなければ、課題の本文にメンバー ID だけを書く", async () => {
  const unnamed = [
    () => {
      throw new Error("missing_scope");
    },
    (user: string) => ({ id: user, profile: { display_name: " " } }),
  ];
  for (const user of unnamed) {
    const t = setup(undefined, RECORDING);
    t.slack.user = user;
    assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を立てた");
    assert.match(String(t.proc.calls.find((c) => c.args[1] === "create")?.options?.input), /\n## 依頼者\n\nU1\n\n## Slack\n/);
  }
});

test("F1-54: ログインで接続する bot では、課題の本文に依頼者を書かず、users.info も呼ばない", async () => {
  const t = setup();
  assert.equal(await t.receiver.handleMention(mention("<@UBOT> README を直して")), "課題を立てた");
  assert.doesNotMatch(String(t.proc.calls.find((c) => c.args[1] === "create")?.options?.input), /依頼者/);
  assert.deepEqual(t.slack.userReads, []);
});

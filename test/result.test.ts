// F3 結果を返す（docs/v1/spec/request.md の F3 のテストケース）。GitHub・Slack・時計は偽物の口で差し替える。
import assert from "node:assert/strict";
import { test } from "node:test";
import { TERMINAL_STATES, type ChannelSetting, type RequestState } from "../src/accept.js";
import {
  SlackApiError,
  type Clock,
  createClaude,
  createGitHub,
  type Deps,
  type ProcessRunner,
  type RunOptions,
  type RunResult,
  type SlackMessage,
} from "../src/deps.js";
import { REDACTED } from "../src/redact.js";
import {
  RESULT_REPLY_LIMIT,
  ResultReturner,
  codePoints,
  escapeSummaryLines,
  resultHeadline,
  resultReplyText,
  summaryLines,
  type ResultItem,
} from "../src/result.js";
import { SUMMARY_MARK, resultMarker, workPrompt } from "../src/work.js";
import { FakeClock, FakeSlack } from "./fakes.js";

const LOCAL: ChannelSetting = { id: "C0B", repo: "o/r", mode: "local", workdir: "/opt/work/repo" };
const TS = "1700000100.000100";
const ISSUE = { number: 7, url: "https://github.com/o/r/issues/7" };
const MARKER = resultMarker(LOCAL.id, TS);
const URL1 = "https://github.com/o/r/issues/7#issuecomment-1";
const URL2 = "https://github.com/o/r/issues/7#issuecomment-2";
const START = new Date("2026-01-01T00:00:00Z");

interface Comment {
  body: string;
  url: string;
}

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const commentsOut = (list: readonly Comment[]): RunResult => ok(JSON.stringify({ comments: list }));

/** gh を受ける偽物。issue view には view() が返すものを返す。 */
class GhRunner implements ProcessRunner {
  views = 0;
  constructor(private readonly view: (n: number) => RunResult | Promise<RunResult>) {}
  async run(command: string, args: readonly string[], _options?: RunOptions): Promise<RunResult> {
    if (command === "gh" && args[0] === "issue" && args[1] === "view") {
      this.views += 1;
      return this.view(this.views);
    }
    throw new Error(`知らないコマンド: ${command} ${args.join(" ")}`);
  }
}

/** 返信の成否を時刻と回数で決められる Slack の偽物。 */
class ScriptedSlack extends FakeSlack {
  attempts: { at: number; message: SlackMessage }[] = [];
  constructor(
    private readonly clock: FakeClock,
    private readonly fail: (attempt: number, elapsedMs: number, message: SlackMessage) => Error | undefined = () => undefined,
  ) {
    super();
  }
  override async postMessage(message: SlackMessage): Promise<{ ts: string }> {
    const elapsed = this.clock.now().getTime() - START.getTime();
    this.attempts.push({ at: elapsed, message });
    const error = this.fail(this.attempts.length, elapsed, message);
    if (error !== undefined) {
      this.failed.push(message);
      throw error;
    }
    return super.postMessage(message);
  }
}

/** 1 回目の待ちだけ、頼んだより extraMs 長く眠る時計（PC のスリープ）。 */
class SleepyClock implements Clock {
  constructor(
    private readonly inner: FakeClock,
    private extraMs: number,
  ) {}
  now(): Date {
    return this.inner.now();
  }
  async sleep(ms: number): Promise<void> {
    await this.inner.sleep(ms + this.extraMs);
    this.extraMs = 0;
  }
}

function makeItem(extra: Partial<ResultItem> = {}): ResultItem & { current: RequestState } {
  const it: ResultItem & { current: RequestState } = {
    channel: LOCAL,
    issue: ISSUE,
    ts: TS,
    threadTs: TS,
    current: "対応中" as RequestState,
    state(): RequestState {
      return it.current;
    },
    finish(state: RequestState) {
      if (!TERMINAL_STATES.has(it.current) && TERMINAL_STATES.has(state)) it.current = state;
    },
    ...extra,
  };
  return it;
}

function setup(
  view: (n: number) => RunResult | Promise<RunResult>,
  fail?: (attempt: number, elapsedMs: number, message: SlackMessage) => Error | undefined,
  options: { limitSeconds?: number; secrets?: string[]; homeDir?: string } = {},
) {
  const clock = new FakeClock(START);
  const proc = new GhRunner(view);
  const slack = new ScriptedSlack(clock, fail);
  const deps: Deps = { clock, proc, slack, github: createGitHub(proc), claude: createClaude(proc) };
  const logs: string[] = [];
  const finished: { ts: string; state: RequestState }[] = [];
  const journal = {
    async finished(request: { ts: string }, state: RequestState) {
      finished.push({ ts: request.ts, state });
    },
  };
  const returner = new ResultReturner(
    deps,
    { limitSeconds: options.limitSeconds ?? 60, secrets: options.secrets ?? [], homeDir: options.homeDir },
    { log: (l) => logs.push(l) },
    journal,
  );
  return { clock, proc, slack, logs, finished, returner };
}

const body = (...lines: string[]) => lines.join("\n");
/**
 * `<`・`&` のうち、直前に続く `\\` が偶数個（逃がされていない）ものがあるか（CommonMark の逃がしの読み方）。
 * コードの外で逃がしの代わりに書いた `&lt;`（`\\` が偶数個の前に続く）は数えない（#209）。
 */
const unescapedAngle = (text: string) => [...text.matchAll(/(\\*)(<|&(?!lt;))/g)].some((m) => m[1]!.length % 2 === 0);
/**
 * `<` に見える字（逃がした `\\<` か、`\\` が偶数個の前に続く `&lt;`）の直後に、逃がしていない `!`・`@`・`#` があるか
 * （#168。`\\<!channel>` は Slack で全員へのメンションになる）。
 */
const unescapedRef = (text: string) =>
  [...text.matchAll(/(\\*)(<|&lt;)([!@#])/g)].some((m) => m[1]!.length % 2 === (m[2] === "<" ? 1 : 0));
/** `<` に見える字の直後の URL の scheme の `:` が逃がされていないか（#177。`\\<https://a|b>` は Slack で文字 `b`・行き先 `a` のリンクになる）。 */
const unescapedScheme = (text: string) =>
  [...text.matchAll(/(\\*)(<|&lt;)[A-Za-z][A-Za-z0-9+.-]*:/g)].some((m) => m[1]!.length % 2 === (m[2] === "<" ? 1 : 0));
/** 頼み文のとおりの結果のコメント: 本文・要約の目印・箇条書きの項目・最後の 1 行に印（Q-R-047・Q-R-048）。 */
const withMark = (...summary: string[]) => body("結果です", SUMMARY_MARK, ...bullets(...summary), MARKER);
/** 項目の行（行頭の `- `）。 */
const bullets = (...items: string[]) => items.map((i) => `- ${i}`);
/** 返信の要約の項目の行（1 行目と空行の後に 1 行ずつ）。 */
const replyItems = (text: string) => {
  const i = text.indexOf("\n\n");
  return i < 0 ? [] : text.slice(i + 2).split("\n");
};
const HEAD1 = `**作業結果** · [GitHub の結果コメント](${URL1})`;
const network = () => new Error("つながらない");

test("F3-1: 印の付いたコメントが付くと、スレッドにリンクと要約が返り、依頼が `結果を返した` になる", async () => {
  const { slack, returner, finished } = setup(() => commentsOut([{ body: withMark("一", "二", "三"), url: URL1 }]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "返した");
  assert.equal(item.current, "結果を返した");
  assert.equal(slack.posted.length, 1);
  const m = slack.posted[0]!;
  assert.equal(m.channel, LOCAL.id);
  assert.equal(m.threadTs, TS);
  assert.equal(m.format, "markdown");
  assert.equal(m.text, resultReplyText(resultHeadline(URL1), bullets("一", "二", "三")));
  assert.equal(m.text, `${HEAD1}\n\n- 一\n- 二\n- 三`);
  assert.deepEqual(finished, [{ ts: TS, state: "結果を返した" }]);
});

test("F3-2: 印の無いコメント（人のコメント）には、スレッドに何も返さない", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: body("見ました", SUMMARY_MARK, "a"), url: URL1 }]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "まだ無い");
  assert.equal(slack.posted.length + slack.failed.length, 0);
  assert.equal(item.current, "対応中");
});

test("F3-3: 印の付いたコメントが 2 件付き、時刻の遅いほうを先に見つけたら、その 1 件だけを返す", async () => {
  const later = { body: withMark("後のほう"), url: URL2 };
  const earlier = { body: withMark("先のほう"), url: URL1 };
  // 1 回目の読みでは遅いほうだけが見え、2 回目には両方が見える。
  const { slack, returner } = setup((n) => commentsOut(n === 1 ? [later] : [earlier, later]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "返した");
  assert.equal(await returner.poll(item), "対応中でない");
  assert.equal(slack.posted.length, 1);
  assert.ok(slack.posted[0]!.text.includes(URL2));
  assert.ok(slack.posted[0]!.text.includes("後のほう"));
});

test("F3-4: 結果のコメントに作業フォルダのパスがあれば、スレッドの要約では伏せてある", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("/opt/work/repo/src/a.ts を直した", "二", "三"), url: URL1 }]));
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.ok(!text.includes("/opt/work/repo"));
  assert.ok(text.includes(`${REDACTED}/src/a.ts を直した`));
});

test("F3-5: 同じ結果のコメントを 2 回読んでも、スレッドへの返信は 1 回だけ", async () => {
  const comment = { body: withMark("一"), url: URL1 };
  const { slack, returner } = setup(() => commentsOut([comment]));
  const item = makeItem();
  await returner.poll(item);
  await returner.poll(item);
  // 状態に依らず、同じ依頼に 2 回返さない（F5 が上限の後に見つけて呼ぶ経路も）。
  assert.equal(await returner.returnResult(item, comment), "返さない");
  assert.equal(slack.posted.length, 1);
});

test("F3-6: 依頼 1 を打ち切り続きの依頼 2 が対応中のとき、依頼 1 の印のコメントは依頼 2 の結果にせず、スレッドにも返さない", async () => {
  const ts2 = "1700000200.000200";
  const item1 = makeItem();
  item1.current = "打ち切った";
  const item2 = makeItem({ ts: ts2, threadTs: TS, followUpCommentUrl: "https://github.com/o/r/issues/7#issuecomment-9" });
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("依頼 1 の結果"), url: URL1 }]));
  assert.equal(await returner.poll(item2), "まだ無い");
  assert.equal(await returner.poll(item1), "対応中でない");
  assert.equal(item2.current, "対応中");
  assert.equal(slack.posted.length, 0);
});

test("F3-7: 要約の目印の行の後に箇条書きの行が 1 つだけなら、リンクとその 1 項目だけを返す", async () => {
  assert.deepEqual(summaryLines(body("前", SUMMARY_MARK, "", "- ただ 1 項目", "   ")), ["- ただ 1 項目"]);
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("ただ 1 項目"), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- ただ 1 項目`);
});

test("F3-8: 結果のコメントの本文が空なら、リンクだけを返す", async () => {
  assert.deepEqual(summaryLines(""), []);
  const { slack, returner } = setup(() => commentsOut([]));
  const item = makeItem();
  await returner.returnResult(item, { body: "", url: URL1 });
  assert.equal(slack.posted[0]!.text, resultHeadline(URL1));
  assert.equal(item.current, "結果を返した");
});

test("F3-9: Slack への返信が 1 回目に失敗したら、送り直して 1 回だけ届き、依頼は `結果を返した`", async () => {
  const { slack, returner } = setup(
    () => commentsOut([{ body: withMark("一"), url: URL1 }]),
    (attempt) => (attempt === 1 ? network() : undefined),
  );
  const item = makeItem();
  assert.equal(await returner.poll(item), "返した");
  assert.equal(slack.failed.length, 1);
  assert.equal(slack.posted.length, 1);
  assert.ok(slack.attempts[1]!.at > slack.attempts[0]!.at, "時間をおいて送り直す");
  assert.equal(item.current, "結果を返した");
});

test("F3-10: 確認事項として印の付いたコメントも、リンクと要約が返り、依頼が `結果を返した` になる", async () => {
  const question = body("確認させてください", SUMMARY_MARK, "- 本番のデータを消してよいですか", "- はいなら課題に書いてください", "- 以上", MARKER);
  const { slack, returner } = setup(() => commentsOut([{ body: question, url: URL1 }]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "返した");
  assert.equal(item.current, "結果を返した");
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- 本番のデータを消してよいですか\n- はいなら課題に書いてください\n- 以上`);
});

test("F3-11: 目印の後が空行と「- A」「- B」で、その後に見出しの行と「- C」があれば、空行を飛ばし、見出しの行で要約を終えて「A」「B」を返す", async () => {
  const b = body(`結果です ${MARKER}`, SUMMARY_MARK, "", "- A", "- B", "## 見出し", "- C");
  assert.deepEqual(summaryLines(b), ["- A", "- B"]);
  // 文の行（箇条書きでも空白だけでもない行）でも終える。
  assert.deepEqual(summaryLines(body(SUMMARY_MARK, "- A", "続きの文", "- B")), ["- A"]);
  // 目印の直後が箇条書きでない行なら、要約は無い。
  assert.deepEqual(summaryLines(body(SUMMARY_MARK, "## まとめ", "- A")), []);
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- A\n- B`);
});

test("F3-12: bot が知っている SLACK_BOT_TOKEN の値は伏せ、/etc/hosts はそのまま返す", async () => {
  const token = "xoxb-1234-secret";
  const { slack, returner } = setup(() => commentsOut([{ body: withMark(`トークン ${token} を見た`, "/etc/hosts を読んだ", "/Users/someone/x を読んだ"), url: URL1 }]), undefined, {
    secrets: [token],
    homeDir: "/Users/someone/",
  });
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.ok(!text.includes(token));
  assert.ok(text.includes(`トークン ${REDACTED} を見た`));
  assert.ok(text.includes("/etc/hosts を読んだ"));
  // ホームのパスも bot が知っている値なので伏せる（Q-S-026）。
  assert.ok(!text.includes("/Users/someone"));
  assert.ok(text.includes(`${REDACTED}/x を読んだ`));
});

test("F3-13: bot が付けた続きの依頼のコメントに依頼の印の文字列が含まれても、結果にしない", async () => {
  const follow = "https://github.com/o/r/issues/7#issuecomment-5";
  const { slack, returner } = setup(() => commentsOut([{ body: body(`続きの依頼: ${MARKER} を見て`, SUMMARY_MARK, "x"), url: follow }]));
  const item = makeItem({ followUpCommentUrl: follow });
  assert.equal(await returner.poll(item), "まだ無い");
  assert.equal(slack.posted.length, 0);
  assert.equal(item.current, "対応中");
});

test("F3-14: Slack が応えないまま見つけてから 61 秒たつと、送り直しを諦めてログに残し、依頼は `結果を返した` のまま", async () => {
  const { slack, returner, logs, clock } = setup(() => commentsOut([{ body: withMark("一"), url: URL1 }]), () => network());
  const item = makeItem();
  assert.equal(await returner.poll(item), "諦めた");
  assert.equal(slack.posted.length, 0);
  assert.ok(slack.attempts.length > 1);
  assert.ok(slack.attempts.every((a) => a.at < 61_000), "61 秒の時点からは送らない");
  assert.ok(clock.now().getTime() - START.getTime() < 61_000);
  assert.ok(logs.some((l) => l.includes("送り直しを諦める")));
  assert.equal(item.current, "結果を返した");
});

test("F3-27: Slack が見つけてからちょうど 60 秒の時点で応えれば、送り直しが届き、スレッドに結果が返る", async () => {
  const { slack, returner } = setup(
    () => commentsOut([{ body: withMark("一"), url: URL1 }]),
    (_attempt, elapsed) => (elapsed < 60_000 ? network() : undefined),
  );
  assert.equal(await returner.poll(makeItem()), "返した");
  assert.equal(slack.posted.length, 1);
  const last = slack.attempts.at(-1)!;
  assert.ok(last.at >= 60_000 && last.at < 61_000);
});

test("F3-27: 経過は秒未満を切り捨てて数えるので、見つけてから 60.999 秒の時点で Slack が応えても送り直しが届く", async () => {
  const { slack, returner } = setup(
    () => commentsOut([{ body: withMark("一"), url: URL1 }]),
    (_attempt, elapsed) => (elapsed < 60_999 ? network() : undefined),
  );
  assert.equal(await returner.poll(makeItem()), "返した");
  assert.equal(slack.attempts.at(-1)!.at, 60_999);
});

test("F3-28: Slack が応えないまま PC が 2 分スリープしたら、戻ったときに送り直しを諦め、ログに残し、依頼は `結果を返した` のまま", async () => {
  const clock = new FakeClock(START);
  // 1 回目の送り直しの待ちのあいだに PC が 2 分スリープする。
  const sleepy = new SleepyClock(clock, 120_000);
  const proc = new GhRunner(() => commentsOut([]));
  const slack = new ScriptedSlack(clock, (_a, elapsed) => (elapsed < 200_000 ? network() : undefined));
  const deps: Deps = { clock: sleepy, proc, slack, github: createGitHub(proc), claude: createClaude(proc) };
  const logs: string[] = [];
  const returner = new ResultReturner(deps, { limitSeconds: 60, secrets: [] }, { log: (l) => logs.push(l) });
  const item = makeItem();
  assert.equal(await returner.returnResult(item, { body: withMark("一"), url: URL1 }), "諦めた");
  assert.equal(slack.attempts.length, 1, "スリープから戻った後は送らない");
  assert.ok(logs.some((l) => l.includes("送り直しを諦める")));
  assert.equal(item.current, "結果を返した");
});

test("F3-29: GitHub がコメントの読み取りに 30 秒応えなかった後に応えれば、読み直して結果を返し、依頼は `結果を返した`", async () => {
  let clockRef: FakeClock | undefined;
  const { slack, returner, clock } = setup(() => {
    const elapsed = clockRef!.now().getTime() - START.getTime();
    return elapsed < 30_000 ? { code: 1, stdout: "", stderr: "connect: timed out" } : commentsOut([{ body: withMark("一"), url: URL1 }]);
  });
  clockRef = clock;
  const item = makeItem();
  assert.equal(await returner.watch(item), "返した");
  assert.equal(item.current, "結果を返した");
  assert.equal(slack.posted.length, 1);
  assert.ok(clock.now().getTime() - START.getTime() >= 30_000);
});

test("F3-15: 先頭に別の見出しと区切りの線があっても、目印の後の 3 項目が要約になる", async () => {
  const b = body("### Claude finished @someone's task", "", "---", "", "作業しました", SUMMARY_MARK, "- 一", "- 二", "- 三", MARKER);
  assert.deepEqual(summaryLines(b), ["- 一", "- 二", "- 三"]);
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- 一\n- 二\n- 三`);
});

test("F3-16: 要約の目印が無ければ、要約を付けずにリンクだけを返す", async () => {
  assert.deepEqual(summaryLines(body(`結果 ${MARKER}`, "- 一", "- 二", "- 三")), []);
  // 古い目印 `[slackbot-summary]` も目印でない。
  assert.deepEqual(summaryLines(body(`結果 ${MARKER}`, "[slackbot-summary]", "- 一")), []);
  const { slack, returner } = setup(() => commentsOut([{ body: body(`結果 ${MARKER}`, "- 一", "- 二", "- 三"), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, resultHeadline(URL1));
});

test("F3-17: 目印の行が 2 つあり、1 つ目の後に「- A」、2 つ目の後に「- B」「- C」があれば、「A」「B」「C」を返す（2 つ目の目印は数えない）", async () => {
  const b = body(`結果 ${MARKER}`, SUMMARY_MARK, "- A", SUMMARY_MARK, "- B", "- C", "- D");
  assert.deepEqual(summaryLines(b), ["- A", "- B", "- C"]);
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- A\n- B\n- C`);
});

test("F3-18: 最後の行が要約の目印の行なら、要約を付けずにリンクだけを返す", async () => {
  assert.deepEqual(summaryLines(body("結果", SUMMARY_MARK)), []);
  const { slack, returner } = setup(() => commentsOut([{ body: body(`結果 ${MARKER}`, SUMMARY_MARK), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, resultHeadline(URL1));
});

test("F3-19: 前後に空白のある `  ### 結果の要約  ` の行も目印として扱い、3 項目を返す", async () => {
  assert.equal(SUMMARY_MARK, "### 結果の要約");
  const b = body(`結果 ${MARKER}`, `  ${SUMMARY_MARK}  `, "- 一", "- 二", "- 三");
  assert.deepEqual(summaryLines(b), ["- 一", "- 二", "- 三"]);
  assert.deepEqual(summaryLines(body("結果", `\t${SUMMARY_MARK}\r`, "  - 一  ")), ["- 一"]);
  // 見出しの段が違う行・後ろに文字のある行は目印でない。
  for (const other of ["## 結果の要約", "#### 結果の要約", "### 結果の要約です", "###結果の要約"]) {
    assert.deepEqual(summaryLines(body(other, "- 一")), [], other);
  }
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- 一\n- 二\n- 三`);
});

test("F3-20: 要約の `a < b && **太字**` は、Markdown として渡し、`<`・`&` を書いたとおりに見せる形で、`**` は Slack の整形に任せる", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("a < b && **太字**"), url: URL1 }]));
  await returner.poll(makeItem());
  const m = slack.posted[0]!;
  assert.equal(m.format, "markdown");
  assert.deepEqual(replyItems(m.text), ["- a &lt; b \\&\\& **太字**"]);
  // 本物の Slack がどう見せるかは、ここでは確かめられない（計画の「この周で証明できないもの」の BLOCKED）。
});

test("F3-30: 要約の Slack のリンクの書き方 `<https://…|文字>`・`<mailto:…|文字>`・`<http://…>` は、`<` と直後の scheme の `:` を逃がし、見せる文字と行き先の違うリンクにしない（#177）", async () => {
  const { slack, returner } = setup(() =>
    commentsOut([
      {
        body: withMark(
          "<https://example.com|https://github.com/o/r/pull/1> を見て",
          "<mailto:a@example.com|https://github.com/o/r> と <http://example.com> と <Slack+1.x-y:z>",
          "`<https://example.com|x>` と **<tel:123|y>**",
        ),
        url: URL1,
      },
    ]),
  );
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.deepEqual(replyItems(text), [
    "- &lt;https\\://example.com|https://github.com/o/r/pull/1> を見て",
    "- &lt;mailto\\:a@example.com|https://github.com/o/r> と &lt;http\\://example.com> と &lt;Slack+1.x-y\\:z>",
    "- `\\<https\\://example.com|x>` と **&lt;tel\\:123|y>**",
  ]);
  assert.ok(!unescapedAngle(text) && !unescapedRef(text) && !unescapedScheme(text));
  // 本物の Slack がこの形を文字のまま見せるかは、ここでは確かめられない（計画の I5。BLOCKED）。
});

test("F3-20: scheme の形でない `<`（`a < b:c`・`<1:2>`・`<dir>`・`< https:`）には `:` の逃がしを足さず、前に `\\` のある `<https:` は `\\` を倍にしてから逃がす（#177）", async () => {
  const { slack, returner } = setup(() =>
    commentsOut([{ body: withMark("a < b:c と <1:2> と <dir>", "< https://x と <_a:b>", "\\<https://x|y>"), url: URL1 }]),
  );
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.deepEqual(replyItems(text), [
    "- a &lt; b:c と &lt;1:2> と &lt;dir>",
    "- &lt; https://x と &lt;_a:b>",
    "- \\\\&lt;https\\://x|y>",
  ]);
  assert.ok(!unescapedAngle(text) && !unescapedScheme(text));
});

test("F3-21: `<!-- 結果の要約 -->` の行は目印でなく（`### 結果の要約` の行が無い）、要約を付けずにリンクだけを返す", async () => {
  const b = body(`結果 ${MARKER}`, "<!-- 結果の要約 -->", "- 一", "- 二", "- 三");
  assert.deepEqual(summaryLines(b), []);
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, resultHeadline(URL1));
});

/** 頼み文の 4 つの形（新しい依頼・続きの依頼・報告スレッドの計画の修正・承認）。 */
const FOLLOW = "https://github.com/o/r/issues/7#issuecomment-5";
const PLAN = "https://github.com/o/r/issues/7#issuecomment-4";
const promptItems = () => [
  makeItem(),
  makeItem({ followUpCommentUrl: FOLLOW }),
  makeItem({ followUpCommentUrl: FOLLOW, report: { kind: "計画の修正", planUrl: PLAN } }),
  makeItem({ followUpCommentUrl: FOLLOW, report: { kind: "承認", planUrl: PLAN } }),
];

test("F3-22: 頼み文が書かせる依頼の印と要約の目印に、HTML コメントと見えない文字が含まれない", () => {
  const invisible = /[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD\u034F\u180E\u202A-\u202E\u2066-\u2069]/u;
  for (const item of promptItems()) {
    const prompt = workPrompt(item);
    assert.ok(!prompt.includes("<!--"));
    assert.ok(!invisible.test(prompt), "頼み文に見えない文字が無い");
    assert.ok(prompt.includes(MARKER) && prompt.includes(SUMMARY_MARK));
    for (const s of [MARKER, SUMMARY_MARK]) {
      assert.ok(!s.includes("<!--"));
      assert.ok(!invisible.test(s));
    }
    assert.match(MARKER, /^[\x21-\x7e ]+$/u, "印は画面に見える ASCII の文字だけ");
    assert.equal(SUMMARY_MARK, "### 結果の要約", "目印は Markdown の見出しとして画面に見える");
  }
});

test("F3-33: 頼み文は、依頼の印を結果のコメントの最後の 1 行に書くことと、最後に `### 結果の要約` の行と最大 3 項目の箇条書きを書くことを頼む", () => {
  for (const item of promptItems()) {
    const lines = workPrompt(item).trimEnd().split("\n");
    assert.ok(
      lines.includes("結果のコメントの最後に、前後の空白を除くと ### 結果の要約 だけの行を書き、その次の行から結果の要約を最大 3 項目の箇条書き（1 項目 1 行、行頭は「- 」）で書いてください。"),
      JSON.stringify(lines),
    );
    assert.equal(lines.at(-1), `結果のコメントの最後の 1 行には、この依頼の印 ${MARKER} をそのまま書いてください。`);
    // 依頼文を含めず、要約を「3 行で」と頼む古い文を残さない。
    assert.ok(!lines.some((l) => l.includes("3 行で")));
  }
});

test("F3-34: その依頼の印を最後の行でなく途中の行に含むコメントも、結果のコメントとしてスレッドに返す", async () => {
  const b = body("結果です", `途中の行に印 ${MARKER} がある`, "本文の続き", SUMMARY_MARK, "- 一", "最後の行は印でない");
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "返した");
  assert.equal(item.current, "結果を返した");
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- 一`);
});

test("F3-31: 結果のコメントの最後が `### 結果の要約` の行と「- A」「- B」なら、1 行目に太字の「作業結果」と「GitHub の結果コメント」の文字のリンク、空行の後に「A」「B」の箇条書きを返す", async () => {
  const b = body(`作業しました ${MARKER}`, "", SUMMARY_MARK, "- A", "- B");
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  const m = slack.posted[0]!;
  assert.equal(m.format, "markdown");
  assert.equal(m.text, `**作業結果** · [GitHub の結果コメント](${URL1})\n\n- A\n- B`);
  assert.equal(resultHeadline(URL1), `**作業結果** · [GitHub の結果コメント](${URL1})`);
});

test("F3-32: 課題を立てたときの返信が届いていなければ、1 行目に「作業結果 · GitHub の結果コメント · 課題 #N」（それぞれリンク）、空行の後に 1 項目を返す", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("一"), url: URL1 }]));
  await returner.poll(makeItem({ noticeDelivered: false }));
  assert.equal(slack.posted[0]!.text, `**作業結果** · [GitHub の結果コメント](${URL1}) · [課題 #7](${ISSUE.url})\n\n- 一`);
  // 要約が無ければ 1 行目だけ（課題へのリンクを添えた形でも）。
  assert.equal(resultReplyText(resultHeadline(URL1, ISSUE), []), `**作業結果** · [GitHub の結果コメント](${URL1}) · [課題 #7](${ISSUE.url})`);
});

test("F3-23: 要約が 3 項目で 2 項目目が `<!channel> に知らせる` なら、3 項目に分け、`<!channel>` を Slack の知らせの書き方にしない", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("一", "<!channel> に知らせる", "三"), url: URL1 }]));
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.deepEqual(replyItems(text), ["- 一", "- &lt;\\!channel> に知らせる", "- 三"]);
  assert.ok(!unescapedAngle(text), "逃がしていない `<` が無い");
  assert.ok(!unescapedRef(text), "`\\<` の直後に逃がしていない `!`・`@`・`#` が無い");
});

test("F3-23: 要約の `<!here>`・`<!everyone>`・`<!channel|channel>`・`<@U…>`・`<#C…>` も、`<` の直後の文字まで逃がす（全員への知らせ・メンション・参照にしない。#168）", async () => {
  const { slack, returner } = setup(() =>
    commentsOut([{ body: withMark("<!here> と <!everyone>", "<!channel|channel> と <!subteam^S0123> と <!date^1392734382^{date}|x>", "<@U0123ABCD> と <#C0123ABCD> と `<@U1>`"), url: URL1 }]),
  );
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.deepEqual(replyItems(text), [
    "- &lt;\\!here> と &lt;\\!everyone>",
    "- &lt;\\!channel|channel> と &lt;\\!subteam^S0123> と &lt;\\!date^1392734382^{date}|x>",
    "- &lt;\\@U0123ABCD> と &lt;\\#C0123ABCD> と `\\<\\@U1>`",
  ]);
  assert.ok(!unescapedAngle(text) && !unescapedRef(text));
});

test("F3-20: 要約の `<` の直後が `!`・`@`・`#`・`&`・`\\` なら、太字・斜体・箇条の中でも `<` が見えるよう、コードの外では `&lt;` で書き、直後は逃がしたままにする（#209）", async () => {
  const { slack, returner } = setup(() =>
    commentsOut([{ body: withMark("**<!channel>** に知らせる", "*<@U1>* と **<&x** と **<\\*x**", "`<!x>` と **<#C1>** と ``a ` <!y>`` と \\`<!z>\\` と `<!w>"), url: URL1 }]),
  );
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.deepEqual(replyItems(text), [
    "- **&lt;\\!channel>** に知らせる",
    "- *&lt;\\@U1>* と **&lt;\\&x** と **&lt;\\*x**",
    // コードの中は `\\<` のまま（`&lt;` がそのまま見えるので）。逃がした `` ` `` と閉じない `` ` `` はコードを始めない。
    "- `\\<\\!x>` と **&lt;\\#C1>** と ``a ` \\<\\!y>`` と \\`&lt;\\!z>\\` と `&lt;\\!w>",
  ]);
  assert.ok(!unescapedAngle(text) && !unescapedRef(text));
});

test("F3-20: 逃がし方の口（escapeSummaryLines）は、行がフェンスか字下げのコードの中なら、`<` を `&lt;` にせず `\\<` で逃がす（コードの中では `&lt;` が字のまま見える。#209）", () => {
  // 要約の項目はどれも行頭の `- ` で始まる箇条なので、返信の経路ではフェンスの行は要約に入らない（目印の後の箇条書きでない行で要約を終える）。
  const text = escapeSummaryLines(["```", "Vec<&str> と <!x>", "```"]).join("\n");
  assert.deepEqual(text.split("\n"), ["```", "Vec\\<\\&str> と \\<\\!x>", "```"]);
  assert.ok(!unescapedAngle(text) && !unescapedRef(text));
  assert.deepEqual(summaryLines(body(SUMMARY_MARK, "- 一", "```", "- 二")), ["- 一"]);
});

test("F3-20: 字下げした箇条書きの行は前後の空白を除いた項目にして、太字の中でも `<` が見える形（`&lt;`）にする（#209）", async () => {
  const b = body(`結果 ${MARKER}`, SUMMARY_MARK, "- 親", "    - **<!x>** 子", "\t- **<_y>**");
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.deepEqual(replyItems(text), ["- 親", "- **&lt;\\!x>** 子", "- **&lt;_y>**"]);
  assert.ok(!unescapedAngle(text) && !unescapedRef(text));
});

test("F3-20: 逃がし方の口（escapeSummaryLines）は、箇条の続きの段落の後の字下げの行も、箇条の中身の桁から数えて箇条の続きとして逃がす（`&lt;`。#209 の L1）", () => {
  const text = escapeSummaryLines(["- a", "  b", "    **<_x>** c"]).join("\n");
  assert.deepEqual(text.split("\n"), ["- a", "  b", "    **&lt;_x>** c"]);
  assert.ok(!unescapedAngle(text) && !unescapedRef(text));
});

test("F3-23: 要約の `<!channel>` の前に `\\` があっても、逃がしが打ち消されない（`\\` を倍にしてから逃がす）", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("一", "\\<!channel> に知らせる", "C:\\\\<dir> & \\&x"), url: URL1 }]));
  await returner.poll(makeItem());
  const lines = replyItems(slack.posted[0]!.text);
  assert.deepEqual(lines, ["- 一", "- \\\\&lt;\\!channel> に知らせる", "- C:\\\\\\\\&lt;dir> \\& \\\\\\&x"]);
  assert.ok(!unescapedAngle(slack.posted[0]!.text) && !unescapedRef(slack.posted[0]!.text));
});

test("F3-24: 要約の 1 行が 13000 字なら、要約つきの返信を送らず、リンクだけを返し、依頼は `結果を返した`", async () => {
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("あ".repeat(13000)), url: URL1 }]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "返した");
  assert.equal(slack.attempts.length, 1, "要約つきの返信は 1 度も送らない");
  assert.equal(slack.posted[0]!.text, resultHeadline(URL1));
  assert.equal(item.current, "結果を返した");
});

for (const error of ["invalid_arguments", "internal_error", "service_unavailable"]) {
  test(`F3-25: Slack が要約つきの返信を通信の失敗・混雑でない理由（${error}）で断ったら、リンクだけを送り直し、依頼は \`結果を返した\``, async () => {
    const { slack, returner } = setup(
      () => commentsOut([{ body: withMark("一", "二", "三"), url: URL1 }]),
      (_a, _e, m) => (m.text.includes("\n\n") ? new SlackApiError(error, 200) : undefined),
    );
    const item = makeItem();
    assert.equal(await returner.poll(item), "返した");
    assert.equal(slack.failed.length, 1);
    assert.equal(slack.posted.length, 1);
    assert.equal(slack.posted[0]!.text, resultHeadline(URL1));
    assert.equal(item.current, "結果を返した");
  });
}

test("混雑（429）で断られたときは（F3 のエラー・Q-S-053）、要約つきのまま送り直す（リンクだけにしない）", async () => {
  const { slack, returner } = setup(
    () => commentsOut([{ body: withMark("一"), url: URL1 }]),
    (attempt) => (attempt === 1 ? new SlackApiError("ratelimited", 429) : undefined),
  );
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, resultReplyText(resultHeadline(URL1), bullets("一")));
});

test("F3-26: 返信の全文がちょうど 12,000 字なら要約つきで送り、12,001 字ならリンクだけを返す", async () => {
  const headline = resultHeadline(URL1);
  const fixed = codePoints(resultReplyText(headline, bullets("", "", "")));
  for (const [total, withSummary] of [
    [RESULT_REPLY_LIMIT, true],
    [RESULT_REPLY_LIMIT + 1, false],
  ] as const) {
    const third = "う".repeat(total - fixed - 2);
    const summary = ["あ", "い", third];
    const full = resultReplyText(headline, bullets(...summary));
    assert.equal(codePoints(full), total);
    const { slack, returner } = setup(() => commentsOut([{ body: withMark(...summary), url: URL1 }]));
    await returner.poll(makeItem());
    assert.equal(slack.attempts.length, 1);
    assert.equal(slack.posted[0]!.text, withSummary ? full : headline);
  }
});

test("F3-26: 長さはコードポイントで数える（UTF-16 で 2 つに数える文字でも 1 字）", async () => {
  const headline = resultHeadline(URL1);
  const fixed = codePoints(resultReplyText(headline, bullets("", "", "")));
  const summary = ["あ", "い", "😀".repeat(RESULT_REPLY_LIMIT - fixed - 2)];
  const full = resultReplyText(headline, bullets(...summary));
  assert.equal(codePoints(full), RESULT_REPLY_LIMIT);
  assert.ok(full.length > RESULT_REPLY_LIMIT);
  const { slack, returner } = setup(() => commentsOut([{ body: withMark(...summary), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, full);
});

test("F3-26: 長さは Slack に渡す全文（`<`・`&` を逃がした後）で数え、逃がして 12,001 字になればリンクだけを返す", async () => {
  const headline = resultHeadline(URL1);
  const fixed = codePoints(resultReplyText(headline, bullets("", "", "")));
  // 逃がす前は 11,998 字、逃がすと 12,001 字（コードの外の `<` 1 つは `&lt;` の 4 字になる。#209）。
  const summary = ["あ", "い", "<" + "う".repeat(RESULT_REPLY_LIMIT - fixed - 5)];
  assert.equal(codePoints(`${headline}\n\n${bullets(...summary).join("\n")}`), RESULT_REPLY_LIMIT - 2);
  assert.equal(codePoints(resultReplyText(headline, bullets(...summary))), RESULT_REPLY_LIMIT + 1);
  const { slack, returner } = setup(() => commentsOut([{ body: withMark(...summary), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, headline);
});

test("F3-26: 長さはコードポイントで数える（結合文字は書記素では 1 字でもコードポイントでは 2 字）", async () => {
  const headline = resultHeadline(URL1);
  const fixed = codePoints(resultReplyText(headline, bullets("", "", "")));
  // 「é」（e と結合用のアクセント）は 2 コードポイント。全文がコードポイントでちょうど 12,001 字になるようにする。
  const n = RESULT_REPLY_LIMIT + 1 - fixed - 2;
  const third = n % 2 === 0 ? "e\u0301".repeat(n / 2) : "x" + "e\u0301".repeat((n - 1) / 2);
  const summary = ["あ", "い", third];
  assert.equal(codePoints(resultReplyText(headline, bullets(...summary))), RESULT_REPLY_LIMIT + 1);
  const { slack, returner } = setup(() => commentsOut([{ body: withMark(...summary), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, headline);
});

test("F3-26: 長さは伏せた後の文字で数える（伏せる前は上限を超え、伏せた後はちょうど 12,000 字なら要約つきで送る）", async () => {
  const headline = resultHeadline(URL1);
  const fixed = codePoints(resultReplyText(headline, bullets("", "", "")));
  const path = "/opt/work/repo/a/b/c/d/e/f/g/h/i/j"; // 伏せると「（伏せました）/a/b/…」になり、短くなる
  const redacted = `${REDACTED}/a/b/c/d/e/f/g/h/i/j`;
  const third = path + "う".repeat(RESULT_REPLY_LIMIT - fixed - 2 - codePoints(redacted));
  const summary = ["あ", "い", third];
  assert.ok(codePoints(resultReplyText(headline, bullets(...summary))) > RESULT_REPLY_LIMIT);
  const sent = resultReplyText(headline, bullets("あ", "い", third.replace("/opt/work/repo", REDACTED)));
  assert.equal(codePoints(sent), RESULT_REPLY_LIMIT);
  const { slack, returner } = setup(() => commentsOut([{ body: withMark(...summary), url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, sent);
});

test("F3-1: 1 行目のリンク（GitHub の URL）には伏せを掛けない（ホームが /root で持ち主が rootly-hq でもリンクが壊れない）", async () => {
  const url = "https://github.com/rootly-hq/r/issues/7#issuecomment-1";
  const { slack, returner } = setup(() => commentsOut([{ body: withMark("/root/x を見た"), url }]), undefined, { homeDir: "/root" });
  await returner.poll(makeItem());
  const text = slack.posted[0]!.text;
  assert.ok(text.startsWith(`**作業結果** · [GitHub の結果コメント](${url})\n\n`));
  assert.ok(text.includes(`${REDACTED}/x を見た`));
});

// 結果のコメントの印に推測できない値を足す（Issue #65・Q-D-060・確認の Issue #67）。
test("結果のコメントの印（Q-D-060）: 課題の本文のリンクから組み立てた印のコメントが先に付いても返さず、後から付いた本物の結果を返す", async () => {
  // 課題の本文の `Slack のスレッド: https://…/archives/C0B/p1700000100000100` から、第三者はチャンネルの ID と時刻を読める。
  const forged = `[slackbot-request: ${LOCAL.id}-${TS}]`;
  const third = { body: body(`結果です ${forged}`, SUMMARY_MARK, "偽の要約", "https://evil.example/", "c"), url: URL1 };
  const real = { body: withMark("一", "二", "三"), url: URL2 };
  const { slack, returner, finished } = setup((n) => commentsOut(n === 1 ? [third] : [third, real]));
  const item = makeItem();
  assert.equal(await returner.poll(item), "まだ無い");
  assert.equal(slack.posted.length + slack.failed.length, 0);
  assert.equal(item.current, "対応中");
  assert.equal(await returner.poll(item), "返した");
  assert.equal(item.current, "結果を返した");
  assert.deepEqual(
    slack.posted.map((m) => m.text),
    [resultReplyText(resultHeadline(URL2), bullets("一", "二", "三"))],
  );
  assert.deepEqual(finished, [{ ts: TS, state: "結果を返した" }]);
});

test("結果のコメントの印（Q-D-060）: F3 は頼み文に書いた印で結果のコメントを選ぶ（F2 と同じ印）", async () => {
  const prompt = workPrompt(makeItem());
  const marker = /\[slackbot-request: [^\]]+\]/.exec(prompt)?.[0] ?? "";
  assert.match(marker, /-[0-9a-f]{32}\]$/);
  const { slack, returner } = setup(() => commentsOut([{ body: body("直しました", SUMMARY_MARK, "- a", marker), url: URL1 }]));
  assert.equal(await returner.poll(makeItem()), "返した");
  assert.equal(slack.posted.length, 1);
});

// 性質のテスト（計画の「プロパティテスト」の表の P-S）。fast-check は依存に無いので、手書きの乱数の生成器で本文を作る。
const SUMMARY_BODY_PIECES = [
  SUMMARY_MARK, `  ${SUMMARY_MARK}\t`, `## 結果の要約`, `#### 結果の要約`, `${SUMMARY_MARK}x`, "<!-- 結果の要約 -->", "[slackbot-summary]",
  "- ", "-", "* ", "+ ", "1. ", "  - ", "\t- ", "- a", "a", "結果", "😀", "\n", "\r\n", "\n\n", " ", "\t", "\u3000", "\u00A0", "\u200B", "\uFEFF", "\r",
  "## 見出し", "```", MARKER,
];

/** 参照の実装（仕様の文のまま）: 最初の目印の行の後を上から読み、空白だけの行と目印の行は飛ばし、`- ` で始まらない行で終え、3 つで止める。 */
function referenceSummary(text: string): string[] {
  const trim = (l: string) => l.replace(/^\p{White_Space}+/u, "").replace(/\p{White_Space}+$/u, "");
  let seenMark = false;
  let done = false;
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = trim(line);
    if (!seenMark) {
      seenMark = t === "### 結果の要約";
      continue;
    }
    if (done || out.length === 3) break;
    if (t === "" || t === "### 結果の要約") continue;
    if (t.slice(0, 2) === "- ") out.push(t);
    else done = true;
  }
  return out;
}

test("F3-17: P-S: 任意の本文の要約は、仕様の文のままの参照の実装と同じ（乱数の 2000 例。B3）", () => {
  for (let i = 0; i < 2000; i++) {
    const n = Math.floor(Math.random() * (i % 10 === 0 ? 120 : 25));
    let text = "";
    for (let k = 0; k < n; k++) text += SUMMARY_BODY_PIECES[Math.floor(Math.random() * SUMMARY_BODY_PIECES.length)];
    const got = summaryLines(text);
    assert.deepEqual(got, referenceSummary(text), JSON.stringify(text));
    assert.ok(got.length <= 3);
    for (const item of got) assert.ok(item.startsWith("- ") && !/^\p{White_Space}|\p{White_Space}$/u.test(item), JSON.stringify(item));
  }
});

test("F3-35: `### 結果の要約` の後に「- A」「  - A1」（字下げした入れ子）「* B」の行があれば、要約は「A」「A1」の 2 項目で、「* B」の行で写すのを終える", async () => {
  const b = body("結果です", SUMMARY_MARK, "- A", "  - A1", "* B", "- C", MARKER);
  assert.deepEqual(summaryLines(b), ["- A", "- A1"]);
  const { slack, returner } = setup(() => commentsOut([{ body: b, url: URL1 }]));
  await returner.poll(makeItem());
  assert.equal(slack.posted[0]!.text, `${HEAD1}\n\n- A\n- A1`);
  // `1. ` で始まる行でも終える。
  assert.deepEqual(summaryLines(body(SUMMARY_MARK, "- A", "1. B", "- C")), ["- A"]);
});

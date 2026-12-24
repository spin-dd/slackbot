import assert from "node:assert/strict";
import { test } from "node:test";
import type { Routines, RoutineFireResult } from "../../worker/src/routine.js";
import { CHANNEL, comments, deliver, githubRequest, issueCreates, mentionPayload, posts, REPO, requestRecord, setup as baseSetup, slackRequest, START, USER, type Setup } from "./g1-helpers.js";

const OTHER = "U0OTHERUSER";
const SETTINGS = JSON.stringify({ allowed_users: [USER, OTHER], channels: [{ id: CHANNEL, repo: REPO, routine_approvers: [USER] }] });
const ROOT = "1700000000.000100";
const STARTED: RoutineFireResult = { kind: "started", sessionId: "session_test01", sessionUrl: "https://claude.ai/code/test01" };
const DEAL = { tool: "mcp__accounting__post", input: { path: "/deals", body: { amount: 1100 } } };

interface Fired {
  routine: "reference" | "write";
  request: { mode: string; marker: string; repo: string; issue: number; request?: string; operations?: unknown };
}

function setup(result: RoutineFireResult = STARTED, settings = SETTINGS): { s: Setup; fired: Fired[] } {
  const s = baseSetup({ settings });
  const fired: Fired[] = [];
  const api = (routine: Fired["routine"]) => ({
    async fire(text: string) {
      fired.push({ routine, request: JSON.parse(text) as Fired["request"] });
      return result;
    },
  });
  s.deps.routines = { reference: api("reference"), write: api("write") } satisfies Routines;
  return { s, fired };
}

const mention = async (s: Setup, input: Parameters<typeof mentionPayload>[0] = {}): Promise<void> => {
  const timestamp = String(Math.floor(s.deps.clock.now().getTime() / 1000));
  await deliver(s, await slackRequest(mentionPayload(input), { timestamp }));
};
const reply = (s: Setup, text: string, ts: string) => mention(s, { text: `<@UBOT0001> ${text}`, ts, thread_ts: ROOT });

async function result(s: Setup, body: string, issue = 101, action = "created"): Promise<void> {
  const comment = s.github.addComment(issue, body, "session-account");
  await deliver(s, await githubRequest("issue_comment", { action, repository: { full_name: REPO }, issue: { number: issue }, comment }));
}

const proposal = (marker: string, operations: unknown = [DEAL]): string =>
  `調べました。\n\n### 承認が必要な操作\n\n\`\`\`json\n${JSON.stringify(operations)}\n\`\`\`\n\n### 結果の要約\n- 登録案を 1 件作成\n\n${marker}`;
const lastPost = (s: Setup): string => {
  const post = posts(s).at(-1)!;
  return String(post["markdown_text"] ?? post["text"]);
};
const codeIn = (text: string): string => /承認 ([0-9a-f]{6})/.exec(text)![1]!;

async function proposed(): Promise<{ s: Setup; fired: Fired[]; code: string }> {
  const { s, fired } = setup();
  await mention(s);
  await result(s, proposal(fired[0]!.request.marker));
  return { s, fired, code: codeIn(lastPost(s)) };
}

test("G6-1: Routines のチャンネルで依頼すると、課題を立てて参照用の Routine を 1 回起動し、作業を頼むコメントを付けない", async () => {
  const { s, fired } = setup();
  await mention(s);
  await mention(s);
  assert.equal(issueCreates(s).length, 1);
  assert.equal(comments(s).length, 0);
  assert.equal(fired.length, 1);
  assert.equal(fired[0]!.routine, "reference");
  const { marker, ...request } = fired[0]!.request;
  assert.deepEqual(request, { version: 1, mode: "reference", repo: REPO, issue: 101, request: " README を直して" });
  assert.match(marker, /^\[slackbot-request: C012ABCDEF-1700000000\.000100-[0-9a-f]{32}\]$/);
  assert.ok(!JSON.stringify(s.deps.github.calls).includes(marker), "印を課題に書かない");
  assert.equal((await requestRecord(s)).state, "作業中");
});

test("G6-2: 許可リストの人なら、承認できる人でなくても依頼でき、許可リストに無い人には反応しない", async () => {
  const { s, fired } = setup();
  await mention(s, { user: OTHER });
  assert.deepEqual(fired.map((f) => f.routine), ["reference"]);
  await mention(s, { user: "U0STRANGER", ts: "1700000001.000100" });
  assert.equal(issueCreates(s).length, 1);
});

test("G6-3: 依頼の印を含む新しいコメントで、結果の要約をスレッドに 1 回返す", async () => {
  const { s, fired } = setup();
  await mention(s);
  const { marker } = fired[0]!.request;
  await result(s, "印の無いコメント");
  await result(s, `編集\n${marker}`, 101, "edited");
  await result(s, `別の課題\n${marker}`, 102);
  assert.equal((await requestRecord(s)).state, "作業中");
  const body = `結果\n\n### 結果の要約\n- 残高は 10 円\n\n${marker}`;
  await result(s, body);
  await result(s, body);
  assert.equal((await requestRecord(s)).state, "結果を返した");
  assert.equal(posts(s).filter((p) => String(p["markdown_text"]).includes("残高は 10 円")).length, 1);
});

test("G6-4: Routine が起動を断ったら失敗を返し、起動したか分からなければ送り直さずに結果を待つ", async () => {
  const rejected = setup({ kind: "rejected", status: 429 });
  await mention(rejected.s);
  assert.equal((await requestRecord(rejected.s)).state, "失敗した");
  assert.match(lastPost(rejected.s), /作業を開始できませんでした/);
  const unknown = setup({ kind: "unknown", reason: "状態 500" });
  await mention(unknown.s);
  assert.equal(unknown.fired.length, 1);
  assert.equal((await requestRecord(unknown.s)).state, "作業中");
  await result(unknown.s, `結果\n${unknown.fired[0]!.request.marker}`);
  assert.equal((await requestRecord(unknown.s)).state, "結果を返した");
});

test("G6-5: 結果の知らせが届かないまま待つ時間を過ぎたら、見回りが課題のコメントから結果を返し、無ければ失敗にする", async () => {
  for (const written of [true, false]) {
    const { s, fired } = setup();
    await mention(s);
    if (written) s.github.addComment(101, `結果\n${fired[0]!.request.marker}`, "session-account");
    s.deps.clock.advance(3_602_000);
    await s.receptionist.patrol({ scheduledTime: START.getTime(), cron: "*/5 * * * *" });
    assert.equal((await requestRecord(s)).state, written ? "結果を返した" : "失敗した");
    if (!written) assert.match(lastPost(s), /結果を確認できませんでした/);
  }
});

test("G6-6: 登録案の全文と番号を返し、承認の後だけ、同じ操作を渡して書き込み用の Routine を 1 回起動する", async () => {
  const { s, fired, code } = await proposed();
  assert.match(lastPost(s), /mcp__accounting__post[\s\S]*"amount": 1100/);
  assert.equal(fired.filter((f) => f.routine === "write").length, 0);
  await reply(s, `承認 ${code}`, "1700000100.000100");
  await reply(s, `承認 ${code}`, "1700000101.000100");
  const writes = fired.filter((f) => f.routine === "write");
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.request.mode, "write");
  assert.deepEqual(writes[0]!.request.operations, [DEAL]);
  await result(s, `登録しました。\n${writes[0]!.request.marker}`);
  assert.equal((await requestRecord(s, "1700000100.000100")).state, "結果を返した");
  await reply(s, `承認 ${code}`, "1700000102.000100");
  assert.equal(fired.filter((f) => f.routine === "write").length, 1);
  assert.match(lastPost(s), /番号が違うか、期限が切れています/);
});

test("G6-7: 番号の違う承認・番号の無い承認・ほかの人の承認では起動しない", async () => {
  const { s, fired, code } = await proposed();
  await reply(s, `承認 ${code === "000000" ? "000001" : "000000"}`, "1700000100.000100");
  for (const [i, text] of ["承認します", "承認 12345", "承認 xyz", "承認 123 456", "承認 12-34", `承認：${code}`, `承認 ${code}!`, `承認 ${code} ください`, `承認 ${code} します`].entries()) {
    await reply(s, text, `17000002${10 + i}.000100`);
    assert.match(lastPost(s), /「承認 <番号>」の形で/, text);
  }
  await mention(s, { user: OTHER, text: `<@UBOT0001> 承認 ${code}`, ts: "1700000102.000100", thread_ts: ROOT });
  assert.match(lastPost(s), /承認できる人に設定されていません/);
  assert.equal(fired.length, 1);
  await reply(s, `承認 ${code}`, "1700000103.000100");
  assert.equal(fired.at(-1)!.routine, "write", "ほかの人の承認で番号を無効にしない");
});

test("G6-8: 登録案の後に続きの依頼をすると、前の案は承認できない", async () => {
  const { s, fired, code } = await proposed();
  await reply(s, "金額を直して", "1700000100.000100");
  await result(s, `直す必要はありません\n${fired[1]!.request.marker}`);
  await reply(s, `承認 ${code}`, "1700000200.000100");
  assert.deepEqual(fired.map((f) => f.routine), ["reference", "reference"]);
});

test("G6-9: 形の違う登録案には番号を付けず、登録できないことを返す", async () => {
  const { s, fired } = setup();
  await mention(s);
  await result(s, proposal(fired[0]!.request.marker, [{ tool: "Bash", input: {} }]));
  assert.match(lastPost(s), /登録案の形式が正しくない/);
  assert.doesNotMatch(lastPost(s), /承認 [0-9a-f]{6}/);
});

test("G6-10: 書き込みの結果を確認できなければ、登録先の確認を案内する", async () => {
  const { s, code } = await proposed();
  await reply(s, `承認 ${code}`, "1700000100.000100");
  s.deps.clock.advance(3_602_000);
  await s.receptionist.patrol({ scheduledTime: START.getTime(), cron: "*/5 * * * *" });
  assert.match(lastPost(s), /登録が完了したか確認できませんでした/);
});

test("G6-12: 承認できる人を空にしたチャンネルでは、登録案に番号を付けない", async () => {
  const { s, fired } = setup(STARTED, SETTINGS.replace(`["${USER}"]}]`, "[]}]"));
  await mention(s);
  await result(s, proposal(fired[0]!.request.marker));
  assert.match(lastPost(s), /承認できる人が設定されていない/);
  assert.doesNotMatch(lastPost(s), /承認 [0-9a-f]{6}/);
});

test("G6-13: 「承認」で始まる質問は続きの依頼にし、依頼が動いている間の番号の無い承認は断る", async () => {
  const { s, fired } = await proposed();
  await reply(s, "承認済みの件数を教えて", "1700000100.000100");
  assert.deepEqual(fired.map((f) => f.routine), ["reference", "reference"]);
  await reply(s, "承認します", "1700000101.000100");
  assert.match(lastPost(s), /前の依頼が動いています/);
});

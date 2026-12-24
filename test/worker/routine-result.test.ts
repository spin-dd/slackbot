import assert from "node:assert/strict";
import { test } from "node:test";
import { ApprovalDesk, isMalformedApproval, operationsText, parseApproval, PROPOSAL_LIMIT, PROPOSAL_MARK, readProposal, type Operation } from "../../worker/src/approval.js";
import { isRoutineResult, readCreatedComment } from "../../worker/src/routine-result.js";
import { FakeClock, FakeStateStorage } from "./fakes.js";

const MARKER = "[slackbot-request: C1-1.0-nonce]";
const expected = { repo: "Owner/Repo", issue: 7, marker: MARKER };

function payload(over: { action?: string; repo?: string; issue?: number; login?: string; body?: string } = {}) {
  return {
    action: over.action ?? "created",
    repository: { full_name: over.repo ?? "owner/repo" },
    issue: { number: over.issue ?? 7 },
    comment: { id: 11, html_url: "https://github.com/owner/repo/issues/7#issuecomment-11", user: { login: over.login ?? "Owner" }, body: over.body ?? `結果\n\n${MARKER}` },
  };
}

function matches(p: unknown): boolean {
  const comment = readCreatedComment(p);
  return comment !== undefined && isRoutineResult(comment, expected);
}

test("Routine の結果: 課題と依頼の印がそろったコメントだけを結果にする", () => {
  assert.equal(matches(payload()), true);
  assert.equal(matches(payload({ body: "結果" })), false, "印の無いコメント");
  assert.equal(matches(payload({ issue: 8 })), false);
  assert.equal(matches(payload({ repo: "owner/other" })), false);
  assert.equal(matches(payload({ action: "edited" })), false, "後からの編集");
  assert.equal(matches({ action: "created" }), false);
});

const OPERATIONS: Operation[] = [{ tool: "mcp__accounting__post", input: { path: "/deals", body: { amount: 1100 } } }];
const proposalComment = (json: string) => `調査しました。\n\n${PROPOSAL_MARK}\n\n\`\`\`json\n${json}\n\`\`\`\n\n### 結果の要約\n- 登録案を作成\n\n${MARKER}`;

const APPROVERS = ["U0OWNER"];

function desk() {
  const storage = new FakeStateStorage();
  const clock = new FakeClock(new Date("2026-01-01T00:00:00Z"));
  return { desk: new ApprovalDesk(storage, clock), clock };
}

test("承認: 結果のコメントから登録案の操作を取り出し、形の違うもの・多すぎるもの・長すぎるものは承認の対象にしない", () => {
  assert.deepEqual(readProposal(proposalComment(JSON.stringify(OPERATIONS))), { kind: "proposal", operations: OPERATIONS });
  assert.deepEqual(readProposal("結果だけ"), { kind: "none" });
  const invalid = [
    "取引を 1 件登録する",
    "[]",
    JSON.stringify([{ tool: "Bash", input: { command: "ls" } }]),
    JSON.stringify([{ tool: "mcp__accounting__post", input: "x" }]),
    JSON.stringify([{ ...OPERATIONS[0], note: "実際は 2 件登録する" }]),
    JSON.stringify(Array.from({ length: 11 }, () => OPERATIONS[0])),
    JSON.stringify([{ tool: "mcp__accounting__post", input: { memo: "あ".repeat(PROPOSAL_LIMIT) } }]),
  ];
  for (const json of invalid) assert.deepEqual(readProposal(proposalComment(json)), { kind: "invalid" }, json.slice(0, 80));
});

test("承認: 表示する文は、値に囲みの記号・改行・見えない文字があっても、承認する操作の全部を示す", () => {
  const text = operationsText([{ tool: "mcp__accounting__post", input: { memo: "```\n1 円\u202e\u200b" } }]);
  assert.equal(text.match(/```/g)?.length, 2);
  assert.match(text, /\\u0060\\u0060\\u0060\\n1 円\\u202e\\u200b/);
});

test("承認: 表示する文は、Slack の記法・文字参照・表示されない文字をエスケープし、JSON として元の値に戻る", () => {
  const input = { memo: "<!channel> <https://example.com|1 円> &lt; \u3164\u034f" };
  const text = operationsText([{ tool: "mcp__accounting__post", input }]);
  assert.doesNotMatch(text, /[<>&\u3164\u034f]/);
  assert.deepEqual(JSON.parse(text.split("```")[1]!), input);
});

test("承認: 「承認 <番号>」だけを承認とし、条件や質問の付いた文は承認にしない", () => {
  assert.equal(parseApproval(" 承認 0a1b2c。"), "0a1b2c");
  assert.equal(parseApproval("承認　０Ａ１Ｂ２Ｃ"), "0a1b2c");
  for (const text of ["承認", "OK", "承認 0a1b2c ただし金額は直して", "承認 0a1b2c でいい？", "承認しない 0a1b2c"]) assert.equal(parseApproval(text), undefined, text);
});

test("承認: 空白が長く続く文でも、書き間違いの判定がすぐに終わる", () => {
  const started = performance.now();
  assert.equal(isMalformedApproval(`承認${" !".repeat(20_000)}件`), false);
  assert.ok(performance.now() - started < 100);
});

test("承認: 承認できる人が提示中の番号を返したときだけ、提示した本文を 1 回だけ渡す", async () => {
  const { desk: d } = desk();
  const code = await d.propose("C1:1.0", OPERATIONS);
  assert.deepEqual(await d.approve("C1:1.0", "U0OTHER", code!, APPROVERS), { kind: "not-approver" });
  assert.deepEqual(await d.approve("C1:1.0", "U0OWNER", "ffffff", APPROVERS), { kind: "not-current" });
  assert.deepEqual(await d.approve("C1:2.0", "U0OWNER", code!, APPROVERS), { kind: "not-current" }, "別のスレッド");
  const results = await Promise.all([d.approve("C1:1.0", "u0owner", code!, APPROVERS), d.approve("C1:1.0", "U0OWNER", code!, APPROVERS)]);
  assert.deepEqual(results, [{ kind: "approved", operations: OPERATIONS }, { kind: "not-current" }]);
});

test("承認: 案が変わるか取り下げられたら、前の番号では承認できない", async () => {
  const { desk: d } = desk();
  const first = await d.propose("C1:1.0", OPERATIONS);
  const second = await d.propose("C1:1.0", OPERATIONS);
  assert.notEqual(first, second, "同じ本文でも提示ごとに番号を変える");
  assert.deepEqual(await d.approve("C1:1.0", "U0OWNER", first!, APPROVERS), { kind: "not-current" });
  await d.withdraw("C1:1.0");
  assert.deepEqual(await d.approve("C1:1.0", "U0OWNER", second!, APPROVERS), { kind: "not-current" });
});

test("承認: 24 時間ちょうどまで有効で、過ぎたら承認できない", async () => {
  const day = 24 * 60 * 60 * 1000;
  const onTime = desk();
  const a = await onTime.desk.propose("C1:1.0", OPERATIONS);
  onTime.clock.advance(day);
  assert.equal((await onTime.desk.approve("C1:1.0", "U0OWNER", a!, APPROVERS)).kind, "approved");
  const late = desk();
  const b = await late.desk.propose("C1:1.0", OPERATIONS);
  late.clock.advance(day + 1);
  assert.deepEqual(await late.desk.approve("C1:1.0", "U0OWNER", b!, APPROVERS), { kind: "not-current" });
});

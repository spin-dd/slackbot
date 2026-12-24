import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { routineText, type RoutineRequest } from "../worker/src/routine.js";

const TEMPLATE = fileURLToPath(new URL("../../cloud/routine/.claude", import.meta.url));
const READ = "mcp__accounting__get";
const WRITE = "mcp__accounting__post";
const comment = (issue: number, body: string, repo = "owner/repo") => ({ command: `gh api repos/${repo}/issues/${issue}/comments -f body='${body}'`, description: "結果を投稿する" });
const DEAL = { path: "/deals", body: { amount: 1100, partner: "A" } };
const base = { marker: "[slackbot-request: C1-1.0-n]", repo: "Owner/Repo", issue: 7 };
const writeRequest: RoutineRequest = { ...base, mode: "write", operations: [{ tool: WRITE, input: DEAL }] };
const readRequest: RoutineRequest = { ...base, mode: "reference", request: "試算表を調べて" };

function session(t: TestContext, request: RoutineRequest | undefined, remote = "true", damage: (dir: string) => void = () => undefined) {
  const dir = mkdtempSync(join(tmpdir(), "routine-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(TEMPLATE, join(dir, ".claude"), { recursive: true });
  const policyPath = join(dir, ".claude", "slackbot-routine.json");
  const policy = JSON.parse(readFileSync(policyPath, "utf8")) as Record<string, unknown>;
  writeFileSync(policyPath, JSON.stringify({ ...policy, read: [READ] }));
  mkdirSync(join(dir, "tmp"));
  const transcript = join(dir, "transcript.jsonl");
  const text = request === undefined ? "調べて" : `保存した指示\n<routine-fire-payload>\n${routineText(request)}\n</routine-fire-payload>`;
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } })}\n`);
  damage(dir);
  return (tool_name: string, tool_input: unknown): number | null =>
    spawnSync(process.execPath, [join(dir, ".claude", "hooks", "slackbot-routine-guard.mjs")], {
      input: JSON.stringify({ session_id: "session-1", transcript_path: transcript, tool_name, tool_input }),
      env: { ...process.env, CLAUDE_CODE_REMOTE: remote, TMPDIR: join(dir, "tmp") },
    }).status;
}

const ALLOWED = 0;
const DENIED = 2;

test("G6-20: 書き込み用のセッションは、承認された操作と tool も入力も同じ呼び出しだけを 1 回実行できる", (t) => {
  const call = session(t, writeRequest);
  assert.equal(call(WRITE, { ...DEAL, body: { ...DEAL.body, amount: 1101 } }), DENIED);
  assert.equal(call(WRITE, { ...DEAL, company: 2 }), DENIED);
  assert.equal(call("mcp__accounting__delete", DEAL), DENIED);
  assert.equal(call(READ, {}), DENIED, "参照用の設定は適用しない");
  assert.equal(call(WRITE, { body: { partner: "A", amount: 1100 }, path: "/deals" }), ALLOWED);
  assert.equal(call(WRITE, DEAL), DENIED);
  assert.equal(call("Bash", comment(7, "登録しました")), ALLOWED);
});

test("G6-21: 参照用のセッションは、設定した参照の tool と、その課題へのコメントだけを実行できる", (t) => {
  const call = session(t, readRequest);
  assert.equal(call(READ, { path: "/deals" }), ALLOWED);
  assert.equal(call("Read", { file_path: "README.md" }), ALLOWED);
  assert.equal(call("Bash", comment(7, "結果\n\n```json\n[]\n```\n$(date) `id` \"a\" \\")), ALLOWED);
  const rejected = [
    comment(8, "結果"),
    comment(7, "結果", "owner/other"),
    comment(7, "結果' ; date; echo '"),
    comment(7, "結果'$(date)'"),
    { command: `${comment(7, "結果").command}\ndate` },
    { command: `${comment(7, "結果").command} --hostname example.com` },
    { command: `date; ${comment(7, "結果").command}` },
    { command: "gh api repos/owner/repo/issues/7/comments -F body=@/etc/hosts" },
  ];
  for (const input of rejected) assert.equal(call("Bash", input), DENIED, input.command);
  for (const tool of [WRITE, "Bash", "Write", "Edit", "Agent"]) assert.equal(call(tool, DEAL), DENIED, tool);
});

test("G6-22: Slack の依頼を確認できないクラウドのセッションでは拒否し、手元のセッションには影響しない", (t) => {
  assert.equal(session(t, undefined)(READ, {}), DENIED);
  assert.equal(session(t, undefined, "")(WRITE, DEAL), ALLOWED);
  assert.equal(session(t, readRequest, "")(WRITE, DEAL), DENIED, "クラウドの環境変数が無くても、Slack の依頼なら検査する");
});

test("G6-23: 設定・セッションの記録・実行済みの記録を扱えないときは、hook 自身が拒否する", (t) => {
  const policy = (text: string) => (dir: string) => writeFileSync(join(dir, ".claude", "slackbot-routine.json"), text);
  assert.equal(session(t, readRequest, "true", policy("{"))(READ, {}), DENIED);
  assert.equal(session(t, readRequest, "true", policy(JSON.stringify({ read: READ })))(READ, {}), DENIED);
  assert.equal(session(t, readRequest, "true", (dir) => rmSync(join(dir, "transcript.jsonl")))(READ, {}), DENIED);
  assert.equal(session(t, writeRequest, "true", (dir) => rmSync(join(dir, "tmp"), { recursive: true }))(WRITE, DEAL), DENIED);
});

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const LOCAL_READ_TOOLS = new Set(["Read", "Glob", "Grep", "Skill", "ToolSearch", "TodoWrite"]);
const PAYLOAD = /<routine-fire-payload[^>]*>([\s\S]*?)<\/routine-fire-payload>/g;

function deny(reason) {
  process.stderr.write(`slackbot: ${reason}\n`);
  process.exit(2);
}

function messageText(entry) {
  if (entry?.type !== "user") return "";
  const content = entry.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block?.type === "text").map((block) => block.text).join("\n");
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function firedRequest(transcript) {
  for (const line of transcript.split("\n")) {
    const text = messageText(parseJson(line));
    const requests = [...text.matchAll(PAYLOAD)]
      .map(([, inner]) => parseJson(inner.slice(inner.indexOf("{"), inner.lastIndexOf("}") + 1)))
      .filter((request) => request?.version === 1);
    if (requests.length === 1) return requests[0];
    if (requests.length > 1) return undefined;
  }
  return undefined;
}

function isResultComment(policy, request, { tool_name: tool, tool_input: input }) {
  const { comment } = policy;
  if (tool !== comment?.tool) return false;
  const repo = `${input?.[comment.owner]}/${input?.[comment.repo]}`;
  return repo.toLowerCase() === request.repo.toLowerCase() && Number(input?.[comment.issue]) === request.issue;
}

function claim(sessionId, index) {
  try {
    writeFileSync(join(tmpdir(), `slackbot-routine-${sessionId.replace(/[^A-Za-z0-9_-]/g, "_")}-${index}`), "", { flag: "wx" });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

const isCloud = process.env.CLAUDE_CODE_REMOTE === "true";
process.on("uncaughtException", (error) => deny(`検査を実行できないため、拒否しました（${error.name}）。`));

const call = JSON.parse(readFileSync(0, "utf8"));
if (!isCloud && !existsSync(call.transcript_path)) process.exit(0);
const request = firedRequest(readFileSync(call.transcript_path, "utf8"));
if (!isCloud && request === undefined) process.exit(0);

const policy = JSON.parse(readFileSync(new URL("../slackbot-routine.json", import.meta.url), "utf8"));
if (!Array.isArray(policy.read)) deny("slackbot-routine.json の read が配列でないため、拒否しました。");
if (request === undefined) deny("Slack の依頼を確認できないため、tool の実行を拒否しました。");
if (LOCAL_READ_TOOLS.has(call.tool_name) || (request.mode !== "write" && policy.read.includes(call.tool_name))) process.exit(0);
if (isResultComment(policy, request, call)) process.exit(0);
if (request.mode !== "write") deny(`${call.tool_name} は参照用の設定にないため、拒否しました。書き込みは「### 承認が必要な操作」の登録案に書いてください。`);

const matching = request.operations.flatMap((operation, index) =>
  operation.tool === call.tool_name && isDeepStrictEqual(operation.input, call.tool_input) ? [index] : [],
);
if (matching.length === 0) deny(`${call.tool_name} の入力が承認された操作と一致しないため、拒否しました。内容を変更せず、結果のコメントに記録してください。`);
if (!matching.some((index) => claim(call.session_id, index))) deny(`${call.tool_name} の承認された操作は実行済みのため、拒否しました。`);

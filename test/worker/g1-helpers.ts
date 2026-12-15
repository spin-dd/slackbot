// G1 のテストの助け（*.test.ts でないので npm test は単独では拾わない。node:test を読み込まない）。
import type { GitHubApiResult } from "../../worker/src/deps.js";
import { redactingLogger, type Logger } from "../../worker/src/log.js";
import { Receptionist, type Handled, type MessageRecord, type RequestRecord, messageKey } from "../../worker/src/reception.js";
import { readSettings } from "../../worker/src/settings.js";
import { createGitHubSignatureVerifier, createSlackSignatureVerifier, signGitHub, signSlack } from "../../worker/src/signature.js";
import { createFakeWorkerDeps, type GitHubCall, type SlackCall } from "./fakes.js";

export const SIGNING_SECRET = "signing-secret-test";
export const WEBHOOK_SECRET = "webhook-secret-test";
export const BOT = "UBOT0001";
export const CHANNEL = "C012ABCDEF";
export const USER = "U012ABCDEF";
export const REPO = "owner/work";
/** 受付の時計の始まり（エポックの秒 1700000000）。 */
export const START = new Date(1_700_000_000_000);

export const SETTINGS_JSON = JSON.stringify({ allowed_users: [USER], channels: [{ id: CHANNEL, repo: REPO }] });

export class MemoryLogger implements Logger {
  readonly lines: string[] = [];
  log(line: string): void {
    this.lines.push(line);
  }
}

/** 偽の GitHub の課題のコメント（REST の issue comment の形のうち、受付が読む値）。 */
export interface FakeComment {
  id: number;
  body: string;
  html_url: string;
  user: { login: string };
}

/** 受付が付けるコメントのアカウント（利用者のトークン）。 */
export const RECEPTION_LOGIN = "owner-user";

/** 本物の GitHub の課題と同じ形で答える偽物の振る舞い。コメントは課題ごとに覚え、ID は 1 件ずつ変える。 */
export function githubBehavior(): {
  respond: (call: GitHubCall) => GitHubApiResult | Promise<GitHubApiResult>;
  issues: number;
  /** 課題の番号ごとのコメント（付いた順）。 */
  comments: Map<number, FakeComment[]>;
  /** 課題にコメントを足す（作業や第三者が付けたコメント）。 */
  addComment: (issue: number, body: string, login: string) => FakeComment;
} {
  let nextCommentId = 5000;
  const state = {
    issues: 0,
    comments: new Map<number, FakeComment[]>(),
    addComment(issue: number, body: string, login: string): FakeComment {
      nextCommentId++;
      const c: FakeComment = { id: nextCommentId, body, html_url: `https://github.com/${REPO}/issues/${issue}#issuecomment-${nextCommentId}`, user: { login } };
      const list = state.comments.get(issue) ?? [];
      list.push(c);
      state.comments.set(issue, list);
      return c;
    },
    respond(call: GitHubCall): GitHubApiResult {
      if (call.method === "POST" && /^\/repos\/[^/]+\/[^/]+\/issues$/.test(call.path)) {
        state.issues++;
        const n = 100 + state.issues;
        return { status: 201, body: { number: n, html_url: `https://github.com/${REPO}/issues/${n}` } };
      }
      const post = /\/issues\/(\d+)\/comments$/.exec(call.path);
      if (call.method === "POST" && post !== null) {
        const c = state.addComment(Number(post[1]), String((call.body as Record<string, unknown>)["body"]), RECEPTION_LOGIN);
        return { status: 201, body: c };
      }
      const get = /\/issues\/(\d+)\/comments\?per_page=(\d+)&page=(\d+)$/.exec(call.path);
      if (call.method === "GET" && get !== null) {
        const all = state.comments.get(Number(get[1])) ?? [];
        const per = Number(get[2]);
        const page = Number(get[3]);
        return { status: 200, body: all.slice((page - 1) * per, page * per) };
      }
      return { status: 404, body: { message: "Not Found" } };
    },
  };
  return state;
}

export function slackBehavior(call: SlackCall) {
  if (call.method === "chat.getPermalink") {
    return { status: 200, body: { ok: true, permalink: `https://example.slack.com/archives/${String(call.args["channel"])}/p${String(call.args["message_ts"]).replace(".", "")}` } };
  }
  return { status: 200, body: { ok: true } };
}

export interface Setup {
  deps: ReturnType<typeof createFakeWorkerDeps>;
  logger: MemoryLogger;
  receptionist: Receptionist;
  github: ReturnType<typeof githubBehavior>;
}

export function setup(options: { settings?: string; secrets?: string[] } = {}): Setup {
  const deps = createFakeWorkerDeps(START);
  deps.verifySlack = createSlackSignatureVerifier(SIGNING_SECRET) as typeof deps.verifySlack;
  deps.verifyGitHub = createGitHubSignatureVerifier(WEBHOOK_SECRET) as typeof deps.verifyGitHub;
  const github = githubBehavior();
  deps.github.respond = (call) => github.respond(call);
  deps.slack.respond = slackBehavior;
  const logger = new MemoryLogger();
  const settings = readSettings({ SLACKBOT_SETTINGS: options.settings ?? SETTINGS_JSON });
  const receptionist = new Receptionist(deps, settings, redactingLogger(logger, options.secrets ?? []), { secrets: options.secrets ?? [] });
  return { deps, logger, receptionist, github };
}

export interface MentionInput {
  channel?: string;
  user?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
}

export function mentionPayload(input: MentionInput = {}): Record<string, unknown> {
  const event: Record<string, unknown> = {
    type: "app_mention",
    channel: input.channel ?? CHANNEL,
    user: input.user ?? USER,
    text: input.text ?? `<@${BOT}> README を直して`,
    ts: input.ts ?? "1700000000.000100",
  };
  if (input.thread_ts !== undefined) event["thread_ts"] = input.thread_ts;
  return { type: "event_callback", authorizations: [{ user_id: BOT }], event };
}

/** 署名した Slack のリクエスト。timestamp は秒（既定は受付の時計の今）。 */
export async function slackRequest(
  payload: unknown,
  options: { timestamp?: string; signature?: string | null; secret?: string } = {},
): Promise<Request> {
  const body = JSON.stringify(payload);
  const timestamp = options.timestamp ?? String(Math.floor(START.getTime() / 1000));
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Slack-Request-Timestamp": timestamp };
  const signature = options.signature === undefined ? await signSlack(options.secret ?? SIGNING_SECRET, timestamp, body) : options.signature;
  if (signature !== null) headers["X-Slack-Signature"] = signature;
  return new Request("https://reception.internal/event", { method: "POST", headers, body });
}

export async function githubRequest(event: string, payload: unknown, secret = WEBHOOK_SECRET): Promise<Request> {
  const body = JSON.stringify(payload);
  return new Request("https://reception.internal/event", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-GitHub-Event": event, "X-Hub-Signature-256": await signGitHub(secret, body) },
    body,
  });
}

/** 受付に渡し、応答の後の処理まで走らせる。 */
export async function deliver(s: Setup, request: Request): Promise<Handled> {
  const handled = await s.receptionist.handle(request);
  if (handled.after !== undefined) await handled.after();
  return handled;
}

export async function record(s: Setup, ts = "1700000000.000100", channel = CHANNEL): Promise<MessageRecord | undefined> {
  return s.deps.storage.get<MessageRecord>(messageKey(channel, ts));
}

export async function requestRecord(s: Setup, ts = "1700000000.000100", channel = CHANNEL): Promise<RequestRecord> {
  const r = await record(s, ts, channel);
  if (r === undefined || r.kind !== "request") throw new Error("依頼の記録が無い");
  return r;
}

export function posts(s: Setup): Array<Readonly<Record<string, unknown>>> {
  return s.deps.slack.calls.filter((c) => c.method === "chat.postMessage").map((c) => c.args);
}

export function issueCreates(s: Setup): GitHubCall[] {
  return s.deps.github.calls.filter((c) => c.method === "POST" && /\/issues$/.test(c.path));
}

export function comments(s: Setup): GitHubCall[] {
  return s.deps.github.calls.filter((c) => c.method === "POST" && /\/comments$/.test(c.path));
}

export function bodyOf(call: GitHubCall): Record<string, string> {
  return call.body as Record<string, string>;
}

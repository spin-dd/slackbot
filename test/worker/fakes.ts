// 受付（Worker）のテストが渡す偽物の口。本物（worker/src/real.ts）を作らずに、受付の機能のコードを走らせる。
import type {
  Clock,
  GitHubApi,
  GitHubApiResult,
  GitHubMethod,
  GitHubSignatureVerifier,
  GitHubSignedRequest,
  HttpSend,
  ScheduledTick,
  SlackApi,
  SlackApiResult,
  SlackSignatureVerifier,
  SlackSignedRequest,
  StateStorage,
  WorkerDeps,
} from "../../worker/src/deps.js";

/**
 * 偽の時計。sleep は実時間を使わない:
 * - autoSleep が真（既定）なら、次の setImmediate で時計を ms 進めて返す（その前に取り消されたら進めずに返す）。
 *   その間に決着する偽物の呼び出し（マイクロタスクで返るもの）は、期限より先に決着する。
 * - 偽なら、advance で時計が期限を越えるまで返さない（決着しない呼び出しと期限の順をテストが決める）。
 */
export class FakeClock implements Clock {
  autoSleep = true;
  /** sleep に渡された長さ（呼ばれた順）。 */
  readonly sleeps: number[] = [];
  private pending: Array<{ until: number; resolve: () => void }> = [];
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current);
  }
  /** 時計を進める（実時間を使わない）。期限を越えた手動の待ちを返す。 */
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
    const now = this.current.getTime();
    const due = this.pending.filter((p) => p.until <= now);
    this.pending = this.pending.filter((p) => p.until > now);
    for (const p of due) p.resolve();
  }
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    this.sleeps.push(ms);
    return new Promise<void>((resolve) => {
      if (signal?.aborted === true) return resolve();
      if (this.autoSleep) {
        setImmediate(() => {
          if (signal?.aborted !== true) this.advance(ms);
          resolve();
        });
        return;
      }
      const entry = { until: this.current.getTime() + ms, resolve };
      this.pending.push(entry);
      signal?.addEventListener(
        "abort",
        () => {
          this.pending = this.pending.filter((p) => p !== entry);
          resolve();
        },
        { once: true },
      );
    });
  }
}

export interface SlackCall {
  method: string;
  args: Readonly<Record<string, unknown>>;
}

export class FakeSlackApi implements SlackApi {
  readonly calls: SlackCall[] = [];
  /** 応答を決める（既定は ok: true）。投げれば、届かなかったことになる。Promise を返せば、応答を遅らせられる。 */
  respond: (call: SlackCall) => SlackApiResult | Promise<SlackApiResult> = () => ({ status: 200, body: { ok: true } });
  async call(method: string, args: Readonly<Record<string, unknown>>): Promise<SlackApiResult> {
    const call = { method, args: structuredClone(args) };
    this.calls.push(call);
    return this.respond(call);
  }
}

export interface GitHubCall {
  method: GitHubMethod;
  path: string;
  body: unknown;
}

export class FakeGitHubApi implements GitHubApi {
  readonly calls: GitHubCall[] = [];
  /** 応答を決める（既定は 200 で本文なし）。投げれば、届かなかったことになる。Promise を返せば、応答を遅らせられる。 */
  respond: (call: GitHubCall) => GitHubApiResult | Promise<GitHubApiResult> = () => ({ status: 200, body: null });
  async request(method: GitHubMethod, path: string, body?: unknown): Promise<GitHubApiResult> {
    const call = { method, path, body: body === undefined ? undefined : structuredClone(body) };
    this.calls.push(call);
    return this.respond(call);
  }
}

/** 署名の確かめの偽物。accept の値をそのまま返し、受けたものを残す。 */
export class FakeSlackVerifier implements SlackSignatureVerifier {
  accept = true;
  readonly seen: SlackSignedRequest[] = [];
  async verify(request: SlackSignedRequest): Promise<boolean> {
    this.seen.push(request);
    return this.accept;
  }
}

export class FakeGitHubVerifier implements GitHubSignatureVerifier {
  accept = true;
  readonly seen: GitHubSignedRequest[] = [];
  async verify(request: GitHubSignedRequest): Promise<boolean> {
    this.seen.push(request);
    return this.accept;
  }
}

/**
 * Durable Objects の保存の偽物（1 つのプロセスの中の Map）。本物と同じく値を構造化複製で持ち、list は鍵の順に返す。
 * 本物の入力の門（1 つのオブジェクトの処理が重ならない）は写さない。
 */
export class FakeStateStorage implements StateStorage {
  private readonly data = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    return this.data.has(key) ? structuredClone(this.data.get(key) as T) : undefined;
  }
  async put<T>(key: string, value: T): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<boolean> {
    return this.data.delete(key);
  }
  async list<T>(options: { prefix?: string } = {}): Promise<Map<string, T>> {
    const prefix = options.prefix ?? "";
    const keys = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
    return new Map(keys.map((k) => [k, structuredClone(this.data.get(k) as T)]));
  }
}

/** 送信の口の偽物。送られた Request を残し、respond の Response を返す。本物（fetch）には繋がない。 */
export function createFakeSend(respond: (request: Request) => Response = () => new Response("{}", { status: 200 })): HttpSend & {
  sent: Request[];
} {
  const sent: Request[] = [];
  const send = async (request: Request) => {
    sent.push(request);
    return respond(request);
  };
  return Object.assign(send, { sent });
}

/** Cron Triggers の偽の知らせ。時計の今の時刻を予定の時刻にする。 */
export function scheduledTick(clock: Clock, cron = "*/10 * * * *"): ScheduledTick {
  return { scheduledTime: clock.now().getTime(), cron };
}

export function createFakeWorkerDeps(start = new Date("2026-01-01T00:00:00Z")): WorkerDeps & {
  clock: FakeClock;
  slack: FakeSlackApi;
  github: FakeGitHubApi;
  verifySlack: FakeSlackVerifier;
  verifyGitHub: FakeGitHubVerifier;
  storage: FakeStateStorage;
} {
  return {
    clock: new FakeClock(start),
    slack: new FakeSlackApi(),
    github: new FakeGitHubApi(),
    verifySlack: new FakeSlackVerifier(),
    verifyGitHub: new FakeGitHubVerifier(),
    storage: new FakeStateStorage(),
  };
}

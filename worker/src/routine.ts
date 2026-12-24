// Routine（claude.ai の定期タスク）を API で起動する（#276）。
// 契約の正: https://platform.claude.com/docs/en/api/claude-code/routines-fire
// API には冪等キーが無く、成功した要求ごとに別のセッションが起動する。
import type { Operation } from "./approval.js";
import type { Clock, HttpSend, StateStorage } from "./deps.js";
import { errorText } from "./log.js";

export type RoutineFireResult =
  | { kind: "started"; sessionId: string; sessionUrl: string }
  /** Anthropic が要求を断った。セッションは起動していない。 */
  | { kind: "rejected"; status: number; retryAfterSeconds?: number }
  /** 一時的な過負荷（503）。 */
  | { kind: "busy" }
  /** 起動したか判断できない。 */
  | { kind: "unknown"; reason: string };

export type RoutineLaunchResult = Exclude<RoutineFireResult, { kind: "busy" }> | { kind: "already-requested" } | { kind: "too-long" };

export interface RoutineApi {
  fire(text: string): Promise<RoutineFireResult>;
}

/** 参照用と書き込み用の Routine。 */
export interface Routines {
  reference: RoutineApi;
  write: RoutineApi;
}

/** Routine に渡す依頼。cloud/routine/ の指示文と hook が、この形を読み込む。 */
export type RoutineRequest = {
  /** 結果のコメントの印。推測できない値を含み、課題には書かない。 */
  marker: string;
  repo: string;
  issue: number;
} & ({ mode: "reference"; request: string } | { mode: "write"; operations: readonly Operation[] });

const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]+\/fire$/;
const HEADER_TOKEN = /^[\x21-\x7e]+$/;
const SESSION_URL = /^https:\/\/claude\.ai\/code\/[A-Za-z0-9_-]+$/;
const ANTHROPIC_VERSION = "2023-06-01";
const NOT_STARTED_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 429]);

export const ROUTINE_TEXT_LIMIT = 65_536;
export const FIRE_TIMEOUT_MS = 8_000;
export const BUSY_RETRY_INTERVALS_MS: readonly number[] = [1_000, 2_000];

const FIRE_PREFIX = "fire:";

/** Routine に入力する text。依頼文が囲みのタグや別の欄にならないよう、JSON にして `<` をエスケープする。 */
export function routineText(request: RoutineRequest): string {
  return JSON.stringify({ version: 1, ...request }).replace(/</g, "\\u003c");
}

function readStarted(body: unknown): RoutineFireResult | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { claude_code_session_id: sessionId, claude_code_session_url: sessionUrl } = body as Record<string, unknown>;
  if (typeof sessionId !== "string" || sessionId === "" || typeof sessionUrl !== "string" || !SESSION_URL.test(sessionUrl)) return undefined;
  return { kind: "started", sessionId, sessionUrl };
}

export function createRoutineApi(send: HttpSend, config: { url: string; token: string }): RoutineApi {
  if (!FIRE_URL.test(config.url)) throw new Error("Routine の URL が正しくない（claude.ai の API の trigger に表示される URL を設定する）");
  if (!HEADER_TOKEN.test(config.token)) throw new Error("Routine のトークンが正しくない（空か、空白・改行・全角の文字を含む）");
  return {
    async fire(text) {
      const response = await send(
        new Request(config.url, {
          method: "POST",
          redirect: "manual",
          headers: {
            Authorization: `Bearer ${config.token}`,
            "anthropic-version": ANTHROPIC_VERSION,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ text }),
        }),
      );
      const { status } = response;
      if (status === 503) return { kind: "busy" };
      if (NOT_STARTED_STATUSES.has(status)) {
        const retryAfter = response.headers.get("Retry-After");
        return retryAfter !== null && /^\d{1,6}$/.test(retryAfter)
          ? { kind: "rejected", status, retryAfterSeconds: Number(retryAfter) }
          : { kind: "rejected", status };
      }
      if (status !== 200) return { kind: "unknown", reason: `状態 ${status}` };
      const body: unknown = await response.json().catch(() => undefined);
      return readStarted(body) ?? { kind: "unknown", reason: "応答の形が違う" };
    },
  };
}

/** 1 件の依頼につき高々 1 回だけ Routine を起動する。起動の前に記録を保存し、記録のある依頼は起動しない。 */
export class RoutineLauncher {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: StateStorage,
    private readonly clock: Clock,
  ) {}

  async launch(api: RoutineApi, requestKey: string, text: string): Promise<RoutineLaunchResult> {
    if (text.length > ROUTINE_TEXT_LIMIT) return { kind: "too-long" };
    if (!(await this.reserve(requestKey))) return { kind: "already-requested" };
    for (const interval of [...BUSY_RETRY_INTERVALS_MS, undefined]) {
      const result = await this.fireOnce(api, text);
      if (result.kind !== "busy") return result;
      if (interval !== undefined) await this.clock.sleep(interval);
    }
    return { kind: "rejected", status: 503 };
  }

  private reserve(requestKey: string): Promise<boolean> {
    const run = this.chain.then(async () => {
      const key = FIRE_PREFIX + requestKey;
      if ((await this.storage.get(key)) !== undefined) return false;
      await this.storage.put(key, { requestedAt: this.clock.now().getTime() });
      return true;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async fireOnce(api: RoutineApi, text: string): Promise<RoutineFireResult> {
    const stop = new AbortController();
    const timedOut = this.clock.sleep(FIRE_TIMEOUT_MS, stop.signal).then((): RoutineFireResult => ({ kind: "unknown", reason: "応答が無い" }));
    const fired = api.fire(text).catch((error: unknown): RoutineFireResult => ({ kind: "unknown", reason: errorText(error) }));
    try {
      return await Promise.race([fired, timedOut]);
    } finally {
      stop.abort();
    }
  }
}

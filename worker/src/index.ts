// 受付（クラウドの形の Worker）の入口。wrangler の設定（C5 が作る worker/wrangler.json）の main がここを指す。
// - Worker の fetch: 受付の URL に届いたリクエストを、Durable Object（クラス Reception・binding RECEPTION・名前 slackbot の 1 つ）に渡す。
//   外から見回りを呼べないよう、渡す URL は必ず /event に置き換える（振り分けはパスではなく見出しで決めるので、登録する URL のパスは問わない）。
// - Worker の scheduled（Cron Triggers）: Durable Object の見回り（/patrol）を呼ぶ。
// - Durable Object: 依頼の状態を ctx.storage に残し、応答の後の処理を ctx.waitUntil に渡す。
// Cloudflare の型（@cloudflare/workers-types）は入れていないので、使う形だけをここに書く。
import type { ScheduledTick, StateStorage } from "./deps.js";
import { ROUTINE_ENV_NAMES, SECRET_NAMES } from "./env.js";
import { redactingLogger, type Logger } from "./log.js";
import { createRealWorkerDeps } from "./real.js";
import { Receptionist } from "./reception.js";
import { readSettings } from "./settings.js";

export interface DurableObjectStubLike {
  fetch: (request: Request) => Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

export interface DurableObjectStateLike {
  storage: StateStorage;
  waitUntil?(promise: Promise<unknown>): void;
}

export interface WorkerEnv {
  RECEPTION: DurableObjectNamespaceLike;
  readonly [name: string]: unknown;
}

/** 依頼の状態を置く Durable Object の名前（1 つ。同じ発言の判定と見回りを 1 か所で行う）。 */
export const RECEPTION_NAME = "slackbot";
export const EVENT_URL = "https://reception.internal/event";
export const PATROL_URL = "https://reception.internal/patrol";

function stub(env: WorkerEnv): DurableObjectStubLike {
  return env.RECEPTION.get(env.RECEPTION.idFromName(RECEPTION_NAME));
}

/** Worker の入口。 */
const worker = {
  fetch: async (request: Request, env: WorkerEnv): Promise<Response> => {
    const body = request.method === "GET" || request.method === "HEAD" ? null : await request.text();
    return stub(env).fetch(new Request(EVENT_URL, { method: request.method, headers: request.headers, body }));
  },
  scheduled: (controller: ScheduledTick, env: WorkerEnv, ctx: WaitUntil): void => {
    const tick: ScheduledTick = { scheduledTime: controller.scheduledTime, cron: controller.cron };
    ctx.waitUntil(stub(env).fetch(new Request(PATROL_URL, { method: "POST", body: JSON.stringify(tick) })));
  },
};
export default worker;

/** Durable Object の中の振り分け。/event は受付、/patrol は見回り。応答の後の処理は waitUntil に渡す（無ければそのまま走らせる）。 */
export async function dispatch(request: Request, receptionist: Receptionist, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/event") {
    const handled = await receptionist.handle(request);
    if (handled.after !== undefined) waitUntil(handled.after());
    return handled.response;
  }
  if (path === "/patrol") {
    const tick = JSON.parse(await request.text()) as ScheduledTick;
    await receptionist.patrol(tick);
    return new Response(null, { status: 200 });
  }
  return new Response(null, { status: 404 });
}

/** 受付のログの本物（Workers のログ）。 */
const consoleLogger: Logger = { log: (line) => console.log(line) };

/** 依頼の状態を置く Durable Object。 */
export class Reception {
  private readonly receptionist: Receptionist;

  constructor(
    private readonly ctx: DurableObjectStateLike,
    env: Readonly<Record<string, unknown>>,
  ) {
    const deps = createRealWorkerDeps({ env, storage: ctx.storage });
    const secrets = [...SECRET_NAMES, ...ROUTINE_ENV_NAMES].map((name) => env[name]).filter((v): v is string => typeof v === "string");
    // 秘密の値はログでも結果の要約でも伏せる（原則 P-1・G3 の入出力）。
    this.receptionist = new Receptionist(deps, readSettings(env), redactingLogger(consoleLogger, secrets), { secrets });
  }

  /** Durable Object の fetch（Worker の入口からだけ呼ばれる）。 */
  readonly fetch = (request: Request): Promise<Response> =>
    dispatch(request, this.receptionist, (p) => {
      const settled = p.catch((error: unknown) => console.log(`受付: 応答の後の処理が投げた（${error instanceof Error ? error.name : "?"}）`));
      if (this.ctx.waitUntil !== undefined) this.ctx.waitUntil(settled);
    });
}

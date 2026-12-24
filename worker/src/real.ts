// 受付の本物の口。Worker の入口だけが呼ぶ。テストでは作れない（SLACKBOT_NO_REAL=1 のとき作ると投げる。PC の形の src/real.ts と同じ決まり）。
import { createGitHubApi, createSlackApi, type Clock, type HttpSend, type StateStorage, type WorkerDeps } from "./deps.js";
import { readRoutineEnv, readSecrets } from "./env.js";
import { createRoutineApi } from "./routine.js";
import { createGitHubSignatureVerifier, createSlackSignatureVerifier } from "./signature.js";

/** この環境変数が "1" のとき、本物の口を作らない。npm test が付ける。 */
export const NO_REAL_ENV = "SLACKBOT_NO_REAL";

export class RealWorkerDepsForbiddenError extends Error {
  constructor(what: string) {
    super(`${NO_REAL_ENV}=1 のときは受付の本物の${what}を作らない（テストは偽物を渡す）`);
    this.name = "RealWorkerDepsForbiddenError";
  }
}

type GuardEnv = Readonly<Record<string, string | undefined>>;

/** 本物を作ってよいかを見る環境。Worker の中には process が無いので、あるとき（node で走るテスト）だけ見る。 */
function processEnv(): GuardEnv {
  const proc = (globalThis as { process?: { env?: GuardEnv } }).process;
  return proc?.env ?? {};
}

function assertRealAllowed(guard: GuardEnv, what: string): void {
  if (guard[NO_REAL_ENV] === "1") throw new RealWorkerDepsForbiddenError(what);
}

export function createRealClock(guard: GuardEnv = processEnv()): Clock {
  assertRealAllowed(guard, "時計");
  return {
    now: () => new Date(),
    sleep: (ms, signal) =>
      new Promise<void>((resolve) => {
        if (signal?.aborted === true) return resolve();
        const timer = setTimeout(resolve, Math.max(0, ms));
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      }),
  };
}

/** 本物の送信（Worker の fetch）。 */
export function createRealHttpSend(guard: GuardEnv = processEnv()): HttpSend {
  assertRealAllowed(guard, "送信");
  return (request) => fetch(request);
}

export interface RealWorkerInput {
  /** Worker の env（secrets を含む）。 */
  env: Readonly<Record<string, unknown>>;
  /** Durable Object の ctx.storage。 */
  storage: StateStorage;
}

/** 本物の口の全部。Worker の入口（と Durable Object）だけが呼ぶ。 */
export function createRealWorkerDeps(input: RealWorkerInput, guard: GuardEnv = processEnv()): WorkerDeps {
  assertRealAllowed(guard, "口");
  const secrets = readSecrets(input.env);
  const send = createRealHttpSend(guard);
  const routine = readRoutineEnv(input.env);
  return {
    clock: createRealClock(guard),
    slack: createSlackApi(send, secrets.SLACK_BOT_TOKEN),
    github: createGitHubApi(send, secrets.GITHUB_TOKEN),
    verifySlack: createSlackSignatureVerifier(secrets.SLACK_SIGNING_SECRET),
    verifyGitHub: createGitHubSignatureVerifier(secrets.GITHUB_WEBHOOK_SECRET),
    storage: input.storage,
    ...(routine === undefined
      ? {}
      : {
          routines: {
            reference: createRoutineApi(send, { url: routine.ROUTINE_REFERENCE_URL, token: routine.ROUTINE_REFERENCE_TOKEN }),
            write: createRoutineApi(send, { url: routine.ROUTINE_WRITE_URL, token: routine.ROUTINE_WRITE_TOKEN }),
          },
        }),
  };
}

// 受付（Worker）が読む秘密。秘密は Worker の secrets（wrangler secret）で渡し、受付のコードと wrangler の設定ファイルには書かない
// （要求「クラウドの形」・cli.md の C5。載せるのは spin-slackbot cloud deploy）。
// 名前はクラウドの形の .env（src/init.ts の雛形）の欄と同じにする。

/** 受付が Worker の env から読む秘密の名前。 */
export const SECRET_NAMES = ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET"] as const;

/** Routines を使うチャンネルがあるときに載せる、Routine の起動の URL とトークンの名前。 */
export const ROUTINE_ENV_NAMES = ["ROUTINE_REFERENCE_URL", "ROUTINE_REFERENCE_TOKEN", "ROUTINE_WRITE_URL", "ROUTINE_WRITE_TOKEN"] as const;

export type RoutineEnv = Readonly<Record<(typeof ROUTINE_ENV_NAMES)[number], string>>;

/** 4 つがそろっていれば返す。 */
export function readRoutineEnv(env: Readonly<Record<string, unknown>>): RoutineEnv | undefined {
  if (!ROUTINE_ENV_NAMES.every((name) => typeof env[name] === "string" && env[name] !== "")) return undefined;
  return Object.fromEntries(ROUTINE_ENV_NAMES.map((name) => [name, env[name] as string])) as RoutineEnv;
}

export type SecretName = (typeof SECRET_NAMES)[number];

/** 受付の秘密。 */
export type WorkerSecrets = Readonly<Record<SecretName, string>>;

/** 秘密が欠けている。知らせの文には名前だけを書き、値は書かない。 */
export class MissingSecretsError extends Error {
  constructor(readonly missing: readonly SecretName[]) {
    super(`Worker の秘密が無いか空: ${missing.join("、")}（spin-slackbot cloud deploy で載せる）`);
    this.name = "MissingSecretsError";
  }
}

/** Worker の env（secrets を含む）から秘密を読む。欠けた・空の・文字列でないものがあれば、その名前を全部並べて投げる。 */
export function readSecrets(env: Readonly<Record<string, unknown>>): WorkerSecrets {
  const missing = SECRET_NAMES.filter((name) => {
    const value = env[name];
    return typeof value !== "string" || value === "";
  });
  if (missing.length > 0) throw new MissingSecretsError(missing);
  return Object.fromEntries(SECRET_NAMES.map((name) => [name, env[name] as string])) as WorkerSecrets;
}

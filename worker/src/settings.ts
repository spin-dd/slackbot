// 受付が読むチャンネルの設定と許可リスト（cli.md の C5「チャンネルの設定と許可リストは、受付が読める場所に載せる」・Q-R-023）。
// C5（spin-slackbot cloud deploy）が Worker の平文の変数 SLACKBOT_SETTINGS に JSON で載せる。欄の名前は channels.yml と同じ。
//   {"allowed_users": ["U…"], "denied_users": ["U…"], "channels": [{"id": "C…", "repo": "owner/name", "routine_approvers": ["U…"]}]}（routine_approvers は Routines を使うチャンネルだけ）
// 秘密ではないので secrets にしない（秘密は env.ts の SECRET_NAMES）。

export const SETTINGS_VAR = "SLACKBOT_SETTINGS";

export interface ChannelSetting {
  /** チャンネルの ID（書いたまま。比べるときは大文字小文字を区別しない。Q-S-045）。 */
  readonly id: string;
  /** 作業のリポジトリ（owner/name）。 */
  readonly repo: string;
  /** 登録案を承認できる人のメンバー ID。あれば（空でも）、このチャンネルの作業を Routines で起動する。 */
  readonly routineApprovers?: readonly string[];
}

export interface ReceptionSettings {
  readonly allowedUsers: readonly string[];
  readonly deniedUsers: readonly string[];
  /** 課題に依頼者（表示名とメンバー ID）を書くか。API 接続モードだけで真。 */
  readonly recordRequester: boolean;
  readonly channels: readonly ChannelSetting[];
}

export type SettingsResult = { ok: true; settings: ReceptionSettings } | { ok: false; reason: string };

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string" && x !== "");
}

/** Worker の env から設定を読む。読めなければ理由（値は出さない）を返す。 */
export function readSettings(env: Readonly<Record<string, unknown>>): SettingsResult {
  const raw = env[SETTINGS_VAR];
  if (typeof raw !== "string" || raw === "") return { ok: false, reason: `${SETTINGS_VAR} が無いか空` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: `${SETTINGS_VAR} が JSON として読めない` };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false, reason: `${SETTINGS_VAR} がオブジェクトでない` };
  const obj = parsed as Record<string, unknown>;
  if (!isStringArray(obj["allowed_users"])) return { ok: false, reason: `${SETTINGS_VAR} の allowed_users が文字列の並びでない` };
  const deniedUsers = obj["denied_users"] ?? [];
  if (!isStringArray(deniedUsers)) return { ok: false, reason: `${SETTINGS_VAR} の denied_users が文字列の並びでない` };
  const channels = obj["channels"];
  if (!Array.isArray(channels)) return { ok: false, reason: `${SETTINGS_VAR} の channels が並びでない` };
  const out: ChannelSetting[] = [];
  for (const [i, c] of channels.entries()) {
    const ch = c as Record<string, unknown> | null;
    if (typeof ch !== "object" || ch === null || typeof ch["id"] !== "string" || ch["id"] === "" || typeof ch["repo"] !== "string" || !REPO.test(ch["repo"])) {
      return { ok: false, reason: `${SETTINGS_VAR} の channels の ${i + 1} 番目に id か owner/name の形の repo が無い` };
    }
    const approvers = ch["routine_approvers"];
    if (approvers !== undefined && !isStringArray(approvers)) return { ok: false, reason: `${SETTINGS_VAR} の channels の ${i + 1} 番目の routine_approvers が文字列の並びでない` };
    out.push({ id: ch["id"], repo: ch["repo"], ...(approvers === undefined ? {} : { routineApprovers: approvers }) });
  }
  return { ok: true, settings: { allowedUsers: obj["allowed_users"], deniedUsers, recordRequester: obj["auth"] === "api_key", channels: out } };
}

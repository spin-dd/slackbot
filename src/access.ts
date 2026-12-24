// 依頼できる人の判定（request.md の「共通」の「依頼できる人」）。クラウドの形の写しは worker/src/access.ts（test/worker/access.test.ts が比べる）。

/** 許可リストの、正式メンバーの全員を表す値。 */
export const EVERYONE = "*";

export interface AccessLists {
  readonly allowedUsers: readonly string[];
  readonly deniedUsers?: readonly string[] | undefined;
}

export type AccessDecision = "許可" | "拒否リストにある" | "許可リストに無い" | "正式メンバーかを確かめる";

export type Membership = "正式メンバー" | "正式メンバーでない" | "確認できない";

export function allowsEveryone(allowedUsers: readonly string[]): boolean {
  return allowedUsers.includes(EVERYONE);
}

export function decideAccess(lists: AccessLists, userId: string): AccessDecision {
  const id = userId.toLowerCase();
  const has = (list: readonly string[]) => list.some((u) => u.toLowerCase() === id);
  if (has(lists.deniedUsers ?? [])) return "拒否リストにある";
  if (has(lists.allowedUsers)) return "許可";
  return allowsEveryone(lists.allowedUsers) ? "正式メンバーかを確かめる" : "許可リストに無い";
}

const NON_HUMAN_OR_EXTERNAL = ["deleted", "is_bot", "is_workflow_bot", "is_agentforce_bot", "is_restricted", "is_ultra_restricted", "is_stranger", "is_external", "is_sidekick_bot", "is_profile_only_user", "is_forgotten"] as const;
const REQUIRED_FLAGS = ["deleted", "is_bot", "is_restricted", "is_ultra_restricted"] as const;
/** Slackbot は is_bot が false で返る（docs.slack.dev の user object）。 */
const SLACKBOT_ID = "uslackbot";

/** users.info の user が、bot のワークスペース（teamId）の正式メンバーか。 */
export function membershipOf(user: unknown, userId: string, teamId: string | undefined): Membership {
  if (typeof user !== "object" || user === null || teamId === undefined || teamId === "") return "確認できない";
  const u = user as Record<string, unknown>;
  if (typeof u["id"] !== "string" || u["id"].toLowerCase() !== userId.toLowerCase()) return "確認できない";
  if (u["id"].toLowerCase() === SLACKBOT_ID || NON_HUMAN_OR_EXTERNAL.some((flag) => u[flag] === true)) return "正式メンバーでない";
  const enterprise = u["enterprise_user"] as { teams?: unknown } | null | undefined;
  const teams = [u["team_id"], ...(Array.isArray(enterprise?.teams) ? (enterprise.teams as unknown[]) : [])].filter((t) => typeof t === "string");
  if (teams.length === 0) return "確認できない";
  if (!teams.includes(teamId)) return "正式メンバーでない";
  return REQUIRED_FLAGS.every((flag) => u[flag] === false) ? "正式メンバー" : "確認できない";
}

// 課題に書く依頼者（request.md の「共通」の「依頼者の記録」）。クラウドの形の写しは worker/src/requester.ts（test/worker/access.test.ts が比べる）。

/** 課題に書く表示名の長さの上限（コードポイント）。 */
const NAME_LIMIT = 80;

/** users.info の user から、課題に書く表示名を取る。無ければ undefined。 */
export function displayNameOf(user: unknown): string | undefined {
  if (typeof user !== "object" || user === null) return undefined;
  const u = user as Record<string, unknown>;
  const profile = (typeof u["profile"] === "object" && u["profile"] !== null ? u["profile"] : {}) as Record<string, unknown>;
  for (const value of [profile["display_name"], profile["real_name"], u["real_name"]]) {
    if (typeof value !== "string") continue;
    const name = value.replace(/[\p{White_Space}\p{Cc}\p{Cf}]+/gu, " ").replace(/`/g, "'").replace(/@/g, "@ ").trim();
    if (name !== "") return Array.from(name).slice(0, NAME_LIMIT).join("");
  }
  return undefined;
}

/** 課題に書く依頼者。表示名は本人が変えられるので、メンションや書式として働かないようコードの書式で囲む。 */
export function requesterText(userId: string, name: string | undefined): string {
  return name === undefined ? userId : `\`${name}\`（${userId}）`;
}

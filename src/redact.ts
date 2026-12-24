// 原則 P-1（docs/v1/spec/scope.md の「原則」）: bot が書く文とログに、秘密の値を出さない部品。
// - スレッドへの返信・課題の文には、PC のパス・トークン・環境変数の値を出さない。
// - ログにはパスを書いてよいが、トークンの値は書かない。
// 伏せる値は「（伏せました）」に置き換え、値が重なるときは長い値から先に置き換える（短い値の置き換えで長い値の一部が残らない）。
import type { Logger } from "./accept.js";

/** 伏せた値の置き換え先（scope.md の P-1）。 */
export const REDACTED = "（伏せました）";

/**
 * トークンと鍵の名前（.env と、bot を起動した環境の変数）。
 * Slack・GitHub・Claude Code のトークンと、署名の鍵・webhook の鍵（P-1 の「トークン」）。
 */
export const SECRET_NAMES: readonly string[] = [
  "SLACK_BOT_TOKEN",
  "SLACK_APP_TOKEN",
  "SLACK_SIGNING_SECRET",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "GITHUB_WEBHOOK_SECRET",
  "ROUTINE_REFERENCE_TOKEN",
  "ROUTINE_WRITE_TOKEN",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
];

/** 名前と値の組（.env を読んだもの・process.env）から、トークンと鍵の値を集める。空の値は集めない。 */
export function secretValues(...sources: ReadonlyArray<Readonly<Record<string, string | undefined>>>): string[] {
  const values = new Set<string>();
  for (const source of sources) {
    for (const name of SECRET_NAMES) {
      const value = source[name];
      if (value !== undefined && value !== "") values.add(value);
    }
  }
  return [...values];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * text の中の values を全部「（伏せました）」に置き換える。
 * 長い値を先に試す 1 回の走査で置き換えるので、ある値が別の値の一部でも、長い値の一部が残らない。
 * 空の値は無視する。
 */
export function redact(text: string, values: readonly string[]): string {
  const sorted = [...new Set(values.filter((v) => v !== ""))].sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return text;
  const pattern = new RegExp(sorted.map(escapeRegExp).join("|"), "gu");
  return text.replace(pattern, REDACTED);
}

/** ログの行からトークンと鍵の値を伏せてから、渡されたログに書く（P-1: ログにはトークンの値を書かない）。 */
export function redactingLogger(logger: Logger, secrets: readonly string[]): Logger {
  const values = [...secrets];
  return {
    log(line: string): void {
      logger.log(redact(line, values));
    },
  };
}

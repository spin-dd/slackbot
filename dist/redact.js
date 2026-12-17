/** 伏せた値の置き換え先（scope.md の P-1）。 */
export const REDACTED = "（伏せました）";
/**
 * トークンと鍵の名前（.env と、bot を起動した環境の変数）。
 * Slack・GitHub・Claude Code のトークンと、署名の鍵・webhook の鍵（P-1 の「トークン」）。
 */
export const SECRET_NAMES = [
    "SLACK_BOT_TOKEN",
    "SLACK_APP_TOKEN",
    "SLACK_SIGNING_SECRET",
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "GITHUB_WEBHOOK_SECRET",
    "ANTHROPIC_API_KEY",
    "CLAUDE_CODE_OAUTH_TOKEN",
];
/** 名前と値の組（.env を読んだもの・process.env）から、トークンと鍵の値を集める。空の値は集めない。 */
export function secretValues(...sources) {
    const values = new Set();
    for (const source of sources) {
        for (const name of SECRET_NAMES) {
            const value = source[name];
            if (value !== undefined && value !== "")
                values.add(value);
        }
    }
    return [...values];
}
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/**
 * text の中の values を全部「（伏せました）」に置き換える。
 * 長い値を先に試す 1 回の走査で置き換えるので、ある値が別の値の一部でも、長い値の一部が残らない。
 * 空の値は無視する。
 */
export function redact(text, values) {
    const sorted = [...new Set(values.filter((v) => v !== ""))].sort((a, b) => b.length - a.length);
    if (sorted.length === 0)
        return text;
    const pattern = new RegExp(sorted.map(escapeRegExp).join("|"), "gu");
    return text.replace(pattern, REDACTED);
}
/** ログの行からトークンと鍵の値を伏せてから、渡されたログに書く（P-1: ログにはトークンの値を書かない）。 */
export function redactingLogger(logger, secrets) {
    const values = [...secrets];
    return {
        log(line) {
            logger.log(redact(line, values));
        },
    };
}

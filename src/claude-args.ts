const PERMISSION_OPTION = "--permission-mode";
const DEFAULT_PERMISSION_ARGS = [PERMISSION_OPTION, "bypassPermissions"] as const;
const PERMISSION_MODES = new Set(["acceptEdits", "auto", "bypassPermissions", "default", "manual", "dontAsk", "plan"]);
const OUTPUT_FORMATS = new Set(["text", "json", "stream-json"]);
const RESERVED_ARGS = new Set([
  "--", "-p", "--print", "-c", "--continue", "-r", "--resume", "--fork-session",
  "--session-id", "--no-session-persistence", "--cloud", "--remote", "--remote-control", "--rc",
  "--from-pr", "--teleport", "-w", "--worktree", "--bare", "--safe-mode", "--setting-sources",
  "--bg", "--background", "--desktop", "--environment", "--disable-slash-commands",
  "--input-format", "--dangerously-skip-permissions", "-h", "--help", "-v", "-V", "--version",
]);
const VALUE_ARGS = new Set([
  "--add-dir", "--agent", "--agents", "--allowedTools", "--allowed-tools", "--append-system-prompt",
  "--autocompact", "--betas", "--debug-file", "--disallowedTools", "--disallowed-tools", "--effort",
  "--fallback-model", "--file", "--json-schema", "--max-budget-usd", "--max-turns",
  "--mcp-config", "--model", "-n", "--name", "--output-format", PERMISSION_OPTION,
  "--permission-prompts", "--plugin-dir", "--plugin-url", "--remote-control-session-name-prefix",
  "--settings", "--system-prompt", "--system-prompt-snapshot", "--tools",
]);

export type ClaudeArguments = readonly string[] | { error: string };

export function parseClaudeArguments(items: readonly unknown[]): ClaudeArguments {
  const args: string[] = [];
  for (const item of items) {
    if (typeof item !== "string" || item.includes("\0")) {
      return { error: "claude_args の要素は文字列にする" };
    }
    args.push(item);
  }
  let hasPermissionMode = false;
  let streamJson = false;
  for (const [index, arg] of args.entries()) {
    const equals = arg.indexOf("=");
    const flag = equals === -1 ? arg : arg.slice(0, equals);
    if (RESERVED_ARGS.has(flag)) return { error: `claude_args に ${flag} は指定できない` };
    if (arg.trim() === "" && !(arg === "" && args[index - 1] === "--tools")) {
      return { error: "claude_args に空白だけの引数は指定できない" };
    }
    const value = equals === -1 ? args[index + 1] : arg.slice(equals + 1);
    const invalidValue = value === undefined || (value.trim() === "" && !(flag === "--tools" && value === "")) ||
      (equals === -1 && /^(?:--[\w-]+(?:=|$)|-[a-z]$)/i.test(value));
    if (VALUE_ARGS.has(flag) && invalidValue) {
      return { error: `claude_args の ${flag} に値を指定する` };
    }
    if (flag === "--output-format" && (value === undefined || !OUTPUT_FORMATS.has(value))) {
      return { error: "claude_args の --output-format に text、json、stream-json のいずれかを指定する" };
    }
    if (flag === "--output-format") streamJson = value === "stream-json";
    if (flag === "--max-budget-usd" && (value === undefined || !Number.isFinite(Number(value)) || Number(value) <= 0)) {
      return { error: "claude_args の --max-budget-usd に正の数を指定する" };
    }
    if (flag !== PERMISSION_OPTION) continue;
    if (hasPermissionMode || value === undefined || !PERMISSION_MODES.has(value)) {
      return { error: "claude_args の --permission-mode に Claude Code の権限モードを 1 つ指定する" };
    }
    hasPermissionMode = true;
  }
  if (streamJson && !args.includes("--verbose")) {
    return { error: "claude_args の --output-format stream-json には --verbose も指定する" };
  }
  return hasPermissionMode ? args : [...DEFAULT_PERMISSION_ARGS, ...args];
}

/** claude_args の指定の値（`--flag value` と `--flag=value` の両方）。無ければ undefined。 */
export function claudeArgumentValue(args: readonly string[], flag: string): string | undefined {
  const index = args.findIndex((arg) => arg === flag || arg.startsWith(`${flag}=`));
  const arg = args[index];
  if (arg === undefined) return undefined;
  return arg === flag ? args[index + 1] : arg.slice(flag.length + 1);
}

export function localPrintArgs(sessionId: string, args: readonly string[] = DEFAULT_PERMISSION_ARGS): string[] {
  return ["--session-id", sessionId, ...args];
}

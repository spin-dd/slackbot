const PERMISSION_OPTION = "--permission-mode";
const DEFAULT_PERMISSION_ARGS = [PERMISSION_OPTION, "bypassPermissions"] as const;
const PERMISSION_MODES = new Set(["acceptEdits", "auto", "bypassPermissions", "default", "manual", "dontAsk", "plan"]);
const RESERVED_ARGS = new Set([
  "--", "-p", "--print", "-c", "--continue", "-r", "--resume", "--fork-session",
  "--session-id", "--no-session-persistence", "--cloud", "--remote", "--remote-control", "--rc",
  "--bare", "--input-format", "--dangerously-skip-permissions",
]);

export type ClaudeArguments = readonly string[] | { error: string };

export function parseClaudeArguments(items: readonly unknown[]): ClaudeArguments {
  const args: string[] = [];
  for (const item of items) {
    if (typeof item !== "string" || item.trim() === "" || item.includes("\0")) {
      return { error: "claude_args の要素は空でない文字列にする" };
    }
    args.push(item);
  }
  let hasPermissionMode = false;
  for (const [index, arg] of args.entries()) {
    const [flag] = arg.split("=", 1);
    if (RESERVED_ARGS.has(flag!)) return { error: `claude_args に ${flag} は指定できない` };
    if (flag !== PERMISSION_OPTION) continue;
    const mode = arg === PERMISSION_OPTION ? args[index + 1] : arg.slice(PERMISSION_OPTION.length + 1);
    if (hasPermissionMode || mode === undefined || !PERMISSION_MODES.has(mode)) {
      return { error: "claude_args の --permission-mode に Claude Code の権限モードを 1 つ指定する" };
    }
    hasPermissionMode = true;
  }
  return hasPermissionMode ? args : [...DEFAULT_PERMISSION_ARGS, ...args];
}

export function localPrintArgs(sessionId: string, args: readonly string[] = DEFAULT_PERMISSION_ARGS): string[] {
  return ["--session-id", sessionId, ...args];
}

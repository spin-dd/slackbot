// 受付のログ。秘密の値（Worker の秘密）を伏せてから書く（原則 P-1。#102 の CR2-3: ヘッダに置けない文字を含むトークンだと、
// Request を作るときの例外の文にトークンの値が出る——ログに書く前に伏せる）。

export interface Logger {
  log(line: string): void;
}

export const REDACTED = "（伏せました）";

/** text の中の秘密の値を全部伏せる。長い値から伏せる（短い値が長い値の一部でも、長い値を残さない）。 */
export function redact(text: string, values: readonly string[]): string {
  const sorted = [...new Set(values.filter((v) => v !== ""))].sort((a, b) => b.length - a.length);
  let out = text;
  for (const value of sorted) out = out.split(value).join(REDACTED);
  return out;
}

/** 秘密の値を伏せてから、1 行にして書くログ。伏せるのは 1 行にする前（値が改行を含んでも伏せる）。 */
export function redactingLogger(logger: Logger, values: readonly string[]): Logger {
  return { log: (line) => logger.log(oneLine(redact(line, values))) };
}

export function oneLine(s: string): string {
  return s.trim().replace(/\s*[\r\n]+\s*/g, " / ");
}

/** 例外の文（伏せるのはログが書くとき）。 */
export function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

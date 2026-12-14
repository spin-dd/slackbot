// slackbot のコマンドの入口。サブコマンド（init・start など）は機能の Issue が足す。

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

/** 使い方の誤り（引数なし・知らないサブコマンド・知らない指定）の終了コード。値は実装で決める（cli.md「共通」）。 */
export const EXIT_USAGE = 2;

export const USAGE = `使い方: slackbot <コマンド> [指定]

Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる。

指定:
  -h, --help    この使い方を表示する
`;

export function main(argv: readonly string[], io: CliIo): number {
  const [first] = argv;
  if (first === "-h" || first === "--help") {
    io.stdout(USAGE);
    return 0;
  }
  if (first === undefined) {
    io.stderr(USAGE);
    return EXIT_USAGE;
  }
  io.stderr(`知らないコマンドか指定: ${first}\n\n${USAGE}`);
  return EXIT_USAGE;
}

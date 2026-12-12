# CLAUDE.md

Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる汎用の bot。

## 仕様の正本（spec-loop）

- このリポジトリが spec-loop の正本。要求・仕様は `docs/v<n>/` に置く。
- 講座（セミナー）に関する事情は、この案件の要求・仕様の判断材料にしない。汎用の bot として決める。
- このリポジトリは公開なので、正本に個人名を書かない（役割の名前で書く）。

TLC の呼び方: java -cp "$HOME/.local/share/formal-tools/tla2tools.jar" tlc2.TLC

## 連携の照合先

各サービスの公式の資料を `~/Projects/refs/` に置く。spec-review は取り直さないので、古ければ取り直す。

- リポジトリのあるものは浅く clone する（github/docs・cloudflare-docs・cli/cli は関係するフォルダだけの sparse checkout）。取り直しは `git -C <パス> pull`。
- リポジトリの無い資料（docs.slack.dev・code.claude.com/docs）は、サイトの markdown 版を `fetch.sh` で取って git commit する。取り直しは `<パス>/fetch.sh` の後に commit する。

連携の照合先: Slack ~/Projects/refs/slack-docs
連携の照合先: Slack ~/Projects/refs/bolt-js/docs
連携の照合先: GitHub ~/Projects/refs/github-docs
連携の照合先: GitHub ~/Projects/refs/gh-cli
連携の照合先: Claude Code ~/Projects/refs/claude-code-docs
連携の照合先: Claude Code ~/Projects/refs/claude-code-action
連携の照合先: Cloudflare ~/Projects/refs/cloudflare-docs/src/content/docs

## レビュー会のスライドの形式

req-loop の手順 4 で PPTX を作るときは、同梱の `qa-to-pptx.py` で作った後に、続けて見た目を整える:

```bash
python3 tools/style-review-pptx.py build/req-loop/qa-review.pptx
```

- `tools/style-review-pptx.py` は配色・見出しの帯・ページ番号・フォントだけを変え、質問・選択肢・推奨の文は変えない。
- 出力先は既定のまま `build/req-loop/qa-review.pptx`（commit しない）。

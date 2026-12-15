# slackbot
Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる汎用の bot

## 設定の欄

設定と秘密は `~/.config/slackbot/`（クラウドの形は `~/.config/slackbot/cloud/`）に置き、入れた先のフォルダには置かない。
`spin-slackbot init`（クラウドの形は `spin-slackbot init --cloud`）が、そのフォルダに `.env` と `channels.yml` の雛形を作る。既にあるファイルは上書きしない。
欄の名前は、雛形と、リポジトリの `.env.example`（クラウドの形は `cloud/.env.example`）と同じである。

### PC の形

`.env`:

| 欄 | 書くもの |
| --- | --- |
| `SLACK_BOT_TOKEN` | Slack の bot のトークン（`xoxb-` で始まる） |
| `SLACK_APP_TOKEN` | Slack のアプリのトークン（`xapp-` で始まる。Socket Mode でつなぐのに使う） |
| `TIME_LIMIT_MINUTES` | 時間の上限（分）。Claude Code に対応を頼んだときから数え、超えたら依頼を打ち切る。1 以上 1440 以下の整数（雛形には 30 と書いてある） |

`channels.yml`:

| 欄 | 書くもの |
| --- | --- |
| `allowed_users` | 許可リスト。依頼できる人の Slack のメンバー ID の並び。全チャンネルで共通で、載っていない人の依頼には反応しない |
| `channels` | チャンネルの設定の並び。チャンネルの ID ごとに 1 項目 |
| `id` | チャンネルの ID（名前ではなく ID） |
| `repo` | 作業のリポジトリ（`owner/name`） |
| `mode` | 実行の方法。`cloud` か `local` |
| `workdir` | 作業フォルダ。作業のリポジトリを clone したフォルダ |

### クラウドの形

`.env`:

| 欄 | 書くもの |
| --- | --- |
| `SLACK_BOT_TOKEN` | クラウドの形の Slack のアプリの bot のトークン（`xoxb-` で始まる） |
| `SLACK_SIGNING_SECRET` | Slack の署名の鍵 |
| `GITHUB_TOKEN` | 作業のリポジトリの課題を読み書きできる、GitHub の個人のアクセストークン |
| `GITHUB_WEBHOOK_SECRET` | GitHub の webhook の鍵 |

`channels.yml`（実行の方法と作業フォルダは書かない）:

| 欄 | 書くもの |
| --- | --- |
| `allowed_users` | 許可リスト。依頼できる人の Slack のメンバー ID の並び |
| `channels` | チャンネルの設定の並び。チャンネルの ID ごとに 1 項目 |
| `id` | チャンネルの ID（名前ではなく ID） |
| `repo` | 作業のリポジトリ（`owner/name`） |

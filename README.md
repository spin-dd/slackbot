# slackbot
Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる汎用の bot

リポジトリの URL だけを指定して導入する場合は、最初に [導入ガイド](docs/INSTALL.md) を参照し、その手順に従ってインストールと初期設定を進める。

bot は依頼を課題に変えて Claude Code に渡す。作業のルールはリポジトリのハーネス（`AGENTS.md`・スキル・権限の設定）に記載し、`mode: local` の起動オプションはチャンネルごとに設定できる。

bot には 2 つの形がある。どちらか、または両方を使う（別々の Slack のアプリにする）。

- **PC の形**: bot を自分の PC で動かす。Slack とは Socket Mode でつなぎ、公開の URL は要らない。PC が止まっている間は依頼を受けない。
- **クラウドの形**: 受付を Cloudflare Workers、作業を作業のリポジトリの GitHub Actions（claude-code-action）に分け、PC を起動しておかなくても依頼を受ける。

## ドキュメント

| 確認したいこと | 参照先 |
| --- | --- |
| インストール、初期設定、導入時の診断 | [導入ガイド](docs/INSTALL.md) |
| bot の目的、対応範囲、受け入れ条件 | [要求](docs/v1/requirements/requirements.md)・[範囲と原則](docs/v1/spec/scope.md) |
| CLI のコマンド、設定の検査、終了コード | [CLI の仕様](docs/v1/spec/cli.md) |
| Slack の依頼受付、Claude Code の実行、結果の返信 | [PC の仕様](docs/v1/spec/request.md)・[クラウドの仕様](docs/v1/spec/cloud.md) |
| 依頼を処理する条件、仕様の質問と回答 | [決定表](docs/v1/shared/decision_table.csv)・[Q&A](docs/v1/shared/qa.csv) |

## 目次

- [ドキュメント](#ドキュメント)
- [用語](#用語)
- [入れ方](#入れ方)
- [設定の欄](#設定の欄)
- [PC の形の導入](#pc-の形の導入)
- [クラウドの形の導入](#クラウドの形の導入)
- [チャンネルの設定](#チャンネルの設定)
- [API 接続モード](#api-接続モード)
- [ハーネスの書き方の例](#ハーネスの書き方の例)
- [PC の形とクラウドの形の違い](#pc-の形とクラウドの形の違い)
- [注意](#注意)
- [危ないことの確かめ](#危ないことの確かめ)

## 用語

この README の言葉は次の意味で使う（仕様の用語集 `docs/v1/shared/glossary.csv` と同じ）。

| 用語 | 意味 |
| --- | --- |
| 依頼 | 設定したチャンネルで、スレッドの外で bot にメンションした発言（Q-R-013） |
| 続きの依頼 | 依頼のスレッドで bot にメンションした発言。同じ課題に続きの依頼としてコメントする（Q-R-006）。報告スレッドでは、作業の後の、承認の言葉だけでない返信（メンションの有無に依らない）も含む（Q-R-050・Q-S-089） |
| 課題 | bot が Slack の依頼から立てた GitHub の Issue（Q-R-011）と、報告スレッドの親投稿がリンクする Issue（Q-R-033）。それ以外の人が立てた Issue は含まない |
| 結果のコメント | bot が Claude Code に対応を頼むときに指定した印を付けた、課題のコメント。作業の途中の確認事項を含む（Q-R-015・Q-R-020）。クラウドの形では、作業（claude-code-action）が書いたコメントに限り、ほかの人が同じ印を付けたコメントは含まない（Q-S-067） |
| 作業のリポジトリ | チャンネルに対応する GitHub のリポジトリ |
| ハーネス | 作業のリポジトリに置き、作業のしかたを決めるもの（AGENTS.md・スキル・権限の設定）。bot のコードは作業の中身を持たない。PC の形とクラウドの形で同じものを使う（Q-R-025） |
| チャンネルの設定 | チャンネルの ID ごとに、作業のリポジトリ（owner/name）・実行の方法・PC の形の作業フォルダを書いた設定ファイル（例: channels.yml）。クラウドの形では実行の方法と作業フォルダを書かない（Q-R-018） |
| 実行の方法 | PC の形で、Claude Code に課題を対応させる方法。cloud（claude --cloud で Claude Code on the web のセッションを作る）か local（作業フォルダで claude -p を実行する）のどちらか。クラウドの形では書かない（Q-R-018） |
| 作業フォルダ | PC の形で claude -p か claude --cloud を実行するフォルダ（Q-S-029）。作業のリポジトリを clone したフォルダに限る（Q-R-014） |
| 許可リスト | 依頼できる人の Slack のメンバー ID の一覧。全チャンネルで共通の 1 つで、載っていない人の依頼には反応しない（Q-R-007）。channels.yml の先頭に書く（Q-S-010）。「*」は、bot のワークスペースの正式メンバーの全員を表す（Q-R-060） |
| 拒否リスト | 依頼を受けない人の Slack のメンバー ID の一覧。全チャンネルで共通の 1 つで、許可リストより優先する（Q-R-060）。channels.yml に書く |
| API 接続モード | Claude Code を利用者のログインではなく Anthropic の API キーで接続する設定。channels.yml に auth: api_key と書く。書かなければログインで接続する（Q-R-061） |
| 順番待ち | API 接続モードの local のチャンネルで、受け付けて課題に書いた依頼が、同時に動かす数か、同じ人・同じ課題の先の依頼のために、作業の始まりを待っている状態（Q-R-063） |
| 時間の上限 | Claude Code に対応を頼んだときから数え、超えたら依頼を打ち切る時間（Q-R-016）。PC の形では .env の 1 つの値で、クラウドの形では作業のリポジトリの workflow に書く（Q-R-021） |
| PC の形 | bot を利用者の PC で動かす形（Issue #1）。Slack とは Socket Mode でつなぎ、実行の方法（cloud か local）で Claude Code に対応を頼む。PC が止まっている間は依頼を受けない |
| クラウドの形 | 受付を Cloudflare Workers、作業を作業のリポジトリの GitHub Actions に分けて、PC を起動しておかなくても依頼を受ける形（Issue #2） |
| 確認事項 | Claude Code が作業の途中で課題にコメントする、利用者の返事（承認など）を待つ事柄。スレッドの返信で答える（Issue #2・Q-R-020） |
| 定期処理 | bot の外で動き、作業のリポジトリに Issue を立て、その題とリンクを書いた親投稿で Slack に知らせるプログラム（Q-R-029・Q-R-030）。中身はこの仕様で決めない（Issue #220） |
| 報告スレッド | 親投稿の本文に、チャンネルの作業のリポジトリの課題へのリンクがちょうど 1 つあるスレッド（誰が書いたかは見ない。Q-R-044・Q-S-075）。ただし親投稿が bot へのメンション（依頼）のスレッドは含まない（Q-S-076）。ふつうは定期処理が課題の題とリンクを書く（Q-R-029・Q-R-030）。1 件の課題に 1 本だけで、最初に指示を受けたものとする（Q-R-045）。bot はここで許可リストの人が書いた返信（メンションの有無に依らない）を指示として受け、計画の修正と承認を受け、作業の後は続きの依頼も受ける（Issue #220・Q-R-050・Q-S-089） |
| 承認の言葉 | 報告スレッドで（作業の前でも後でも）、指示文がそれだけなら承認（今の計画を最初から頼んで作業を始める）とみなす言葉。「OK」「この計画で進めて」「進めて」「お願いします」の 4 つで、全角と半角をそろえ（NFKC）英字の大文字と小文字を区別せず、前後の空白と句読点 6 字（句点・読点と半角のピリオド・コンマ・感嘆符・疑問符）を除いて比べる（Q-R-051・Q-S-085・Q-S-089） |

Slack と GitHub の画面で出てくる言葉:

| 言葉 | 意味 |
| --- | --- |
| メンバー ID | Slack の人ごとの ID（`U` で始まる）。表示名ではない。プロフィールの「︙」→「メンバー ID をコピー」で取る |
| チャンネルの ID | Slack のチャンネルごとの ID（`C` で始まる）。チャンネルの名前（`#…`）ではない。チャンネルの詳細の一番下で取る |
| メンション | 発言の中で `@spin-slackbot` のように bot を呼ぶこと。bot はメンションされた発言だけを受ける |
| スレッド | Slack の発言への返信の並び。bot は依頼の発言のスレッドに返す |
| bot のトークン | Slack のアプリが bot として発言・読み取りをするための値（`xoxb-` で始まる）。`SLACK_BOT_TOKEN` |
| アプリのトークン | Slack のアプリが Socket Mode でつなぐための値（`xapp-` で始まる）。PC の形の `SLACK_APP_TOKEN` |
| 署名の鍵 | Slack から届いた知らせが本物かを確かめる値（Signing Secret）。クラウドの形の `SLACK_SIGNING_SECRET` |
| manifest | Slack のアプリの設定（名前・権限・受ける知らせ）を書いたファイル。貼るとその設定のアプリができる |
| Socket Mode | Slack と bot が、bot の側からつないだ線でやり取りする形。公開の URL が要らない（PC の形） |
| 送信先の URL | Slack が知らせを送る先の URL（Request URL）。クラウドの形の受付の URL |
| 個人のアクセストークン | GitHub の人ごとのトークン（fine-grained）。クラウドの形の受付が課題を立て・コメントするのに使う。`GITHUB_TOKEN` |
| webhook | GitHub が作業のリポジトリの出来事（作業の終わり `workflow_run`）を、受付の URL に知らせる仕組み |
| workflow | 作業のリポジトリの GitHub Actions の設定のファイル（`.github/workflows/` の下）。クラウドの形の作業を動かす |

## 入れ方

URL から導入する場合は、まず [導入ガイド](docs/INSTALL.md) の手順を実行する。

前提:

- Node.js 22 以上
- git
- PC の形では `gh`（GitHub CLI）。GitHub には `gh auth login` のログインで入る
- PC の形では Claude Code（`claude`）とそのログイン
- クラウドの形では Cloudflare のアカウントと `wrangler` 4.74.0 以上（`spin-slackbot cloud deploy` が使う）。bot をインストールする前に `npm view wrangler engines.node` で Node.js の要件を確認し、必要なら Node.js を更新する。

公開リリースのバージョンを指定された場合は、npm で該当するタグをインストールする（`<タグ>` には [リリースのタグ](https://github.com/spin-dd/slackbot/tags)、たとえば `v0.1.1` を書く）:

```bash
npm install -g github:spin-dd/slackbot#<タグ>
```

インストールの確認は v0.1.1 で `spin-slackbot --help`、v0.1.0 で `slackbot --help` を実行する。

入れずに動かすときは `npx` を使う（既定のブランチの今の中身を取ってビルドする）:

```bash
npx github:spin-dd/slackbot --help
npx github:spin-dd/slackbot init
```

- コマンド名は `spin-slackbot` である（v0.1.0 は `slackbot`）。
- `npx` で取得したものでは、PC で常に動かす設定（`spin-slackbot service install`）は作れない（取得した場所が消えうるため）。常駐させるなら `npm install -g` で入れる。
- 入れ直すときも同じコマンドを打つ。設定（`~/.config/slackbot/`）は入れた先のフォルダに置かないので、入れ直しても残る。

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
| `ANTHROPIC_API_KEY` | Anthropic の API キー。`channels.yml` に `auth: api_key` と書くときだけ要る |

`channels.yml`:

| 欄 | 書くもの |
| --- | --- |
| `allowed_users` | 許可リスト。依頼できる人の Slack のメンバー ID の並び。全チャンネルで共通で、載っていない人の依頼には反応しない。`["*"]` は正式メンバーの全員（[API 接続モード](#api-接続モード)の条件を満たすときだけ） |
| `denied_users` | 任意。拒否リスト。依頼を受けない人の Slack のメンバー ID の並び。許可リストより優先する |
| `auth` | 任意。`api_key` と書くと API 接続モードになる。空ならログインで接続する |
| `max_parallel` | 同時に動かす数。API 接続モードで実行の方法が `local` の依頼を、bot 全体で同時に動かす数。省くと 3 |
| `channels` | チャンネルの設定の並び。チャンネルの ID ごとに 1 項目 |
| `id` | チャンネルの ID（名前ではなく ID） |
| `repo` | 作業のリポジトリ（`owner/name`） |
| `mode` | 実行の方法。`cloud` か `local` |
| `workdir` | 作業フォルダ。作業のリポジトリを clone したフォルダ |
| `claude_args` | 任意。 `mode: local` で `claude -p` に渡す引数の文字列リスト。権限モードを省略すると `bypassPermissions` |

### クラウドの形

`.env`:

| 欄 | 書くもの |
| --- | --- |
| `SLACK_BOT_TOKEN` | クラウドの形の Slack のアプリの bot のトークン（`xoxb-` で始まる） |
| `SLACK_SIGNING_SECRET` | Slack の署名の鍵 |
| `GITHUB_TOKEN` | 作業のリポジトリの課題を読み書きできる、GitHub の個人のアクセストークン |
| `GITHUB_WEBHOOK_SECRET` | GitHub の webhook の鍵 |
| `ROUTINE_REFERENCE_URL` | 参照用の Routine の起動の URL（[Routines で起動する](#6-routines-で起動する任意)ときだけ書く。以下の 3 つも同じ） |
| `ROUTINE_REFERENCE_TOKEN` | 参照用の Routine のトークン |
| `ROUTINE_WRITE_URL` | 書き込み用の Routine の起動の URL |
| `ROUTINE_WRITE_TOKEN` | 書き込み用の Routine のトークン |

`channels.yml`（実行の方法と作業フォルダは書かない）:

| 欄 | 書くもの |
| --- | --- |
| `allowed_users` | 許可リスト。依頼できる人の Slack のメンバー ID の並び。`["*"]` は正式メンバーの全員（`auth: api_key` のときだけ） |
| `denied_users` | 任意。拒否リスト。依頼を受けない人の Slack のメンバー ID の並び。許可リストより優先する |
| `auth` | 任意。`api_key` と書くと API 接続モードになる。workflow も API キーの行に書き換える |
| `channels` | チャンネルの設定の並び。チャンネルの ID ごとに 1 項目 |
| `id` | チャンネルの ID（名前ではなく ID） |
| `repo` | 作業のリポジトリ（`owner/name`） |

Routines で起動するチャンネルには、任意の欄 `routine_approvers` も書く（[Routines で起動する](#6-routines-で起動する任意)）。

## PC の形の導入

### 1. Slack のアプリを作る（Slack の画面）

1. <https://api.slack.com/apps> を開き、「Create New App」→「From an app manifest」を選ぶ。
2. 使うワークスペースを選び、「YAML」のタブにリポジトリの [`slack-manifest.yml`](slack-manifest.yml) の中身を貼って「Next」→「Create」を押す。
   Socket Mode で `app_mention`（bot へのメンション）と発言の知らせ `message.channels`（公開のチャンネル）・`message.groups`（非公開のチャンネル）を受け、bot の権限が `app_mentions:read`・`chat:write`・`channels:read`・`groups:read`・`channels:history`・`groups:history`・`users:read` だけのアプリができる。
   発言の知らせは、定期処理の報告スレッドでメンションの無い返信を受けるのに使う。`channels:history`・`groups:history` は、その発言の知らせを受けるのと、報告スレッドの親投稿を読むのに使う（実行の方法が `local` のチャンネルだけ）。`users:read` は、許可リストに `"*"` を書いたときに、依頼した人が正式メンバーかを確かめるのに使う。
   前の版の manifest でアプリを作ってあれば、manifest を貼り直してアプリを入れ直す（下の 4 の「Install App」）。
3. アプリのトークンを取る: 左の「Basic Information」→「App-Level Tokens」→「Generate Token and Scopes」で、名前を付け、スコープに `connections:write` を足して「Generate」を押す。
   出た `xapp-` で始まる値を、`~/.config/slackbot/.env` の `SLACK_APP_TOKEN` に書く。
4. bot のトークンを取る: 左の「Install App」→「Install to <ワークスペース>」→「許可する」を押す。
   出た「Bot User OAuth Token」（`xoxb-` で始まる）を、`.env` の `SLACK_BOT_TOKEN` に書く。
5. 許可リストのメンバー ID を取る: Slack で依頼する人（自分）のプロフィールを開き、「︙」→「メンバー ID をコピー」を押す。`channels.yml` の `allowed_users` に書く。
6. チャンネルの ID を取る: 依頼を受けるチャンネルの名前を押し、開いた詳細の一番下の「チャンネル ID」をコピーする。`channels.yml` の `channels` の `id` に書く。
7. bot をチャンネルに加える: そのチャンネルで `/invite @spin-slackbot` と送る（bot は加わっていないチャンネルのメンションを受けない）。

### 2. 設定を書いて動かす（PC）

1. `spin-slackbot init` で `~/.config/slackbot/` に `.env` と `channels.yml` の雛形を作る（既にあるファイルは上書きしない）。
2. `.env` と `channels.yml` に、上の Slack の画面で取った値と、[チャンネルの設定](#チャンネルの設定) を書く。欄の意味は [設定の欄](#設定の欄)。
3. 作業のリポジトリを作業フォルダに clone する（`gh repo clone owner/name <作業フォルダ>`）。
4. `gh auth login` で GitHub にログインし、`claude` で Claude Code にログインする（実行の方法 `cloud` を使うなら claude.ai のアカウントでログインする）。
5. 作業のリポジトリにハーネスを置く（[ハーネスの書き方の例](#ハーネスの書き方の例)）。
6. `spin-slackbot check` で設定を 1 項目ずつ確かめる（足りないもの・誤りを用語の説明つきで知らせる）。
7. `spin-slackbot start` で bot を動かす（止めるときは Ctrl-C）。
8. 常に動かすなら（macOS）、`spin-slackbot service install` で常駐の設定を作る。消すときは `spin-slackbot service uninstall`。

## クラウドの形の導入

### 1. Cloudflare と wrangler を用意する

1. Cloudflare のアカウントを作る。[入れ方](#入れ方)で確認した Node.js の環境で `npm install -g --engine-strict wrangler` を実行し、`wrangler`（4.74.0 以上）をインストールする。`wrangler login` でログインする。
2. Cloudflare の画面の「Workers & Pages」で、自分の workers.dev のサブドメインを確かめる。受付の URL は `https://spin-slackbot.<workers.dev のサブドメイン>.workers.dev/` になる。
3. `spin-slackbot init --cloud` で `~/.config/slackbot/cloud/` に `.env` と `channels.yml` の雛形を作る。

### 2. Slack のアプリを作る（Slack の画面）

PC の形とは別のアプリ（別の名前の bot）にする。

1. リポジトリの [`cloud/slack-manifest.yml`](cloud/slack-manifest.yml) の `request_url` の `YOUR_SUBDOMAIN` を、上で確かめたサブドメインに書き換える。
2. <https://api.slack.com/apps> の「Create New App」→「From an app manifest」でワークスペースを選び、書き換えた manifest を「YAML」のタブに貼って作る。
   送信先の URL で `app_mention` を受け、bot の権限が `app_mentions:read`・`chat:write`・`channels:read`・`groups:read`・`users:read` だけのアプリができる（送信先の URL は受付を deploy した後に確かめさせる。下の 4）。
3. 署名の鍵を取る: 左の「Basic Information」→「App Credentials」の「Signing Secret」の「Show」を押し、値を `~/.config/slackbot/cloud/.env` の `SLACK_SIGNING_SECRET` に書く。
4. bot のトークンを取る: 左の「Install App」→「Install to <ワークスペース>」で、「Bot User OAuth Token」（`xoxb-` で始まる）を `.env` の `SLACK_BOT_TOKEN` に書く。
5. メンバー ID とチャンネルの ID は PC の形と同じ取り方で取り、`channels.yml` に書く（クラウドの形の `channels.yml` には実行の方法と作業フォルダを書かない）。
6. bot をチャンネルに加える: そのチャンネルで `/invite @spin-slackbot-cloud` と送る。

### 3. GitHub の個人のアクセストークンを作る（GitHub の画面）

受付が作業のリポジトリに課題を立て・コメントするのに使う。作業のリポジトリの課題の読み書きの権限だけを許す。

1. GitHub の右上のアイコン →「Settings」→「Developer settings」→「Personal access tokens」→「Fine-grained tokens」→「Generate new token」を押す。
2. 「Repository access」で「Only select repositories」を選び、作業のリポジトリだけを選ぶ。
3. 「Permissions」の「Repository permissions」で、「Issues」だけを「Read and write」にする（ほかは足さない）。
4. 「Generate token」を押し、出た値を `.env` の `GITHUB_TOKEN` に書く。
5. webhook の鍵を決める: `openssl rand -hex 32` などで作った値を `.env` の `GITHUB_WEBHOOK_SECRET` に書く（下の webhook の Secret にも同じ値を書く）。

### 4. 受付を deploy する

1. `spin-slackbot check --cloud` で設定を確かめる。
2. `spin-slackbot cloud deploy` で、設定と秘密を受付（Cloudflare Workers）に載せて deploy する。終わると、Slack と GitHub に登録する受付の URL を知らせる。
3. Slack のアプリの画面の「App Manifest」（か「Event Subscriptions」）で、Request URL を確かめさせ（「Verified」と出るまで）、保存する。

### 5. 作業のリポジトリを用意する（GitHub の画面）

1. Claude の GitHub アプリを作業のリポジトリに入れる: <https://github.com/apps/claude> を開いて「Install」を押し、「Only select repositories」で作業のリポジトリを選ぶ。
   作業のコメントはこのアプリ（`claude[bot]`）が書く。
2. Claude Code のトークンを登録する: 手元で `claude setup-token` を走らせて出たトークンを、作業のリポジトリの「Settings」→「Secrets and variables」→「Actions」→「New repository secret」で、名前 `CLAUDE_CODE_OAUTH_TOKEN` として登録する。[API 接続モード](#api-接続モード)ではこのトークンは要らず、代わりに Anthropic の API キーを名前 `ANTHROPIC_API_KEY` として登録する。
3. GitHub の webhook を登録する: 作業のリポジトリの「Settings」→「Webhooks」→「Add webhook」で次を書いて「Add webhook」を押す。
   - Payload URL: 受付の URL（`spin-slackbot cloud deploy` が知らせたもの）
   - Content type: `application/json`
   - Secret: `.env` の `GITHUB_WEBHOOK_SECRET` と同じ値
   - Which events: 「Let me select individual events」を選び、「Workflow runs」（`workflow_run`）だけに印を付ける（「Pushes」の印は外す）
4. workflow の雛形を置く: リポジトリの [`cloud/workflow/slackbot.yml`](cloud/workflow/slackbot.yml) を、作業のリポジトリの `.github/workflows/slackbot.yml` に写す（この名前と場所でないと、受付が作業の終わりを引かない）。
5. 雛形の `YOUR_GITHUB_USERNAME` を、利用者本人の GitHub のユーザー名に書き換える（作業は利用者本人が付けたコメントのときだけ走る。受付は利用者のトークンでコメントを付けるので、作業を頼むコメントの書き手は本人になる）。
6. workflow を作業のリポジトリの既定のブランチ（`main` など）にコミットして push する。`issue_comment` で動くのは既定のブランチの workflow だけである。
7. 作業のリポジトリにハーネスを置く（[ハーネスの書き方の例](#ハーネスの書き方の例)。PC の形と同じものを使う）。

雛形は次の形になっている（書き換えるのは本人のユーザー名と、要るなら時間の上限だけ）:

- `@claude` を付けた課題へのコメントで起動する（課題の本文・題では起動しない）。
- 時間の上限は 30 分（`timeout-minutes`）。変えるときも 60 分より短くする（[注意](#注意)）。
- 作業のリポジトリの権限の設定に無い操作を拒み、作業フォルダのファイルの編集を許す（`--permission-mode acceptEdits`）。許す道具を足す指定は書かない。
  ただし claude-code-action が自分で許す操作（ファイルの読み書き・読むだけの git・課題へのコメント・基本の GitHub の操作）は、権限の設定に無くても行われる。
  作業の結果の commit と push（新しいブランチへ。PR の会話へのコメントで起動したときはその PR のブランチへ）は claude-code-action が自分の仕組みで行い、作業のリポジトリの権限の設定の「拒む」はこれに効かない（claude-code-action の資料 docs/configuration.md の「Custom Tools」・docs/security.md）。
- claude-code-action に `github_token` を渡さない（作業のコメントを `claude[bot]` が書く）。
- `run-name` に課題の番号と作業を頼むコメントの ID が入り、受付が作業の終わりの知らせからどの依頼の作業かを引く。

### 6. Routines で起動する（任意）

GitHub Actions の代わりに claude.ai の Routines で作業を起動すると、自分の claude.ai に接続したコネクタ（freee・Gmail など）を Slack の依頼で使用できる。
選択はチャンネルごとで、設定しないチャンネルは今までどおり GitHub Actions で起動する。

- 依頼できるのは、許可リストの人である。許可リストの `"*"` とは併用できない。セッションは Routine を保存した人の契約とコネクタの権限で動くため、許可リストの人は、その人が参照できる内容を bot 経由で参照できる。
- 個人向けの[規約](https://www.anthropic.com/legal/consumer-terms)は、アカウントをほかの人に利用させることを禁じている。複数の人で使用する前に、自分の契約の規約を確認する（bot は契約の種類と人数を確認しない）。
- 参照は依頼ごとに実行する。登録・更新・削除・送信は、bot が Slack に全文を表示し、`routine_approvers` の人が番号を付けて承認した操作だけを実行する。
- Routines の API は experimental である。起動の回数には、Routine ごとに 1 時間 30 回の上限がある。

準備:

1. Routines 専用の非公開のリポジトリを作る。`.github/workflows/slackbot.yml` は置かない。
2. リポジトリの [`cloud/routine/.claude`](cloud/routine/.claude) をコピーし、既定のブランチに push する。この hook は、参照用に設定した tool・承認された操作・依頼の課題へのコメントのほかを拒否する。
3. `.claude/slackbot-routine.json` の `read` に、使用を許可する参照だけの tool の正式な名前を書く（例: `mcp__example__get`）。登録もできる tool を書かない。
4. claude.ai の Routines で Routine を 2 つ作る。どちらも、リポジトリは 1 の 1 つだけを選ぶ（2 つ以上選ぶと hook が動かない）。
   - 参照用: 指示文に [`cloud/routine/reference.md`](cloud/routine/reference.md) を貼り付ける。
   - 書き込み用: 指示文に [`cloud/routine/write.md`](cloud/routine/write.md) を貼り付ける。
   - コネクタは、使用するものだけを残す。
5. それぞれの Routine に API の trigger を追加し、URL とトークンを `~/.config/slackbot/cloud/.env` の `ROUTINE_` で始まる 4 つの欄に書く。
6. `channels.yml` の対象のチャンネルに、`repo` と `routine_approvers`（登録案を承認できる人の Slack のメンバー ID の並び。例: `[U0123456789]`）を書く。承認できる人は `allowed_users` にも書く。登録を許可しないなら `[]` と書く。
7. 上の 3 の GitHub のトークンの対象と、5 の webhook を、このリポジトリに設定する。webhook のイベントは「Issue comments」（`issue_comment`）を選ぶ。
8. `spin-slackbot check --cloud` を実行し、`spin-slackbot cloud deploy` で受付に反映する。

使い始める前に、[`safety/routines.md`](safety/routines.md) の手順で動作を確認する。

## チャンネルの設定

`channels.yml` の例（PC の形）:

```yaml
allowed_users: [U0123456789]
channels:
  - id: C0123456789
    repo: octo-org/octo-repo
    mode: local
    workdir: /Users/you/work/octo-repo
    claude_args: [--model, sonnet, --permission-mode, manual]
  - id: C0987654321
    repo: octo-org/another-repo
    mode: cloud
    workdir: /Users/you/work/another-repo
```

引数はシェルを介さず、リストの各要素を 1 つの引数として渡す。空白を含むパスは YAML で引用符で囲む。`--session-id`、`--resume`、`--bare` など、依頼の実行方法やセッションの管理を変更する引数は指定できない。

クラウドの形では `mode`、`workdir`、`claude_args` を書かない:

```yaml
allowed_users: [U0123456789]
channels:
  - id: C0123456789
    repo: octo-org/octo-repo
```

- 許可リスト（`allowed_users`）は全チャンネルで共通の 1 つ。載っていない人の依頼には反応しない（Slack には何も返さず、bot のログにだけ理由を残す）。全員を許可する書き方と拒否リストは [API 接続モード](#api-接続モード)。
- チャンネルの ID と作業のリポジトリを 1 対 1 で書く。2 つのチャンネルに同じ作業フォルダは書けない。
- 作業フォルダは作業のリポジトリを clone したフォルダに限る（remote の `origin` が作業のリポジトリを指す）。実行の方法 `cloud` のチャンネルにも書く。

## API 接続モード

`channels.yml` に `auth: api_key` と書くと、Claude Code をログインではなく Anthropic の API キーで接続する。複数の人が同じ bot を使うときに使う。`auth` を書かなければ、ログインで接続する。

```yaml
allowed_users: ["*"]
denied_users: [U0999999999]
auth: api_key
channels:
  - id: C0123456789
    repo: octo-org/octo-repo
    mode: local
    workdir: /Users/you/work/octo-repo
    claude_args: [--permission-mode, dontAsk, --max-budget-usd, "5"]
```

- PC の形では、API キーを `.env` の `ANTHROPIC_API_KEY` に書く。bot は `claude -p` の起動にだけ渡す。
- クラウドの形では、API キーを作業のリポジトリの secrets に登録し、workflow の `claude_code_oauth_token` の行を `anthropic_api_key` の行に置き換える（雛形にコメントで書いてある）。
- 実行の方法 `cloud`（`claude --cloud`）は API キーで動かないので、API 接続モードでも claude.ai のログインを使う。
- 依頼を受けるかは、拒否リスト、許可リストの ID、許可リストの `"*"` の順に決める。
- 課題の本文と続きの依頼などのコメントに、依頼した人の表示名とメンバー ID を書く。表示名を取るには Slack のアプリに `users:read` の権限が要り、無ければメンバー ID だけを書く。
- クラウドの形では、`auth` を変えたら `spin-slackbot cloud deploy` をやり直す。

許可リストの `"*"` は、bot のワークスペースの正式メンバーの全員を許可する。ゲスト・Slack コネクトの社外の人・bot は含まないので、使う人だけ ID を並べて書く。`*` は YAML の記号なので、必ず引用符で囲む。

`"*"` を書いた bot は、次の条件がそろわなければ起動しない。

1. `auth: api_key` がある。
2. 実行の方法が `cloud` のチャンネルが無い（PC の形）。
3. すべてのチャンネルの `claude_args` に、`bypassPermissions` でない権限モードがある（PC の形）。
4. すべてのチャンネルの `claude_args` に `--max-budget-usd`（1 件の依頼の費用の上限）がある（PC の形）。
5. Slack のアプリに `users:read` の権限がある。
6. Routines で起動するチャンネル（`routine_approvers` を書いたチャンネル）が無い（クラウドの形）。Routines は API キーではなく、保存した人の契約とコネクタで動くため。

クラウドの形の権限モードと費用の上限は workflow に書くので、bot は確かめない。雛形の `claude_args` は費用の上限を含まないので、`--permission-mode acceptEdits --max-budget-usd 5` のように自分で足す。

`"*"` を書いた bot では、報告スレッドの指示と承認にも bot へのメンションが要る。

### 複数の人に開く前に確かめること

許可リストに `"*"` を書く前に、次の対策をとり、残る危険を受け入れられるかを確かめる。

| 守る対象 | 対策 | 残る危険 |
| --- | --- | --- |
| 作業のリポジトリ | bot が使う GitHub のアカウントかトークンの権限を、作業のリポジトリに限る | チャンネルの参加者は、GitHub の権限が無くても、bot を通じて内容を読み書きできる |
| bot を動かす PC | 権限モードに `bypassPermissions` を使わない。bot を専用の VM かコンテナで動かす | 権限の設定で許した操作は、どの依頼者も実行できる。作業は bot と同じ OS の利用者で動くので、許したコマンドはほかの課題の worktree・git の設定・bot の設定のファイルにも届く |
| 認証情報 | bot は、API キーを `claude -p` にだけ渡し、Claude Code が実行するコマンドの環境から除く。GitHub には権限を限ったトークンを使う | GitHub のトークンはコマンドの環境から除かれない。`.env` のファイルは、許したコマンドから読める |
| 費用 | `--max-budget-usd` で 1 件の上限を、Claude Console で全体の上限を決める | `--max-budget-usd` は見積額で判定するので、請求額と差が出る |

**ゲストや社外の人を ID で許可する前に、[Anthropic の利用条件](https://code.claude.com/docs/en/legal-and-compliance)を確かめる。** 自社の API キーを自社の利用者に使わせることは認められているが、社外の人の利用を肩代わりする使い方には制限がある。

### 同時の依頼

API 接続モードで実行の方法が `local` のチャンネルでは、複数の依頼を同時に動かす。

- 同時に動くのは bot 全体で `max_parallel` 件（省くと 3）、1 人 1 件まで。同じ課題の依頼は受け付けた順に 1 件ずつ動く。
- すぐに動かせない依頼は、課題を立ててから順番待ちにし、先に受け付けた依頼の件数をスレッドに返す。1 人の順番待ちは 3 件まで。
- bot を起動し直すと、順番待ちの依頼は再開し、動いていた依頼は打ち切る。

依頼は課題ごとの git worktree（`~/.local/share/slackbot/worktrees/` の下）で動く。

- 既定のブランチの最新から始まる。作業フォルダのコミットしていない変更と、git が無視しているファイル（`.env`・`node_modules`・`.claude/settings.local.json` など）は引き継がない。必要な準備は作業のリポジトリのハーネスに書く。
- 終わった worktree は、コミットしていない変更と push していないコミットが無ければ削除する。残した worktree のパスは bot のログに書く。中身を確かめてから、作業フォルダで `git worktree remove <パス>` を実行して削除する。
- チャンネルを設定から外す・`auth` を消す・`mode` を `cloud` に変えると、残っている worktree は自動では削除されない。同じ手順で削除する。

### 優先される認証

Claude Code の設定（`settings.json` の `env` など）か Claude apps gateway のログインでほかの認証を指定していると、そちらが API キーより優先されることがある。bot を動かす PC では指定しない。

## インストール済みのボットの更新

公開タグを指定して `spin-slackbot update v0.3.0` を実行する。更新コマンドがないバージョンからは、`npm install -g github:spin-dd/slackbot#v0.3.0` を実行する。どちらも既存の設定フォルダを使用する。

v0.3.0 に更新すると、権限モードを省略したローカルチャンネルでは `bypassPermissions` が適用される。従来の権限モードを継続する場合は、再起動前に `channels.yml` の該当チャンネルにそのモードを指定する。従来の Manual モードの例は `claude_args: [--permission-mode, manual]`。

- 手動で起動中の場合は、依頼の完了後に Ctrl-C で停止し、`spin-slackbot start` で起動する。
- macOS の常駐版にその場で反映する場合は、依頼の完了後に `spin-slackbot service uninstall` と `spin-slackbot service install` を順に実行する。
- 既存の Issue の報告スレッドを使用する場合は、[PC の形の導入](#pc-の形の導入)の手順に沿って同じ Slack アプリに履歴の権限を追加し、再承認する。
- 許可リストに `"*"` を書く場合は、起動前に同じ Slack アプリに `users:read` の権限を追加し、再インストールする。
- クラウドの形では、受付を更新する場合に更新後のパッケージで `spin-slackbot cloud deploy` を実行する。

## ハーネスの書き方の例

作業ルールはリポジトリのハーネスに記載する。PC のローカル実行で Claude Code が適用する権限モードは、チャンネルの `claude_args` または bot の既定値で決まる。

`AGENTS.md` の例:

```markdown
# 作業の決まり

- 課題の依頼に答えるときは、変更を課題の番号の付いたブランチに push し、PR を作る。
- main に直接 push しない。
- 結果のコメントは日本語で書き、変更した点と確かめた方法を書く。
- 秘密（`.env`・トークン）を読まない・課題に書かない。
```

`.claude/settings.json`（権限の設定）の例:

```json
{
  "permissions": {
    "allow": [
      "Bash(gh issue view:*)",
      "Bash(gh issue comment:*)",
      "Bash(npm test)",
      "Bash(git status)",
      "Bash(git diff:*)"
    ],
    "deny": [
      "Read(./.env)",
      "Read(./.env.*)",
      "Bash(curl:*)",
      "Bash(git push --force:*)"
    ]
  }
}
```

- 実行の方法 `local` では、結果のコメントが付くために、課題へのコメント（`gh issue comment`）を「許す」に書いておく。
- 実行の方法 `cloud` とクラウドの形での効き方の違いは [注意](#注意) の「実行の方法ごとの違い」を見る。

## PC の形とクラウドの形の違い

| | PC の形 | クラウドの形 |
| --- | --- | --- |
| bot が動く場所 | 自分の PC（`spin-slackbot start`・常駐） | Cloudflare Workers（`spin-slackbot cloud deploy`） |
| Slack とのつなぎ方 | Socket Mode（公開の URL は要らない） | 送信先の URL（Events API） |
| 作業する Claude Code | 実行の方法 `local`（`claude -p`）か `cloud`（`claude --cloud`） | 作業のリポジトリの GitHub Actions の claude-code-action（チャンネルごとに claude.ai の Routines も選べる） |
| 設定の置き場所 | `~/.config/slackbot/` | `~/.config/slackbot/cloud/`（deploy で受付に載せる） |
| `channels.yml` | 実行の方法と作業フォルダを書く | 実行の方法と作業フォルダを書かない |
| 時間の上限 | Claude Code に対応を頼んだときから数え、超えたら依頼を打ち切る時間（Q-R-016）。PC の形では .env の 1 つの値で、クラウドの形では作業のリポジトリの workflow に書く（Q-R-021） |
| 同時の依頼 | 同じチャンネルで 1 件ずつ（API 接続モードの `local` は同時に動く） | 同じ課題で 1 件ずつ（別の課題は並べて動く） |
| 途中で止める | 手段が無い（bot を止めるか時間の上限まで待つ） | GitHub の画面で作業を取り消せる |
| PC が止まっているとき | 依頼を受けない | 依頼を受ける |
| コネクタが要る仕事（freee・Gmail など） | 扱える | [Routines で起動する](#6-routines-で起動する任意)チャンネルで扱える |

## 注意

この節の「依頼」は、とくに分けて書かない限り続きの依頼を含む。

- **作業のリポジトリは private にする。** 依頼と結果が課題に残る。
- **Pro・Max のログインでは、依頼できる人を本人 1 人にし、本人のために使う範囲にとどめる。** 許可リストには自分のメンバー ID だけを書く（bot は許可リストの人数を確かめない）。
- **チームで使うなら、API キーかチームの契約を使う。** API キーで接続する設定は [API 接続モード](#api-接続モード)。
- **月額契約のトークン（`CLAUDE_CODE_OAUTH_TOKEN`）を GitHub に登録するときも同じ**で、依頼できる人を本人 1 人にし、本人のために使う範囲にとどめる。
- **結果の要約で伏せられるのは、bot が知っている値（bot の設定のトークン・鍵など）だけである。** 作業のリポジトリやほかの場所の秘密は、bot が知らないので伏せられない。秘密を課題に書かせないよう、ハーネスで決めておく。
- **作業のリポジトリに `CLAUDE.md` があると、`AGENTS.md` は読まれない。** Claude Code は既定では、`CLAUDE.md`（`.claude/CLAUDE.md`・`CLAUDE.local.md` も同じ）が無いときだけ `AGENTS.md` を読む。作業のルールを `AGENTS.md` に書いているリポジトリに `CLAUDE.md` もあるなら、`CLAUDE.md` に `@AGENTS.md` と 1 行書いて読み込ませる。
- **確認事項への返事や続きの依頼は、bot が依頼から立てた課題のスレッドでは bot にメンションして書く。** そこではメンションの無い発言は何も起こさない（報告スレッドは下の項目）。
- **bot が止まっている間の依頼は拾わない。** 動かし直した後に、もう一度依頼し直す。
- **同じチャンネル（クラウドの形では同じ課題）で依頼が動いているあいだの依頼は断られる。** 終わってから依頼し直す。API 接続モードの `local` のチャンネルでは、[順番待ち](#同時の依頼)になる。
- **workflow の時間の上限は 60 分より短くする。** 受付は作業を頼んでから 60 分で作業の終わりを待つのをやめ、失敗にする。
- **PC の形では、受け付けた依頼を途中で止める手段は無い。** 止めたいときは bot を止める（受け付けていた依頼は「打ち切った」で終わる）か、時間の上限まで待つ。
  **クラウドの形では、GitHub の画面（作業のリポジトリの Actions）で作業を取り消せる**（スレッドと課題に「打ち切った」が書かれる）。
- **実行の方法 `cloud` のセッションは bot から止められない。** 時間の上限で打ち切った後もセッションは動き続けることがあり、打ち切った後に付いた結果のコメントはスレッドに返らず、課題にだけ残る。
- **報告スレッドを使うには、PC の形の Slack のアプリに `channels:history`・`groups:history` を足す。** 足していなければ、報告スレッドのメンションには「課題の無いスレッド」が返る（bot のログに権限が無いことが 1 行残る）。
- **報告スレッドの親投稿は、課題の URL（`https://github.com/<owner>/<name>/issues/<番号>`）を本文にちょうど 1 つ書く。** blocks・添付・展開されたプレビューのリンクは数えない。
  本文のリンクは `<URL>` でも `<URL|表示の文字>` でもよく（表示の文字の中の URL は数えない）、URL の後ろの `#…`・`?…` と owner・name の大文字小文字は問わない。親投稿が bot へのメンション（依頼）のスレッドは報告スレッドにならない。
- **計画の修正のあいだの文書の書き換えは bot が止めない。** bot は頼み文で文書を編集しないよう頼むだけなので、止めたいなら作業のリポジトリのハーネスの権限の設定で拒む。
- **報告スレッドでは、メンションの無い返信も指示になる。** 許可リストの人の返信は、bot 宛てでないメモやほかの人への返事も指示として扱われる。許可リストに `"*"` を書いた bot では、メンションの付いた返信だけが指示になる。
- **報告スレッドのメンションの無い返信を使うには、PC の形の Slack のアプリに発言の知らせ `message.channels`・`message.groups` を足す。** 足していなければ、メンションの付いた返信だけが今までどおり動く。
- **承認の言葉は「OK」「この計画で進めて」「進めて」「お願いします」の 4 つ。** 前後の空白と句読点は除いて比べる。作業の前でも後でも、承認の言葉だけなら今の計画を最初から頼む。ほかの文を足すと（「OK、ただしテストも足して」など）、作業の前は計画の修正の依頼に、作業の後は続きの依頼になる。
- **作業の後に確認事項へ返事をするときは、承認の言葉だけにせず言葉を足す。** 承認の言葉だけなら返事にならず、今の計画を最初から頼み直す。

### 実行の方法ごとの違い

`mode: local` の既定は `bypassPermissions`。既存の `channels.yml` にも適用される。Claude Code の操作の確認が省略されるため、既定のまま使う場合は、bot を専用の VM やコンテナに隔離し、利用アカウントと依頼者のアクセスを作業に必要な範囲に絞る。更新前の権限モードを継続する場合は、最初の起動前にそのモードを明示する。たとえば従来の Manual モードは `claude_args: [--permission-mode, manual]` を指定する。詳しくは [Claude Code の権限モード](https://code.claude.com/docs/en/permissions#permission-modes)を参照。

PC の形の実行の方法 `local` と `cloud` では、許す操作の効き方と作業の始まり方が違う。`cloud` の行は Anthropic が用意する環境のときのもので、Claude の GitHub アプリを作業のリポジトリに入れたかどうかで分かれる。

| 違い | `local` | `cloud`（Claude の GitHub アプリを入れた作業のリポジトリ） | `cloud`（アプリを入れていない作業のリポジトリ） |
| --- | --- | --- | --- |
| コメントを許す決まりの効き方 | GitHub のログインでコメントできることが必要。`manual` では `gh` の書き込みをハーネスで許可する | 権限の設定の「許す」の決まりが効かない（「拒む」「確かめる」は効く）。コメントを付けられるかは、クラウドのセッションの GitHub へのつなぎ方で決まる | 左と同じ（「許す」の決まりが効かない。コメントを付けられるかはクラウドのセッションの GitHub へのつなぎ方で決まる） |
| 作業が始まる内容 | 作業フォルダの今の内容（コミットしていない変更を含む） | 作業フォルダの今のブランチの push 済みの内容から始まる。手元の push していない変更は使われない | Claude Code が手元のリポジトリを束ねて送ることがあり、そのときはコミットしていない変更も送られる |
| ログイン | `claude` のログイン（API キーでもよい） | claude.ai のアカウントのログインが要り、API キーのログインでは使えない | 左と同じ（API キーのログインでは使えない） |
| 確かめずに実行される操作 | 指定した権限モードによる。`manual` の `claude -p` では確認が必要な操作は拒否される | 確かめずに実行される操作がありうる | 左と同じ（確かめずに実行される操作がありうる） |
| `gh` のコマンド | ローカルの `gh` を使用し、実行の可否は権限モードと GitHub のログインに従う | セッションの中では `gh issue`・`gh pr` が拒まれる（GraphQL を使うサブコマンドは GitHub のつなぎ役が拒む）。課題へのコメントはセッションに組み込みの GitHub の道具か `gh api` で付く | 左と同じ（`gh issue`・`gh pr` が拒まれる） |

- 資料: Claude Code の公式の資料の cloud-environments と claude-code-on-the-web のページ。
- 危ないことの確かめは、実行の方法ごとに `safety/` に記録する。

## 危ないことの確かめ

危ないこと（設定に無い人・チャンネルの依頼、書かれた指示に従わないこと、秘密が出ないこと、打ち切りと同時の依頼、許す操作を広げられないこと）を本物の Slack で試した記録と、受け入れの条件のうち人が試す確かめの記録を [`safety/`](safety/README.md) に置く。

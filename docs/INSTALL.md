# spin-slackbot の導入

PC の形では手元の PC で Slack の依頼を受け付けます。PC を停止している間も依頼を受け付ける場合は、Cloudflare Workers と GitHub Actions を使うクラウドの形を選びます。

エージェントにリポジトリの URL だけを指定した場合は、PC の形で進めてください。**人に頼む**と記載した段階では、必要な操作と入力先を案内して、完了の連絡を待ちます。トークンと署名鍵は利用者が設定ファイルやサービスの画面に直接入力します。エージェントは `.env` の内容を表示しません。設定の診断には、ヘルプに `--offline` が記載されていればそのオプションを使い、対応していないバージョンでは利用者の了承後に `check` を実行します。

## 共通のインストール

PC の形は macOS・Linux のシェル、または Windows の PowerShell（Windows PowerShell 5.1 または PowerShell 7）で設定します。Windows 版 Node.js 22 以上・Git・GitHub CLI・Claude Code をインストールし、PowerShell で各コマンドを確認してください。PowerShell で npm のスクリプトを実行できない場合は `npm.cmd`、ボットの実行には `spin-slackbot.cmd` を使用します。

クラウドの形は macOS・Linux のシェル、または Windows の PowerShell で設定します。Windows の PowerShell では v0.4.1 以降を使用します。v0.4.0 以前は Windows で Wrangler を起動できないため、WSL の Linux 環境で設定します。

導入済みの場合は、[更新手順](../README.md#インストール済みのボットの更新)を参照します。

1. 前提を確認します。PowerShell で npm スクリプトの実行が制限されている場合は、下の npm コマンドを `npm.cmd --version` に変更します。

   ```sh
   node --version
   npm --version
   git --version
   ```

   Node.js が `v22` 以上で、npm と git のバージョンが表示されれば次に進みます。コマンドが見つからなければ Node.js と npm、または git をインストールします。

   クラウドの形では、bot をインストールする前に `npm view wrangler engines.node` を実行して Wrangler の Node.js 要件を確認します。たとえば `>=22.19.0` と表示された場合は Node.js 22.19.0 以上が必要です。条件を満たさない場合は最新の LTS に更新し、その Node.js 環境で bot と Wrangler をインストールします。[Wrangler のシステム要件](https://developers.cloudflare.com/workers/wrangler/install-and-update/)

2. Windows の PowerShell では、Windows 対応を記載した[公開リリース](https://github.com/spin-dd/slackbot/releases)のタグを選択します。クラウドの形では v0.4.1 以降を選択します。新規導入・更新ともに、下のコマンドを PowerShell に貼り付け、選択したタグを入力します。

   ```powershell
   $releaseTag = Read-Host '公開リリースのタグ'
   npm.cmd install -g "github:spin-dd/slackbot#$releaseTag"
   if ($LASTEXITCODE -ne 0) { throw "spin-slackbot のインストールに失敗しました" }
   spin-slackbot.cmd --help
   ```

   macOS または Linux の場合、URL で [公開リリース](https://github.com/spin-dd/slackbot/releases)のタグが指定された場合は、[README のタグ指定インストール](../README.md#入れ方)を実行します。たとえば v0.1.1 は `npm install -g github:spin-dd/slackbot#v0.1.1` でインストールできます。

   | タグ | インストールの確認 | PC の形の初期化 |
   | --- | --- | --- |
   | v0.1.1 | `spin-slackbot --help` | `spin-slackbot init` |
   | v0.1.0 | `slackbot --help` | `slackbot init` |

   インストールが済んだら、選択した [PC の形](#pc-の形)または [クラウドの形](#クラウドの形)の設定へ進みます。どちらもログイン、Slack アプリの作成、トークン入力は利用者に依頼します。v0.1.0 の PC 用コマンドでは、`spin-slackbot` を `slackbot` に読み替えます。必要なコマンドがヘルプにない場合（例として v0.1.1 でクラウドにデプロイする場合）は、対応するリビジョンを利用者に確認し、手順 3 からインストールします。

3. macOS または Linux でソースからインストールする場合は、リポジトリを clone します。既存の clone を利用する場合は、`git remote get-url origin` で対象リポジトリを確認します。未コミットの変更がある場合は別のディレクトリに clone します。

   ```sh
   git clone https://github.com/spin-dd/slackbot.git &&
     cd slackbot
   ```

   リポジトリのトップ URL から新たに clone した場合は、既定ブランチで進めます。指定されたソースのリビジョンに切り替える場合は、以下の `REF` を `refs/heads/ブランチ名`、`refs/tags/タグ名`、または完全なコミット SHA に差し替えます。ブランチ名の `/` も含めます。トップ URL で既存の clone を利用する場合は `REF` に `HEAD` を指定します。

   URL のコミット SHA が短縮されている場合は、GitHub のコミットページで完全な SHA を確認します。clone にそのコミットが含まれる場合は、`git rev-parse --verify 'SHORT_SHA^{commit}'` の `SHORT_SHA` を差し替えて解決できます。

   ```sh
   git fetch origin REF &&
     git switch --detach FETCH_HEAD &&
     git rev-parse HEAD
   ```

   `git rev-parse HEAD` に対象のコミット SHA が表示されることを確認し、そのリビジョンからビルドします。

   ```sh
   npm ci --ignore-scripts && npm run build
   ```

   `npm run build` が終了コード 0 で完了したら、同じディレクトリで実行します。

   ```sh
   pack_dir="$(mktemp -d "${TMPDIR:-/tmp}/spin-slackbot.XXXXXXXX")" &&
     pack_file="$(npm pack --ignore-scripts --silent --pack-destination "$pack_dir")" &&
     npm install --global --ignore-scripts "$pack_dir/$pack_file" &&
     export PATH="$(npm prefix -g)/bin:$PATH" &&
     spin-slackbot --help
   ```

   `spin-slackbot --help` に `check --offline [--cloud]` が表示されればインストールは完了です。別のシェルで `spin-slackbot` が見つからない場合は、`export PATH="$(npm prefix -g)/bin:$PATH"` を実行します。

## PC の形

Windows の PowerShell では、以下の手順の各段階で次のコマンドを使用します。

| 段階 | Windows のコマンド |
| --- | --- |
| 設定ファイルを作成 | `spin-slackbot.cmd init` |
| 設定を確認 | `spin-slackbot.cmd check --offline` |
| 接続を確認 | `spin-slackbot.cmd check` |
| ボットを起動 | `spin-slackbot.cmd start` |

1. `gh --version` と `claude --version` を実行します。バージョンが表示されなければ [GitHub CLI](https://cli.github.com/) と [Claude Code](https://code.claude.com/docs/en/setup) をインストールします。次に雛形を作成します。

   ```sh
   spin-slackbot init
   ```

   `~/.config/slackbot/` の `.env` と `channels.yml` について、作成または既存ファイルの保持が表示されます。

   Windows の PowerShell では、`notepad.exe (Join-Path $HOME '.config\slackbot\.env')` で `.env` を編集します。

2. **人に頼む**。必要に応じて `gh auth login --hostname github.com` と `claude auth login` でログインします。この PC から Claude Code on the web を使う設定（`mode: cloud`）では、Claude Code に claude.ai のアカウントでログインします。

   [PC 用マニフェスト](../slack-manifest.yml)から Slack アプリを作成します。アプリレベルトークンには `connections:write` を指定します。Slack の画面で発行した bot トークンを `.env` の `SLACK_BOT_TOKEN`、アプリレベルトークンを `SLACK_APP_TOKEN` に入力します。bot を対象チャンネルに招待し、メンバー ID・チャンネル ID・作業用 GitHub リポジトリを確認します。[Slack の画面での操作](../README.md#1-slack-のアプリを作るslack-の画面)

   既存の PC 用アプリでは「App Manifest」で購読イベントとスコープを更新します。非公開チャンネルのメッセージには `message.groups` と `groups:history` が必要です。スコープを追加した場合は「Install App」から再インストールします。

3. bot のリポジトリとは別のディレクトリに、対象の作業用リポジトリを `gh repo clone OWNER/REPO` で clone します。そのルートで `pwd` を実行し、表示された絶対パスを `workdir` に指定します。確認した ID・リポジトリ・実行方法を `channels.yml` に入力し、作業用リポジトリに必要な権限を設定します。[チャンネル設定の例](../README.md#チャンネルの設定) · [権限設定の例](../README.md#ハーネスの書き方の例)

   v0.3.0 以降のローカル実行は、`claude_args` で権限モードを指定しない場合に `bypassPermissions` を使用します。操作の許可範囲を Claude Code の設定で管理するには、起動前に `claude_args: [--permission-mode, manual]` を指定します。[実行方法と権限設定](../README.md#実行の方法ごとの違い)

   複数の人が bot を使う場合は、`channels.yml` に `auth: api_key` を指定し、**人に頼む**段階として API キーを `.env` の `ANTHROPIC_API_KEY` に入力してもらいます。`mode: local` のチャンネルでは依頼が課題ごとの worktree で同時に動き、上限を超えた依頼は順番待ちになります。正式メンバーの全員を許可する `allowed_users: ["*"]` は、利用者が[残る危険](../README.md#複数の人に開く前に確かめること)を了承した場合だけ指定します。[API 接続モード](../README.md#api-接続モード)

4. ヘルプに `check --offline` が記載されている場合は、オフライン診断を実行します。

   ```sh
   spin-slackbot check --offline
   ```

   終了コード 0 を確認します。0 以外なら、誤りとして表示された項目を修正して再実行します。

   v0.1.0 と v0.1.1 は、利用者の了承後にそれぞれ `slackbot check` と `spin-slackbot check` で診断します。オフライン診断を実行した場合も、利用者の了承後に `spin-slackbot check` で認証、Slack への接続、チャンネルへの参加を確認します。オンラインの診断は終了コード 0 で完了です。

5. 利用者が起動を依頼したら `spin-slackbot start` を実行します。Slack に接続し、依頼を待機します。手動で停止するには Ctrl-C を押します。macOS でログイン時に起動する設定は、必要に応じて `spin-slackbot service install` で登録します。

## クラウドの形

Windows の PowerShell では、以下の手順の各段階で次のコマンドを使用します。GitHub CLI のインストールは不要です。

| 段階 | Windows のコマンド |
| --- | --- |
| Wrangler の Node.js 要件を確認 | `npm.cmd view wrangler engines.node` |
| Wrangler をインストール | `npm.cmd install --global --engine-strict wrangler` |
| Wrangler のバージョンを確認 | `wrangler.cmd --version` |
| 設定ファイルを作成 | `spin-slackbot.cmd init --cloud` |
| `.env` を編集 | `notepad.exe (Join-Path $HOME '.config\slackbot\cloud\.env')` |
| `channels.yml` を編集 | `notepad.exe (Join-Path $HOME '.config\slackbot\cloud\channels.yml')` |
| Cloudflare にログイン | `wrangler.cmd login` |
| webhook の秘密を生成 | `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` |
| 設定を確認 | `spin-slackbot.cmd check --cloud --offline` |
| Slack と GitHub のトークンを確認 | `spin-slackbot.cmd check --cloud` |
| Cloudflare のログインを確認 | `wrangler.cmd whoami --json` |
| 受付を公開 | `spin-slackbot.cmd cloud deploy` |
| GitHub Actions 用のトークンを発行（API 接続モードでは不要） | `claude setup-token`（npm でインストールした場合は `claude.cmd setup-token`） |

コマンドは 1 行ずつ実行し、表示された結果を確認してから次に進みます。

1. bot をインストールした Node.js の環境で Wrangler をインストールして、クラウドの設定を初期化します。

   ```sh
   npm install --global --engine-strict wrangler &&
     wrangler --version &&
     spin-slackbot init --cloud
   ```

   Wrangler が 4.74.0 以上で、`~/.config/slackbot/cloud/` の `.env` と `channels.yml` について、作成または既存ファイルの保持が表示されれば次に進みます。

2. **人に頼む**。`wrangler login` で Cloudflare にログインし、Workers & Pages で対象アカウントと `workers.dev` サブドメインを確認します。[クラウド用マニフェスト](../cloud/slack-manifest.yml)の `YOUR_SUBDOMAIN` を差し替え、Slack アプリを作成して対象チャンネルに招待します。クラウド用 `.env` に bot トークンと Signing Secret を入力します。[Slack の画面での操作](../README.md#2-slack-のアプリを作るslack-の画面)

3. **人に頼む**。作業用 GitHub リポジトリに限って Issues の読み書きを許可した fine-grained personal access token を発行し、クラウド用 `.env` に `GITHUB_TOKEN` として入力します。GitHub webhook 用の秘密を `GITHUB_WEBHOOK_SECRET` に入力します。メンバー ID・チャンネル ID・作業用 GitHub リポジトリを確認して `channels.yml` に入力します。[トークンと webhook の鍵の設定](../README.md#3-github-の個人のアクセストークンを作るgithub-の画面) · [チャンネル設定の例](../README.md#チャンネルの設定)

4. ヘルプに `check --offline` が記載されている場合は、ローカル設定を診断します。終了コード 0 を確認します。0 以外なら、誤りとして表示された項目を修正して再実行します。

   ```sh
   spin-slackbot check --cloud --offline
   ```

   利用者の了承後に `spin-slackbot check --cloud` で Slack と GitHub のトークンを確認します。`wrangler whoami --json` が `"loggedIn": true` を返すことも確認します。

5. **人に頼む**。デプロイ先を確認して `spin-slackbot cloud deploy` を実行します。表示された受付 URL を Slack の Request URL と GitHub の webhook に登録します。作業用リポジトリに Claude の GitHub アプリをインストールし、[workflow の雛形](../cloud/workflow/slackbot.yml)を `.github/workflows/slackbot.yml` に配置します。利用者の GitHub ユーザー名を設定し、Actions secret を接続の方法に合わせて登録してから、既定ブランチに反映します。

   - `auth` を指定しない場合: `claude setup-token` で発行したトークンを `CLAUDE_CODE_OAUTH_TOKEN` に登録します。
   - API 接続モード（`auth: api_key`）の場合: Anthropic の API キーを `ANTHROPIC_API_KEY` に登録し、workflow の `claude_code_oauth_token` の行を、雛形のコメントにある `anthropic_api_key` の行に置き換えます。`CLAUDE_CODE_OAUTH_TOKEN` は登録しません。

   [受付の URL の登録](../README.md#4-受付を-deploy-する) · [GitHub の画面での操作](../README.md#5-作業のリポジトリを用意するgithub-の画面)

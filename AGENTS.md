# AGENTS.md

Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる汎用の bot。

インストールを依頼された場合は、[導入ガイド](docs/INSTALL.md)の手順に従う。要求、CLI、連携の仕様は [README のドキュメント一覧](README.md#ドキュメント)から参照する。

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

## autopilot の速度・待ちの記録

autopilot の速度・待ち・費用の課題を扱う（調べる・起票する）ときは、次を先に読む。指示が無くても読む:

- 外側のループの起動の記録 `.claude/plans/spec-autopilot-v1-loop/`（stream-json の `written_at` から段ごとの時間を出す）
- 判定役の記録の表 `spec-review/v1-judges.csv`（`python3 <spec-loop の根>/scripts/judge-runs.py summary spec-review` で判定役 × モデルごとに数える。`summary` は秒を出さないので、時間は表の `秒` の列を回・レビューごとに足す）
- 形式検査の記録 `docs/v1/spec/formal/*/README.md` の `検査の重さ` と、対象ごとの `.cfg` の本数
- 起動の記録の中の `キャッシュから` の件数と `permission_denied` の件数（拒まれたコマンドの形も）

`<spec-loop の根>` は `~/.claude/plugins/cache/claude-code-setup/spec-loop/` の下の最新の版のディレクトリ（`tools/autopilot/run.sh` と同じ選び方）。

速度改善の案を hdknr/claude-code-setup に起票するときは:

- 数字ごとに、どの記録から測ったかを書き、推定と実測を分ける
- #1980・#1981 で扱った案（判定役の並列・TLC のキャッシュの既定・時間切れの状態遷移図・Bash の形・--wait の区切り・TLC の作業ディレクトリ）は、効いたか・残ったかとして書き、同じ案を新しく出さない
- 起票の前に本文を見せて確認を取る

## 実装（TypeScript の npm パッケージ）

- ソースは `src/`、テストは `test/`。Node.js 22 以上（`package.json` の `engines`）。
- コマンド名は `spin-slackbot`（`package.json` の `bin` → `dist/bin.js`。#95 で `slackbot` から改名。パッケージ名・設定の置き場所 `~/.config/slackbot/` は `slackbot` のまま）。`prepare` が `tsconfig.build.json` で `src/` だけを `dist/` にビルドする。
- **`dist/` は main にコミットしない**（`.gitignore`）。ビルドした `dist/` を含むのは、リリースのタグを打つ commit だけ（下の「リリースの手順」。#40）。
- 入れ方は要求「入れ方とコマンド」のとおり `npm install -g github:spin-dd/slackbot#<タグ>` と `npx github:spin-dd/slackbot`。
  タグ無しの `npx github:spin-dd/slackbot` は main を取り、`prepare` でビルドする（global でないので devDependencies が入る）。
  **タグ無しで global に入れる `npm install -g github:spin-dd/slackbot` は落ちる**（`sh: tsc: command not found`。下の「リリースの手順」の理由と同じ）——案内しない。

### リリースの手順（タグを打つ commit に `dist/` を含める。#40）

今の npm（11.19.1 で確かめた）は、git から入れる物の `package.json` の `scripts` に `prepare`・`build` など（`scripts/git-prepare-scripts.mjs` の一覧）が 1 つでもあると、
包む前に clone の中で `npm install` を走らせる（git の依存の下ごしらえ）。`npm install -g github:…` ではその `npm install` が global の形で走り、
devDependencies（typescript）が入らずに `prepare` のビルドが落ちる。`prepare` がビルドを飛ばしても、その `npm install` が clone を global の置き場所に繋ぎ、入れた先が消えた clone を指して壊れる。
だから、タグを打つ commit は main の commit を親にして、**ビルドした `dist/` を含め、`package.json` の `scripts` から一覧の項目を外す**。この commit は main に入れない（タグだけが指す）。

```bash
git switch --detach <main のタグにしたい commit>   # タグにしたい main の commit に移る
npm ci --ignore-scripts
npm run release:commit                # HEAD をビルドし、dist/ を含めた commit を作って SHA を出す（ブランチ・index は動かさない。commit していない変更か src/ の追跡していないファイル（無視している物も）があると止まる）
git tag -a <タグ> <出た SHA> -m "spin-slackbot <タグ>"
npm run smoke:git -- <タグ>            # そのタグを git+file から -g --prefix で入れて spin-slackbot --help を見る・dist/ が src/ のビルドと同じかを見る
git push origin <タグ>                 # smoke:git が緑のときだけ。赤なら git tag -d <タグ>
```

- `npm run smoke:git -- <タグ>` はタグ（参照）が要る——npm は git の依存を clone して取るので、どの参照からも辿れない commit は取れない。
- `package.json` の `version` は上げない（版はタグで固定する）。

### verify の手順（歯止めを全部回す 1 本のコマンド）

```bash
npm ci --ignore-scripts   # 初回だけ。依存を lockfile のとおり入れる
npm run verify
```

`npm run verify` は次を順に全部回し、どれかが落ちれば 0 以外で終わる:

1. `npm run typecheck` — 型の検査（`tsc --noEmit`。`src/`・`test/`・`worker/src/`。受付のソースを Worker の環境の型で検査するのは `npm test` の中——下の「受付（クラウドの形の Worker）」）
2. `npm test` — テストを全部回す（`.build/` にビルドしてから `node --test`。`scripts/run-tests.mjs` が `test/` の `*.test.ts` を 1 つも落とさずに渡す。`*.test.ts` が無い・`*.test.ts` でないのに `*.spec.ts`・`*.test.mts` のような名前か `node:test` を読み込むファイルがある・ビルド漏れ・通ったテストが 0 件のどれでも落ちる）
3. `npm run build` — 配る物のビルド（`dist/`）
4. `npm run smoke:pack` — `npm pack` した物を一時のフォルダに `-g --prefix` で入れ、`spin-slackbot --help` が 0 で終わるかと、入れ直しを挟んだ `spin-slackbot init`（一時の HOME）が設定をホームに残し、入れた先のフォルダと cwd に何も置かないかを見る
5. `npm run smoke:git` — 作業ツリーの中身を一時のリポジトリに写し、`scripts/release-commit.mjs` でリリースの commit を作り、それを `git+file://…#<SHA>` から一時のフォルダに `-g --prefix` で入れて `spin-slackbot --help` が 0 で終わるかを見る（`dist/` を含むか・`scripts` に一覧の項目が無いか・`dist/` が `src/` のビルドと同じかも見る。上の「リリースの手順」）

CI（`.github/workflows/ci.yml`）も同じ形で回す: PR と main への push で、Node.js 22（`engines` の下限）と今の LTS の上で `npm ci --ignore-scripts` → `npm run verify`。Actions は SHA で固定する。

### テストの決まり

- **外の世界（Slack・GitHub の `gh`・Claude Code の `claude -p`・時計・プロセス）は、`src/deps.ts` の口（`Deps`）を通して呼ぶ。** 機能のコードは `child_process`・`Date`・`setTimeout`・`fetch` を直に呼ばない。
  本物は `src/real.ts` の `createRealDeps` が作り、CLI の入口だけが呼ぶ。テストは `test/fakes.ts` の偽物を渡す。
- **テストのファイルは `test/` の下に `*.test.ts` の名前で置く**（ほかの名前は `npm test` が拾わない。`*.test.ts` でないのに `*.spec.ts` のような名前か `node:test` を読み込むファイルがあると落ちる）。偽物などの助けは `*.test.ts` でない名前（`test/fakes.ts`）にし、`node:test` を読み込まない。
- **テストは本物に繋がない。** `npm test` は `SLACKBOT_NO_REAL=1` で走り、そのとき本物の口を作ると投げる。
- **設定と秘密は `~/.config/slackbot/` に置き、入れた先のフォルダ（`dist/` の隣）と cwd には置かない。** 読む口は `src/config.ts`。
- **機能の Issue のテストの名前は、仕様のテストケースの番号で始める**——`test("F1-3: …")`・`test("C1-4: …")`。番号は `docs/v<n>/spec/` のテストケースの表の第 1 列のまま書き、1 つのテストに 1 つの番号を置く（2 つのケースを確かめるなら、テストを分ける）。

### 受付（クラウドの形の Worker）

- **受付（Cloudflare Workers）のソースは `worker/src/` に置く。`src/`（PC の形）の外で、ビルドした物（`dist/`）に入らない**——`tsconfig.build.json` は `src` だけを `dist/` にビルドする（`rootDir` が `src` なので、`src/` から `worker/` を読み込むとビルドが落ちる）。
  受付のソースは `package.json` の `files`（`worker/src`・`worker/wrangler.json`）で**ソースのまま配り**、`spin-slackbot cloud deploy`（C5・`src/cloud-deploy.ts`）が利用者の `wrangler` で bundle して載せる（`prepare` とリリースの commit の手順は変えない。#108）。`npm run smoke:pack` が tarball と入れた先にそれがあるかを見る。
- **wrangler の設定の元は `worker/wrangler.json`**（入口 `src/index.ts`・Durable Object `Reception`（binding `RECEPTION`）・Cron）。`cloud deploy` はこれに入口の絶対パスと平文の変数 `SLACKBOT_SETTINGS`（`channels.yml` の `allowed_users` と `channels` の `id`・`repo` の JSON）を足した設定と、秘密 4 つの JSON を OS の一時のフォルダ（0600）に書き、
  `wrangler deploy --config … --secrets-file …` の **1 回**でコード・秘密・設定を一緒に載せ、一時のフォルダを成否に依らず消す。秘密を `wrangler secret put` で別に載せない（途中で失敗すると混ざる。C5「エラー」）。
  `wrangler` は依存に入れず利用者の PATH のものを使い、`--secrets-file` のある 4.74.0 以上を求める。ログインは `wrangler whoami --json`（素の `whoami` はログインしていなくても 0 で終わる）で見る。
- **受付のソースは Worker の環境の型で検査する**——`worker/tsconfig.json`（lib `WebWorker`・node の型なし）の `tsc` を `test/worker/typecheck.test.ts` が回す（`npm test` の中。`package.json` の `scripts` は変えていない）。`node:` の読み込み・素の `process`・`Buffer` を使うと型の検査で落ちる。node の型を持ち込む書き方（三重スラッシュの参照 `/// <reference types="node" />`・`import "node"`）は型の検査を通ってしまうので、同じテストが `tsc --listFilesOnly` でプログラムに `@types/node` が入っていないことを見る（拡張子に依らない）。bundle（wrangler）は C5 が回す。
- **外の世界（Slack の署名の確かめと Web API・GitHub の REST と webhook の署名・Durable Objects の保存・Cron Triggers の知らせ・時計）は `worker/src/deps.ts` の口（`WorkerDeps`）を通す。** 受付の機能のコードは `fetch`・`Date.now()`・`new Date()`・`setTimeout`・`setInterval` を直に呼ばない（`real.ts` のほかで書くと `test/worker/principles.test.ts` が落ちる）。
  本物は `worker/src/real.ts` の `createRealWorkerDeps` が作り、Worker の入口（と Durable Object）だけが呼ぶ。Durable Objects の保存は `ctx.storage` をそのまま渡し、Cron Triggers は `scheduled` が受けた知らせ（`ScheduledTick`）を渡す。
- **受付のテストは `test/worker/` に `*.test.ts` で置き、`npm test` が PC の形のテストと一緒に回す**（ルートの `tsconfig.json` の include に `worker/src` があり、`.build/` にビルドしたものを読む）。偽物は `test/worker/fakes.ts`（`createFakeWorkerDeps`・`FakeStateStorage`・`createFakeSend`・`scheduledTick`）。`npm test` は `SLACKBOT_NO_REAL=1` で走り、そのとき受付の本物の口を作ると投げる。
- **入口は `worker/src/index.ts`**——Worker の `fetch` は届いたリクエストを Durable Object（クラス `Reception`・binding `RECEPTION`・名前 `slackbot` の 1 つ）に `/event` として渡し、`scheduled`（Cron Triggers）は `/patrol` で見回りを呼ぶ（外から見回りを呼べない）。Slack と GitHub の振り分けはパスではなく見出し（`X-GitHub-Event` の有無）で決める（#103）。
  受付の処理（G1）は `worker/src/reception.ts` の `Receptionist`。チャンネルの設定と許可リストは Worker の平文の変数 `SLACKBOT_SETTINGS`（JSON `{"allowed_users":[…],"channels":[{"id":…,"repo":…}]}`。読む口は `worker/src/settings.ts`）。受付のログは秘密の値を伏せてから書く（`worker/src/log.ts`）。
  依頼文・題・本文の作り方（`worker/src/text.ts`）は PC の形の `src/accept.ts` の写し（受付は node の型を持てないので読み込まない）——片方を直したらもう片方も直す。同じ値を返すことは `test/worker/text.test.ts` が見る。
  `worker/src/` から `worker/src/` の外を読み込まない（配る物には `worker/src` だけを含める。C5）。直の呼び出しの走査は、ほかのオブジェクトのメソッドの `stub.fetch(…)` を見ない。
- **作業の終わり（G2）は GitHub の `workflow_run` の `completed` の知らせで受ける**（`Receptionist.workflowRunCompleted`。読み方は `worker/src/workflow.ts`）。どの依頼の作業かは、workflow の雛形の `run-name`（`workflow.ts` の `WORK_RUN_NAME`。課題の番号と作業を頼むコメントの ID）を評価した `workflow_run.display_title` で引く——**雛形（D1）はこの文字列をそのまま写し、`workflow.ts` の `WORK_WORKFLOW_PATH`（`.github/workflows/slackbot.yml`）に置き、`issue_comment` でだけ起動する**（受付はほかの置き場所・ほかのイベントの実行を引かない）。
  作業を頼むコメントの ID は依頼の記録（`workCommentId`）に残す。知らせへの応答は先に返し、課題のコメントを読むのは応答の後（`after`）。見回りは `作業中` の依頼も、作業を頼むコメントの時刻（無ければ `作業中` に進めた時刻）から待つ時間を数えて失敗にする。
  結果のコメントは、印を含み、作業のアカウント（`WORK_ACCOUNT_LOGIN`）が書き、作業を頼むコメントでないもの。取り消し・時間切れ（G5）は `Receptionist.cutWork` が `作業中` の依頼だけを `打ち切った` にし、書き換えた側だけがスレッドと課題に「打ち切った」（`worker/src/text.ts` の `cutReply`・`cutText`。PC の形の `src/journal.ts` の写し）を 1 回ずつ書く（送り直さない）。
- **結果を返す（G3）は `Receptionist.returnResult`**——応答の後に処理を続けられる長さ（`AFTER_BUDGET_MS` の 30 秒。cloud.md の設計メモ）を予算に、課題のコメントを期限つきで読み直し（`READ_*`）、リンクと最大 3 項目の要約（受付の秘密を伏せた後）を `markdown_text` で返し、届かなければ送り直す（`REPLY_*`）。返信の文（`worker/src/result.ts`）は PC の形の `src/result.ts` の写し——片方を直したらもう片方も直す（`test/worker/text.test.ts` が比べる）。待つのは時計の口の `sleep`（取り消せる）で、偽の時計（`FakeClock`）は既定で次の `setImmediate` に時計を進めて返し、`autoSleep = false` なら `advance` まで返さない。
- **続きの依頼（G4）は `Receptionist` の `acceptFollowUp`（判定と記録。順番待ちの中）と `proceedFollowUp`（応答の後）**——課題のあるスレッドへのメンションを、親の記録のリポジトリが今の設定と同じときだけ続きの依頼にし、同じ課題に動いている依頼（`activeRequestFor`）があれば `断った` の記録を残して「断った」を 1 回返す。
  続きの依頼の記録は `threadTs` が `ts` と違い、受け付けた時から親の課題を持つ。課題に書いたか（失敗の文を課題に書くか・見回りが受け付け直しの印を付けるか）は `writtenOnIssue`（続きの依頼は続きの依頼のコメントを付けたか）で決める。返信・`作業中`・作業を頼むコメントの段（`requestWork`）は G1 と分け合う。文（`worker/src/text.ts` の `REPLIES.refused`・`followUpWritten`・`followUpBody`・`workComment` の続きの依頼の形）は PC の形の写し（`text.test.ts` が比べる）。
- **本物の Cloudflare に繋がない。** `wrangler deploy`・`wrangler dev --remote`・本物のトークンでの API の呼び出しを、テストでも手元の確かめでもしない（deploy は利用者が `spin-slackbot cloud deploy` で行う）。
- **秘密（`SLACK_BOT_TOKEN`・`SLACK_SIGNING_SECRET`・`GITHUB_TOKEN`・`GITHUB_WEBHOOK_SECRET`）は Worker の secrets で渡し、受付のコードと `wrangler` の設定ファイルに書かない。** 読む口は `worker/src/env.ts` の `readSecrets`。`wrangler` の設定ファイル（`wrangler.toml`・`wrangler.json`・`wrangler.jsonc`。`worker/wrangler.json` を含む）に秘密の名前の値かトークンの形の値があると `test/worker/secrets.test.ts` が落ちる。wrangler の手元の秘密のファイル（`.dev.vars`）は `.gitignore` に入れてある。

### 配るもの（D1）

- **置き場所**: README（`README.md`）・`.env.example` と `cloud/.env.example`・Slack のアプリの manifest（PC の形 `slack-manifest.yml`・クラウドの形 `cloud/slack-manifest.yml`）・作業のリポジトリに置く workflow の雛形（`cloud/workflow/slackbot.yml`）・危ないことの確かめの記録（`safety/`）。中身は `test/d1.test.ts`（D1-1〜D1-11）が仕様と比べる。
- **workflow の雛形はこのリポジトリの `.github/workflows/` に置かない**（置くとこのリポジトリで動く）。雛形の `run-name`・起動のイベント・ファイルの名前は `worker/src/workflow.ts` の `WORK_RUN_NAME`・`WORK_RUN_EVENT`・`WORK_WORKFLOW_PATH` と同じにする——片方を直したらもう片方も直す（D1-3 のテストが比べる）。
- README の用語の表は用語集（`docs/v1/shared/glossary.csv`）の意味のまま写す（D1-4 のテストが比べる）。README の「設定の欄」の節の `### PC の形`・`### クラウドの形` は C1-7 のテストが最初に当たった見出しで読むので、ほかの節で同じ見出しを使わない。
- **Routines の雛形（`cloud/routine/`）は作業のリポジトリに置くもので、このリポジトリでは動かさない。** 指示文（`reference.md`・`write.md`）と hook（`.claude/hooks/slackbot-routine-guard.mjs`）が読み込む JSON の形は `worker/src/routine.ts` の `RoutineRequest`、登録案の形は `worker/src/approval.ts` と同じにする（`test/routine-guard.test.ts` が `routineText` の出力で hook を実行する）。
- `safety/` の結果の欄は人が本物の Slack で試して書く（テストで代えられない。欄の行と列は消さない）。

### マージの扱い

- デプロイは無い。GitHub Actions は verify を回す CI（`.github/workflows/ci.yml`）だけで、デプロイ・公開・外への送信はしない。
- **main へのマージは配布にあたる**——タグ無しの `npx github:spin-dd/slackbot` は既定ブランチ（main）を取るので、マージした中身がそのまま届く。
  タグで入れる `npm install -g github:spin-dd/slackbot#<タグ>` には、タグを打つまで届かない。
- **main へのマージは cruise の設定に従う**——dev-loop の cruise で回す周の PR は、台帳の線（親 Issue の `cruise:` の行の `マージ`）と台帳の `user_ops` のとおりにマージする。
  線が `関門を通ればマージ` で `user_ops` に `gh pr merge` が無ければ、関門を通った PR を cruise がマージする。`user_ops` にあれば、利用者が打つ。
- 版はタグで固定する（要求「入れ方とコマンド」）。`package.json` の `version` は PR ごとには上げない。

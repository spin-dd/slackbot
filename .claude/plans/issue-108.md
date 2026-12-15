# Issue #108 v1 C5 spin-slackbot cloud deploy

- 出所: cruise #110 の周の子（`/dev-loop:cruise 110 --absent` の起動・2026-12-15T01:34Z）。不在の周。
- 台帳の確かめた線（出所: 利用者の確認・起動時 2026-12-15T01:34:49Z）: 直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ（マージは親）, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 直す線: 既定（出所: cruise の台帳の確かめた線）
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（入力の空間が広い往復・冪等の不変条件は無い。2 回走らせて同じ物を載せる（境界値）は、同じ設定の 2 回の deploy の中身の一致を例のテストで見る）
- 差分テスト: なし（新しいコマンドを足す周で、振る舞いを変えない受入基準は無い）
- 生成物: なし（`dist/` はビルドの出力で main に入れない。`npm run verify` の smoke:git が src のビルドと同じかを見る。ほかに生成物の手順は無い）

## 変更範囲

触る:
- `src/cloud-deploy.ts` — C5 の本体（新規）
- `src/cli.ts` — `cloud deploy` の入口・使い方の文
- `test/cloud-deploy.test.ts` — C5-1〜C5-11 のテスト（新規）
- `worker/wrangler.json` — 受付の wrangler の設定の元（新規。秘密を書かない）
- `package.json` — `files` に `worker/src` と `worker/wrangler.json` を足す（依存は足さない）
- `scripts/pack-smoke.mjs` — tarball に受付のソースと設定の元が入ることを見る
- `.gitignore` — `.dev.vars`（wrangler の手元の秘密のファイル）を足す（前の周の記録だけの課題 CR2-5。C5-3 の「リポジトリに秘密が無い」の経路）
- `CLAUDE.md` — 受付の節（配る物に入れた・deploy の流れ・wrangler の版）
- `.claude/plans/issue-108.md` — この計画

触らない:
- `worker/src/`（#103 G1 が入口 `index.ts` を作る。C5 は既存の env.ts・deps.ts を変えない）
- `test/worker/`（#103 が触る）
- 仕様（`docs/`）。仕様の穴が出たら `docs/v1/shared/qa.csv` に起票する（そのときは範囲を足す）
- `src/check.ts`（起動の検査は `runCheck("cloud", …, { startupOnly: true })` をそのまま使う）

## 周の在り処

- ブランチ: `issue/108-cloud-deploy`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-108`
- 起点: `a288419`（origin/main）
- 周の base: `origin/main` → `a288419da296bbb24d309e33a978fab66e90fe56`

## デプロイ経路

- 無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたる（マージは親）。

## 設計（並行の周 #103 と合わせた名前。親から取り次ぎ）

- 入口 `worker/src/index.ts`（#103 が作る）・Durable Object `Reception`（binding `RECEPTION`）・Cron は 10 分以内（`*/5 * * * *`）。
- チャンネルの設定と許可リストは、Worker の平文の変数 `SLACKBOT_SETTINGS` に JSON `{"allowed_users":[…],"channels":[{"id","repo"}]}` で載せる。
- 振り分けは見出し（#103）なので、Slack と GitHub に登録する URL は deploy した受付の URL（workers.dev）1 つ。
- 秘密 4 つ（`SLACK_BOT_TOKEN`・`SLACK_SIGNING_SECRET`・`GITHUB_TOKEN`・`GITHUB_WEBHOOK_SECRET`）は、一時のフォルダ（OS の一時の場所。権限 0600）の JSON に書いて
  `wrangler deploy --config <一時>/wrangler.json --secrets-file <一時>/secrets.json` の 1 回で、コード・変数（`SLACKBOT_SETTINGS`）と一緒に載せる。一時のフォルダは成否に依らず消す。
  `--secrets-file` は wrangler 4.74.0 から（npm の wrangler の版ごとの cli.js を読んで確かめた。4.73.0 に無く 4.74.0 にある）。`whoami --json`（ログインしていなければ 0 以外）は 4.65.0 から。素の `wrangler whoami` はログインしていなくても 0 で終わる（4.173.1 の cli.js）。
- wrangler は依存に足さず、利用者の PATH の `wrangler` を使う（仕様が「`wrangler` が無い」を誤りに挙げる＝利用者が入れる前提。足すと `npm install -g` が重くなる）。4.74.0 より古ければ知らせて止まる。
- 順: 起動の検査（`runCheck` cloud・startupOnly）→ 設定を読み直す → 受付のソース（入口・設定の元）がある → `wrangler --version` → `wrangler whoami --json` → 一時のフォルダに書く → `wrangler deploy` → URL を出す。

## 受入基準

不変条件 × 経路。テストの名前は `C5-n:` で始める。

| # | 受入基準（不変条件） | 破りうる経路 | 証明手段 |
| --- | --- | --- | --- |
| C5-1 | 設定が正しければ deploy し、登録する URL を表示し 0 で終わる | CLI の入口 `cloud deploy` → 起動の検査 → wrangler の 3 呼び出し | 偽の wrangler（ProcessRunner）と偽の HTTP でテスト |
| C5-2 | `channels.yml` に mode/workdir があれば、そのチャンネルを名指し、wrangler を 1 度も呼ばない | 起動の検査の「実行の方法と作業フォルダ」 | テスト（wrangler の呼び出し 0 件） |
| C5-3 | 秘密の値が受付のコード・wrangler の設定（載せた物と一時の物）・コマンドの引数・リポジトリのどこにも無い。秘密のファイルは 0600 で、deploy の成否に依らず消える | 一時の wrangler.json・secrets.json・引数・出力・`worker/`・リポジトリの wrangler の設定・`.dev.vars` | テスト（載せた物の中身・引数・出力・ファイルの権限・消えたこと）＋ `test/worker/secrets.test.ts`（`worker/wrangler.json` を見る） |
| C5-4 | wrangler にログインしていなければ知らせて 0 以外、deploy しない | `whoami --json` が 0 以外 | テスト |
| C5-5 | 許可リストに人を足して deploy すると、載った `SLACKBOT_SETTINGS` にその人が入り、受付が反応する | deploy が載せる変数 | 偽の Cloudflare（載った版を持つ）でテスト。受付の振り分け（G1 の処理）は #103 の範囲——C5 は #103 と合わせた形で載ることを見る |
| C5-6 | deploy が途中で失敗したら、前の版（前のコード・秘密・許可リスト）のまま | 秘密を別の呼び出し（`wrangler secret put`）で先に載せる形・変数を別に載せる形 | テスト（wrangler の呼び出しが deploy 1 回だけで、失敗させた偽の Cloudflare の版が前のまま）。Cloudflare 側の原子性は未証明 |
| C5-7 | webhook の鍵が空なら名指して止まり、何も載せない | 起動の検査 | テスト |
| C5-8 | Slack に発言せず、GitHub に課題・コメント・webhook を作らず、設定のファイルを変えない | 起動の検査の HTTP・deploy の書き込み | テスト（HTTP の呼び出しの種類・設定のファイルの前後の一致） |
| C5-9 | GitHub に届かなければ GitHub のトークンを誤りとして名指し、何も載せず 0 以外 | 起動の検査の「届かなかった」 | テスト |
| C5-10 | Slack に届かなければ Slack への接続を誤りとして名指し、何も載せず 0 以外 | 同上 | テスト |
| C5-11 | `cloud/` に設定のファイルが無ければ `spin-slackbot init --cloud` を案内し 0 以外、何も載せない | 起動の検査の「設定のファイル」 | テスト |

付随（仕様の「エラー」「境界値」「呼ぶ側の分岐」から。受入基準の表の外だが同じテストで見る）:
- wrangler が無い・古い・deploy に失敗した → 知らせて 0 以外。
- 同じ設定で 2 回走らせると、同じ物を載せる。
- 配る物（npm pack）に `worker/src` と `worker/wrangler.json` が入り、入れた先から受付のソースの場所が分かる（pack-smoke）。

未証明（この環境では証明できない。PR で人間に回す）:
- 本物の wrangler・Cloudflare で deploy が通ること（本物に繋がない決まり）。コードと秘密と変数が Cloudflare の側で 1 つの版として切り替わること（wrangler の cli.js では 1 回のアップロードの bindings に秘密が入る——読んだだけ）。
- 入口 `worker/src/index.ts` は #103 が作るので、この周の時点では本物の bundle は通らない（入口が無ければ C5 は知らせて止まる）。

## 関門の進捗（再開点）

- 割り目（手順 4）: 割らない（cruise の周）
- まだ関門に渡していない

## 既知の限界・決着済みの論点

（まだ無い）

```dev-loop-gates
周の base: a288419da296bbb24d309e33a978fab66e90fe56
```

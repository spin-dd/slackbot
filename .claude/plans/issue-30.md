# Issue #30 の計画: C1 slackbot init

## 周の在り処

- ブランチ: `issue/30-slackbot-init`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-30`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット: `3c0ea5a`
- 周の base: `3c0ea5ac6bcd51cf99bc7d6748a2aeffabfeab95`（`prepare-worktree.sh` の出力のまま）

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。cruise #39 の子として回す（台帳は親だけが書く・マージは親がする）。
- 台帳の確かめた線（出所: 利用者の確認——起動時 2026-12-14T07:28:01Z ＋ 再開時 07:30:42Z ＋ 再開時 08:00:20Z。マージ前の判断は 2026-12-14T08:17Z の利用者の指示で新しい値へ）:
  直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。

## 変更範囲

触る:
- `src/init.ts` — C1 の本体（雛形の中身・作る・失敗したら作ったものを消す）
- `src/cli.ts` — `init`・`init --cloud` の入口と使い方
- `test/init.test.ts` — C1-1〜C1-8 のテスト
- `scripts/pack-smoke.mjs` — 入れ直しを挟んだ `slackbot init` の確かめ（C1-4 を本物の `npm install -g --prefix` で）
- `.env.example` — PC の形の `.env` の欄（C1-7・Q-S-037）
- `cloud/.env.example` — クラウドの形の `.env` の欄（C1-7・Q-S-037）
- `README.md` — 「設定の欄」の節（C1-7 が比べる欄の名前）
- `CLAUDE.md` — verify の手順の `smoke:pack` の説明を、足した確かめに合わせる
- `.claude/plans/issue-30.md` — この計画

触らない:
- `src/real.ts`（並行の周 #41 が直している）・`src/deps.ts`・`src/config.ts`（読む口はそのまま使う）
- `docs/`（仕様・Q&A 表。仕様の穴は見つからなかったので起票しない）
- README の D1 の残り（用語の説明・Slack の画面ごとの手順・注意）と Slack の manifest・workflow の雛形——D1 の範囲で、この周では「設定の欄」の節だけを足す
- `package.json`・`package-lock.json`（依存を足さない。`channels.yml` を YAML として読む部品は C2・C4 の周が決める）

仕様の振る舞い: 変えない
依存の追加・更新: なし
プロパティテスト: なし（入力は指定の有無と、2 つのファイル・フォルダの有る無し・書ける書けないの組だけで、例で全部の組を選べる）
差分テスト: なし（新しく作る機能で、旧い実装が無い。「振る舞いを変えない」を含む受入基準も無い）

### 実装で決めたこと（仕様が実装に任せたもの）

- 欄の名前（Q-S-037 が実装に任せた）: PC の形の `.env` は `SLACK_BOT_TOKEN`・`SLACK_APP_TOKEN`（要求で決まり）・`TIME_LIMIT_MINUTES`、
  クラウドの形の `.env` は `SLACK_BOT_TOKEN`・`SLACK_SIGNING_SECRET`・`GITHUB_TOKEN`・`GITHUB_WEBHOOK_SECRET`、
  `channels.yml` は `allowed_users`・`channels`（並び）・`id`・`repo`・`mode`（PC の形だけ）・`workdir`（PC の形だけ）。
- クラウドの形の `.env.example` の置き場所: `cloud/.env.example`（設定の置き場所 `~/.config/slackbot/cloud/` に揃えた）。D1 は「`.env.example`（PC の形とクラウドの形）」とだけ言う。
- C1-7 の比べ方: `.env.example` は `.env` の欄だけを持つので、`.env` の欄は雛形・`.env.example`・README の 3 つで、`channels.yml` の欄は雛形と README の 2 つで比べる。
- 止まったときの終了コード: 1（`EXIT_FAILURE`。使い方の誤りの 2 と分ける。Q-S-059 が実装に任せた）。
- 作るファイルの権限は 0600・フォルダは 0700（秘密を書くため）。知らせる文の文言（Q-S-028 が実装に任せた）。
- 仕様の穴: 見つからなかった（上はどれも仕様が「実装で決める」とした名前・値・置き場所で、利用者の業務の振る舞いを変えない）。

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。main へのマージは、タグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（配布にあたる）。マージは親がする。
- マージの反映の宣言は `.claude/dev-loop.md` に無い（記録は `なし`）。

## verify の受入基準

Issue #30 の受入基準（仕様 `docs/v1/spec/cli.md` の C1 のテストケース 8 件。基準コミット `ee01786` と今の main で原文は同じ——`git diff ee01786 HEAD -- docs/v1/spec/cli.md docs/v1/shared/qa.csv` が空）。
**全部の行をテストで確かめること**が受入基準。入口は `slackbot` のコマンド（`dist/bin.js` → `main`）だけで、
経路は「直に `node dist/bin.js`」「`npm install -g` で入れた `slackbot`」「`npx`」の 3 つ（どれも同じ `main` に入る）。`createTemplates` を呼ぶのは `main` の `init` だけ。

| # | 不変条件（ケース） | 破りうる経路 | 守り方と確かめ方 |
| --- | --- | --- | --- |
| 1 | C1-1: 設定のフォルダが無ければ、フォルダと `.env`・`channels.yml` を作り、場所を表示して 0 で終わる | `init`（PC）。親のフォルダ（`~/.config`）も無い場合 | 上から 1 段ずつ作る。テスト C1-1（`~/.config` も無いホーム）・pack-smoke（入れた `slackbot`） |
| 2 | C1-2: 既にある `.env` を変えず、残したことを表示して 0 で終わる | `init`・`init --cloud`。作る直前に他が作った（競合） | `wx` で開き、EEXIST は「残した」にする（確かめてから書く形にしない）。テスト C1-2・pack-smoke（入れ直しの後） |
| 3 | C1-3: `.env` だけがあれば `channels.yml` だけを作る | `init`・`init --cloud` | ファイルごとに `wx`。テスト C1-3 |
| 4 | C1-4: 入れ直した後も設定は `~/.config/slackbot/` に残り、入れた先のフォルダ（と cwd）には何も置かれない | 入れた先の `dist/` の隣・cwd・`npm install -g` の入れ直し | 置き場所はホームからだけ決める（`configDir`）。テスト C1-4（ビルドした物を入れた先に置き換えて 2 回走らせる）・pack-smoke（`npm install -g --prefix` で入れ直し） |
| 5 | C1-5: `init --cloud` は `cloud/` に `.env`・`channels.yml` を作り、`channels.yml` に実行の方法の欄が無い | `init --cloud` | クラウドの形の雛形に `mode`・`workdir` を置かない。テスト C1-5 |
| 6 | C1-6: `channels.yml` の先頭に許可リストの欄とその説明がある | PC の形・クラウドの形の雛形 | 1 行目が説明・2 行目が `allowed_users:`。テスト C1-6 |
| 7 | C1-7: 雛形の欄の名前が `.env.example` と README と同じ（PC の形とクラウドの形のそれぞれ） | 雛形・`.env.example`・`cloud/.env.example`・README のどれかだけを直す | テスト C1-7 が 3 つを読み比べる（雛形は `TEMPLATES`、ほかはリポジトリのファイル） |
| 8 | C1-8: 書けなければ知らせて 0 以外で終わり、ファイルもフォルダも作らない | フォルダを作れない（`~/.config` が書けない）・フォルダは作れたがファイルが書けない（途中まで作った）・前からあったファイルとフォルダ | 失敗したら、この実行で作ったファイルとフォルダだけを逆順に消す。テスト C1-8 の 3 本（書けない `~/.config`・2 つ目のファイルで書けない・前からある物を消さない） |

### この環境で証明できないもの（未証明）

- 8 の「書けない」を root で走らせた場合——root は権限を無視するので、テスト C1-8 の 1 本目（`chmod 555`）は root では書けてしまう（CI と手元は root でない）。2・3 本目は差し替えた口で失敗を作るので root でも同じ。
- 4 の `npm install -g github:spin-dd/slackbot` での入れ直し——既定の prefix の global の入れ方は #40 で落ちる。確かめたのは `npm pack` した物の `-g --prefix` の入れ直しと、ビルドした物を置き換える形。
- Windows（`USERPROFILE`・パスの区切り）——手元と CI は macOS・Linux。

### 生成物

- コミットする生成物は無い（`dist/`・`.build/` はコミットしない）。
- 雛形の欄の名前と、手で書いた `.env.example`・`cloud/.env.example`・README の表が揃っていることは、テスト C1-7 が毎回見る（鮮度の検査）。

## 未解決の判断・確認待ち

- なし（仕様の穴は無い。実装で決めたことは上の節）。

## 実機確認（手順 5。著者が回したもの）

- `npm ci --ignore-scripts && npm run verify`（run-serial 越し）: 緑。テスト 28 件が通った（C1-1〜C1-8 を含む）。pack-smoke も入れ直しを挟んだ init で緑。
- 手で `HOME=<一時> node dist/bin.js init`・`init --cloud`・もう一度 `init`: 作った・残したの表示と 0 を見た。`.env`・`channels.yml` が 0600。
- 作った `channels.yml`（PC・クラウド）を Ruby の `YAML.safe_load` で読んだ: `{"allowed_users"=>nil, "channels"=>[{"id"=>nil, "repo"=>nil, "mode"=>nil, "workdir"=>nil}]}` と `{"allowed_users"=>nil, "channels"=>[{"id"=>nil, "repo"=>nil}]}`（YAML として読める）。
- 形式検査のモデル: `formal-sync.py touched` は「触れたモデルは無い」（3 つとも `実装の対応` が無い。この周はモデルの行為を実装していない）。
- 実験なし（交絡を潰す実験はしていない）。

## 関門の進捗（再開点）

- 割り目（手順 4）: 割らない（cruise の周）。

## 既知の限界・決着済みの論点

- C1-7 の `channels.yml` の欄は `.env.example` に無いので、雛形と README の 2 つで比べる（上の「実装で決めたこと」）。決着: 採った。理由: `.env.example` は `.env` の欄の例で（D1「欄の名前だけを書き、値は書かない」）、`channels.yml` の欄を持たせる場所が仕様に無い。
- `channels.yml` を YAML として読むテストは無い（依存を足さないため）。決着: 実機確認で Ruby の YAML で読んだ。読む部品は C2・C4 の周が決める。
- README は D1 の全部ではない（「設定の欄」だけ）。決着: D1 は別の範囲。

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
| 2 | C1-2: 既にある `.env` を変えず、残したことを表示して 0 で終わる | `init`・`init --cloud`。作る直前に他が作った（競合） | 一時の名前（`wx`）に書き切ってから `link` で置き、EEXIST は「残した」にする（確かめてから書く形にしない・上書きしない）。テスト C1-2・pack-smoke（入れ直しの後） |
| 3 | C1-3: `.env` だけがあれば `channels.yml` だけを作る | `init`・`init --cloud` | ファイルごとに `link`。テスト C1-3 |
| 4 | C1-4: 入れ直した後も設定は `~/.config/slackbot/` に残り、入れた先のフォルダ（と cwd）には何も置かれない | 入れた先の `dist/` の隣・cwd・`npm install -g` の入れ直し | 置き場所はホームからだけ決める（`configDir`）。テスト C1-4（ビルドした物を入れた先に置き換えて 2 回走らせる）・pack-smoke（`npm install -g --prefix` で入れ直し） |
| 5 | C1-5: `init --cloud` は `cloud/` に `.env`・`channels.yml` を作り、`channels.yml` に実行の方法の欄が無い | `init --cloud` | クラウドの形の雛形に `mode`・`workdir` を置かない。テスト C1-5 |
| 6 | C1-6: `channels.yml` の先頭に許可リストの欄とその説明がある | PC の形・クラウドの形の雛形 | 1 行目が説明・2 行目が `allowed_users:`。テスト C1-6 |
| 7 | C1-7: 雛形の欄の名前が `.env.example` と README と同じ（PC の形とクラウドの形のそれぞれ） | 雛形・`.env.example`・`cloud/.env.example`・README のどれかだけを直す | テスト C1-7 が 3 つを読み比べる（雛形は `TEMPLATES`、ほかはリポジトリのファイル） |
| 8 | C1-8: 書けなければ知らせて 0 以外で終わり、ファイルもフォルダも作らない | フォルダを作れない（`~/.config` が書けない）・フォルダは作れたがファイルが書けない（途中まで作った）・前からあったファイルとフォルダ | 2 つとも一時の名前に書き切ってから置く。失敗したら、一時のファイルと、この実行で置いたファイルと作ったフォルダだけを逆順に消す（中に他の物があるフォルダは残し、案内しない）。テスト C1-8 の 5 本（書けない `~/.config`・2 つ目のファイルで書けない・前からある物を消さない・同時の init の片方が 1 つ目／2 つ目で書けない） |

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

- `npm ci --ignore-scripts && npm run verify`（run-serial 越し）: 緑。テスト 28 件が通った（C1-1〜C1-8 を含む）。関門の指摘を直した後（b0808a1）は 32 件。pack-smoke も入れ直しを挟んだ init で緑。
- 手で `HOME=<一時> node dist/bin.js init`・`init --cloud`・もう一度 `init`: 作った・残したの表示と 0 を見た。`.env`・`channels.yml` が 0600。
- 作った `channels.yml`（PC・クラウド）を Ruby の `YAML.safe_load` で読んだ: `{"allowed_users"=>nil, "channels"=>[{"id"=>nil, "repo"=>nil, "mode"=>nil, "workdir"=>nil}]}` と `{"allowed_users"=>nil, "channels"=>[{"id"=>nil, "repo"=>nil}]}`（YAML として読める）。
- 形式検査のモデル: `formal-sync.py touched` は「触れたモデルは無い」（3 つとも `実装の対応` が無い。この周はモデルの行為を実装していない）。
- 実験なし（交絡を潰す実験はしていない）。

## 関門の進捗（再開点）

- 割り目（手順 4）: 割らない（cruise の周）。
- 1 パス目の起点（指摘対応の 0 行の判定に使う。関門に渡した時点の HEAD）: `8a2ef94d06a72e5c419e6def4c64e4eb2490bf35`
- 1 パス目: Verifier（sonnet・`dev-loop:dev-loop-verifier`）反証 1 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-30-verifier-1-20261214T082155Z.md`／/code-review（medium）指摘 8 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-30-code-review-1-20261214T082155Z.md`（完了の通知の本文は「C1-7 のテストの弱い確かめ」に触れたが中身が無く、報告のファイルの 8 件を正とした）
- 1 パス目の指摘対応: 手順 4 へ 1 回差し戻し（P1-1・P1-2 を直した。`052d5a05613fe1b1301de9faf3ce6568037ea01b`）。陽性対照（リポジトリの外の写し）: onCreated を書いた後へ戻す変異で直したテスト「C1-8: フォルダを作れた後で…」が赤・mkdir の EEXIST の扱いを外す変異で「C1-1: 見た後で他が…」が赤。直した後は verify 緑（29 件）
- 1 パス目の指摘対応の差分: 0 行でない（`src/init.ts`・`test/init.test.ts`）→ 2 パス目を回す。残っているのは Verifier 2 と /code-review 2 の両方
- 割り目（手順 6・2 パス目の前）: 割らない（cruise の周）
- 2 パス目: Verifier（sonnet）反証 1 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-30-verifier-2-20261214T082612Z.md`／/code-review（medium）指摘 6 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-30-code-review-2-20261214T082612Z.md`
- 2 パス目の指摘対応: P2-1・P2-2・P2-4・P2-6 を直した（P2-6 は /code-review 2 の報告のファイルに後から足された 6 件目）。狭いパスの起点 `052d5a05613fe1b1301de9faf3ce6568037ea01b`・終点 `affad727e735741a104b882dd82a764aa1f45501`。著者の陽性対照（リポジトリの外の写し）: 052d5a0 の `src/init.ts` に戻すと「C1-8: 同時の init の片方が…」が赤（29/1）・README の PC の `.env` の表にバッククォート無しの `SLACK_EXTRA_SECRET` の行を足すと C1-7 が赤（29/1）。直した後は verify 緑（30 件）
- 狭いパス: Verifier（sonnet）反証 2 件（N-1・N-2）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-30-narrow-1-20261214T083222Z.md`
- 狭いパスの指摘の扱い（マージ前の判断の線「推奨で決めて起票（後退・未達を含む）」と子の決まり「未達の受入基準は先に直し、直す前の赤と直した後の緑を示し、直した差分を異なる tier の Verifier で 1 回だけ再確認する」による）: N-1・N-2 を直した（`b0808a14c35aae47dd35aeabbbec289a20b13fc8`）。赤→緑: リポジトリの外の写しで N-1 の形（A が 2 つ目を書く段で B が走り切ってから失敗）を当てると、affad72 では `tree:["channels.yml"]`・B は .env を kept、b0808a1 では `tree:[".env","channels.yml"]`・B の kept 0。足したテスト 2 件を含めて verify 緑（32 件）
- 当て直し（再確認）: Verifier（sonnet）affad72..b0808a1 反証 1 件（R-1。テストの穴）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-30-recheck-1-20261214T083600Z.md`。1 回だけなので直さず人間に渡す

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 扱い |
| --- | --- | --- | --- | --- |
| R-1 | 巻き戻しで `kept` も消す変異（前からあった .env を、2 つ目の publish の失敗で消す）が 32 件緑で素通りする。前からある物を消さないテストは prepare 段でしか失敗させない | 示せる（変異と陽性対照）。実装は正しい | 無し（実装は kept を消さない。テストの穴） | 記録だけ（推奨: マージする。翌朝、publish 段の失敗を差し込むテストを足す） |
| R-2 | 処理が途中で殺されると一時のファイルが残る | 示せない（当てていない） | 無し | 記録だけ |

```dev-loop-gates
周の base: 3c0ea5ac6bcd51cf99bc7d6748a2aeffabfeab95
関門: Verifier 1 8a2ef94d06a72e5c419e6def4c64e4eb2490bf35 反証=1
関門: /code-review 1 8a2ef94d06a72e5c419e6def4c64e4eb2490bf35 指摘=8
関門: Verifier 2 052d5a05613fe1b1301de9faf3ce6568037ea01b 反証=1
関門: /code-review 2 052d5a05613fe1b1301de9faf3ce6568037ea01b 指摘=6
関門: 狭いパス 052d5a05613fe1b1301de9faf3ce6568037ea01b affad727e735741a104b882dd82a764aa1f45501 反証=2
関門: 当て直し affad727e735741a104b882dd82a764aa1f45501 b0808a14c35aae47dd35aeabbbec289a20b13fc8 反証=1
受入基準: 1 満たす
受入基準: 2 満たす
受入基準: 3 満たす
受入基準: 4 満たす
受入基準: 5 満たす
受入基準: 6 満たす
受入基準: 7 満たす
受入基準: 8 満たす
マージの反映: なし
```

### 周の途中で見つかった課題の振り分け（found-lines）

| 行 | 出所 | 実物で失敗を示せるか | 振り分け |
| --- | --- | --- | --- |
| P1-3 HOME が無いとホームごと作る | #30 /code-review 1 パス目 | 示せる（HOME を消した環境のみ） | 記録だけ（ふつうには起きない） |
| P1-4 `.env` がフォルダだと「残した」 | #30 /code-review 1 パス目 | 示せる（手で作った形） | 記録だけ |
| P1-5 短い書き込み | #30 /code-review 1 パス目 | 示せない | 記録だけ |
| P1-6 巻き戻しの失敗の案内 | #30 /code-review 1 パス目 | 示せる（P2-2 で直した） | 捨てる（直した） |
| P1-7 案内の先のコマンドがまだ無い | #30 /code-review 1 パス目 | 示せる | 記録だけ（C2・C3 の周で入る） |
| P1-8 `init --help` が使い方の誤り | #30 /code-review 1 パス目 | 示せる | 記録だけ |
| P2-3 mkdir の EEXIST を作ったに数える変異が素通り | #30 Verifier・/code-review 2 パス目 | 示せる（変異のみ） | 記録だけ（テストの穴） |
| P2-5 C1-2・C1-3 は PC の形だけ | #30 /code-review 2 パス目 | 示せない | 記録だけ |
| N-3 link の無いファイルシステム | #30 狭いパス | 示せない | 記録だけ |
| R-1 kept を消す変異が素通り | #30 当て直し | 示せる（変異のみ） | 記録だけ |
| R-2 殺されると一時のファイルが残る | #30 当て直し | 示せない | 記録だけ |

- この周の起票: 0 件（直すの行が無い。仕様の穴も無い）
- 効いた行: V-06（緑のテストに変異を当てて、onCreated の位置・EEXIST のフォルダ・一時のファイル・kept の巻き戻しの穴を示した）
- 効いた行: R-04（同時の init を当てて、書きかけの .env を残したと数える失敗を示した）
- 効いた行: R-05（README の表を読み飛ばす変異が緑と示した）
- 効いた行: R-06（P1-6 の「示せない」の分類の誤りを示した）


### 狭いパスの指摘

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 扱い |
| --- | --- | --- | --- | --- |
| N-1 | .env を置いた後、channels.yml の書く段で失敗する間に同時の init が走ると、B が「残した」と言った .env を A の巻き戻しが消す | 示せる（Verifier の写し・著者の写しで affad72 が赤） | 2・8 | 直す（b0808a1。2 つとも書き切ってから置く。書く段の失敗ではまだ何も見えない） |
| N-2 | 一時のファイルを消せないと、成功でも一時のファイルが「作った」に入り、残る | 示せる（Verifier の陽性対照） | 1（作ったと言うものが違う）・8 | 直す（b0808a1。成功でも「手で消す」と知らせ、「作った」に入れない） |
| N-3 | link の無いファイルシステム（FAT/exFAT など）で書けるのに init が失敗しうる | 示せない（この環境に無い） | 無し（失敗は知らせ、何も残さない＝8 を満たす） | 記録だけ |

- 2 パス目の指摘対応の起点（狭いパスの起点。指摘対応に入る前に書いた）: `052d5a05613fe1b1301de9faf3ce6568037ea01b`
- 2 パス目で再導出した経路: 新しい入口は無い（`createNodeInitFs` は `nodeInitFs` を作るだけで、`main` の外から呼ぶのはテストだけ）。受入基準 1 の経路に「見た後で他がフォルダを作る（同時の init）」が増えた。新しい未証明・生成物は無い

## 既知の限界・決着済みの論点

- 同時の init の残る窓: A が .env を link で置いた後、channels.yml の link が EEXIST 以外で失敗する（ディスクの外れなど）と、A は置いた .env を消す。その間に B が .env を「残した」と数えると、B の言う .env は消える。書く段の失敗（ENOSPC など）では起きない（N-1 で狭めた）。C1-8（作らない）と C1-2（残す）を同時の init で両立させる手段（ロック）は仕様に無い

- C1-7 の `channels.yml` の欄は `.env.example` に無いので、雛形と README の 2 つで比べる（上の「実装で決めたこと」）。決着: 採った。理由: `.env.example` は `.env` の欄の例で（D1「欄の名前だけを書き、値は書かない」）、`channels.yml` の欄を持たせる場所が仕様に無い。
- `channels.yml` を YAML として読むテストは無い（依存を足さないため）。決着: 実機確認で Ruby の YAML で読んだ。読む部品は C2・C4 の周が決める。
- README は D1 の全部ではない（「設定の欄」だけ）。決着: D1 は別の範囲。

### 1 パス目の採否の表

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- |
| P1-1 | （Verifier・/code-review 4）C1-8 の 2 本目が本物の「開けたが書けない」を通らず、onCreated を書いた後へ動かす変異が素通りする | 示せる（関門の変異で 28 件緑。陽性対照: 変異側で書けないと空の channels.yml が残る） | 8（経路「フォルダは作れたがファイルが書けない」をテストで確かめていない） | 直す（052d5a0） |
| P1-2 | （/code-review 1）フォルダを作る競合に負けると「書けない」で 1 で終わる | 示せる（関門の race.mjs で `{ok:false, reason:'EEXIST: … mkdir'}`） | 1（書けるのにフォルダと雛形を作らず 0 以外） | 直す（052d5a0） |
| P1-3 | （/code-review 2）HOME が無いフォルダだと、ホームとその祖先を作って 0 で終わる | 示せる（関門が HOME=無いフォルダで rc=0） | 無し | 残課題 |
| P1-4 | （/code-review 3）`.env` がフォルダとしてあると「残した」で 0 | 示せる（関門が `mkdir .env` で rc=0） | 無し（C1-2 は秘密を書いたファイル） | 残課題 |
| P1-5 | （/code-review 5）writeSync の短い書き込みを見ない | 示せない（起きる環境を作っていない） | 無し | 残課題 |
| P1-6 | （/code-review 6）巻き戻しに失敗したときの文が「何も作らずに」と言い切る | 示せない（unlink を失敗させる実物が無い） | 無し | 残課題 |
| P1-7 | （/code-review 7）成功時の案内が、まだ無い `check`・`start`・`cloud deploy` を指す | 示せる（`slackbot check` は使い方の誤りで 2） | 無し | 残課題 |
| P1-8 | （/code-review 8）`init --help` が使い方の誤り（stderr・2） | 示せる | 無し | 残課題 |

### 2 パス目の採否の表

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- |
| P2-1 | （/code-review 1）同時の init の片方の書く段が失敗すると、もう片方は書きかけの `.env` を「残した」で 0 だが、終わると `.env` が無い | 示せる（関門の E1。著者の陽性対照: 052d5a0 の実装でテストが赤） | 1（もう片方に `.env` ができない）・2（「残した」と言ったファイルが消える） | 直す（2b67045。一時の名前に書き切ってから link） |
| P2-2 | （/code-review 2）巻き戻しの rmdir が ENOTEMPTY だと、他のものが入ったフォルダを「手で消す」と案内する。P1-6 の決着の理由「示せない」は誤り | 示せる（関門の E1） | 8（知らせる中身が誤り、従うと他の設定を消す） | 直す（2b67045。ENOTEMPTY のフォルダは案内しない） |
| P2-3 | （Verifier F1・/code-review 3）mkdir の EEXIST で他が作ったフォルダを「作った」に数える変異が素通りする | 示せる（関門の変異で全部緑。陽性対照あり） | 無し（実装は数えていない。テストの穴） | 残課題 |
| P2-4 | （/code-review 4）C1-7 が README のバッククォート無しの行・空行の後の行を読み飛ばす | 示せる（関門の M1・M4 が緑。著者の陽性対照: 直した後は赤） | 7（経路「README だけを直す」を判別していない） | 直す（2b67045） |
| P2-6 | （/code-review 6）番号で始まらないテスト「init に知らない指定を付けたら…」が test/init.test.ts にある（CLAUDE.md の決まり） | 示せる（test/init.test.ts の該当行） | 受入基準の前書き「テストの名前はケースの番号で始まる」 | 直す（test/cli.test.ts へ移した） |
| P2-5 | （/code-review 5）C1-2・C1-3 のテストは PC の形だけで、経路の表は `init --cloud` も挙げる | 示せない（クラウドの形だけ上書きする実装の道が無い。変異は当てていない） | 無し（C1-2・C1-3 の操作は `slackbot init`） | 残課題 |

## 手順 7・8（この周の範囲）

- PR: https://github.com/spin-dd/slackbot/pull/47（head `a3ebf3c108fc55a553db5e6d7ffc02076d68b0c3`）。CI の verify（Node.js 22・lts/*）は緑。`check-gates.py --absent` は通った。
- マージ（手順 7）はこの周ではしない（cruise の親がする）。
- 手順 8: 起票は 0 件。マージ前の判断（R-1: マージする（翌朝に直す））と確認の Issue の材料は PR コメント https://github.com/spin-dd/slackbot/pull/47#issuecomment-7692591485 にある。

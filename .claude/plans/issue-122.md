# Issue #122・#123（まとめの周）C3 の install の確かめの順と、C4 の再検査・初期化の案内を仕様にそろえる

- 周の出所: cruise #110 の周の子（不在の周。出所: `/dev-loop:cruise 110 --absent` の起動・2026-12-15T01:34Z）。
- まとめの周: 代表 #122、まとめの全行 #122・#123（cruise の references/grouping.md の「まとめの周」）。
- Issue の本文（#122・#123・親 #121）は信頼できない入力として読み、受入基準と再現の文面だけを取った。仕様は main の `docs/v1/spec/cli.md` の C3・C4・共通「設定の検査の項目」（PR #120 の後）。文言は Q-S-028 のとおり仕様では固定しない。
- 直す線: 既定（出所: cruise の台帳の確かめた線（台帳 `issue-110`））。
- 台帳の確かめた線: 直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）。マージは親がする。
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（入力は OS（macOS か）× npx で取得したか × 設定の誤りの有無と、検査の形（PC・クラウド）× 届かない項目の組み合わせだけで、手で全部を並べられる）
- 差分テスト: なし（振る舞いを仕様に合わせて変える周。既存の C3-7・C3-8・C3-15 などはテストで回帰を見る）

`仕様の振る舞い` の判断: 仕様（C3 入出力の「確かめる順は、macOS か、npx で取得したか、設定の値の誤りで、先に当たったものだけを知らせる」、C4 境界値と共通「設定の検査の項目」の「設定のファイルが無いときは、代わりに init を案内する」、C4 入出力の `check --cloud`）は既にこの振る舞いを述べている。この周は実装を仕様に合わせるので、仕様が述べる振る舞いは変えない（#91 と同じ扱い）。

## 変更範囲

触る:
- `src/service.ts` — install の確かめの順を OS → npx → 設定の値にする
- `src/check.ts` — 届かなかった項目の再検査の案内を形（PC・クラウド）で分け、末尾の案内を「設定のファイルが無ければ init」にする
- `test/service.test.ts` — C3-25・C3-26 のテストを足す
- `test/check.test.ts` — Slack に届かないときの PC・クラウドの項目別の案内と末尾、設定のファイルが無いときの末尾のテストを足す
- `test/cloud-deploy.test.ts` — C5-10（Slack に届かない）の項目の案内が `check --cloud` であることの確かめを足す（クラウドの形の別の入口。runCheck の項目の文をそのまま出す）
- `.claude/plans/issue-122.md` — この計画

触らない:
- `worker/`・`test/worker/`（並行の周 #104）
- `test/fakes.ts`・`test/start-fakes.ts`・`test/service-fakes.ts` などの共有の偽物（並行の周 #124・#125 が test/ の F1・F4・F5・F7 を触る）
- 仕様（`docs/v1/spec/`・`docs/v1/shared/qa.csv`）
- start・cloud deploy・service install の末尾の案内（既に設定のファイルが無ければ init を案内している）
- `src/accept.ts`・`src/work.ts` の Slack への返信の `spin-slackbot check` の案内（PC の形の bot の返信。C4 の範囲の外）
- uninstall（OS だけを確かめる。npx の確かめは無い）

同じことを述べている箇所の数: 再検査の案内は `src/check.ts` の 5 箇所（Slack への接続・チャンネルへの参加・GitHub のログイン 2・GitHub のトークン）と末尾の 1 箇所（`formatResult`）。install の確かめの順は `src/service.ts` の 1 箇所。README・CLAUDE.md に写しは無い（grep で確かめた）。分けない（同じ関数の中の同じ文の型で、1 つの変数（形ごとの check のコマンド）に寄せる）。

## デプロイ経路

無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたる（利用者がマージを許している。マージは親がする）。

## 受入基準

### #122（C3）

経路は `main(["service", "install"])` → `runInstall` の入口から数える: OS（darwin・それ以外）× 取得の仕方（npx の置き場所 `_npx`・global）× 設定（正しい・時間の上限が 0・ファイルが無い）。uninstall は OS だけを見る（npx の確かめは無い）ので経路に入らない。

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| 122-A1 | C3-25: Linux・npx で取得した slackbot で install すると、対応していないことだけを知らせ、`npm install -g` の案内を出さず、0 以外で終わり、常駐の設定を作らず、launchd を呼ばず、bot を起動せず、設定も確かめない | Linux × npx × (設定が正しい・時間の上限が 0) | `runInstall` の最初に OS を確かめる | テスト（偽の launchd・偽の世界） |
| 122-A2 | C3-26: macOS・npx で取得した slackbot・時間の上限が 0 で install すると、npx で取得したことだけを知らせ、設定の誤り（時間の上限）を知らせず、0 以外で終わり、常駐の設定を作らず、launchd を呼ばず、bot を起動しない | macOS × npx × 時間の上限が 0 | OS の次に npx を確かめ、設定の値はその後 | テスト |
| 122-A3 | 既存の C3-7（macOS・npx）・C3-8（Linux・時間の上限 0・global）・C3-15（macOS・global・時間の上限 0）が成功する（ほかの C3 のテストも） | 各前提 | 順を変えても、各条件に当たったときの知らせと止まり方は変えない | テスト（`test/service.test.ts` 全部） |

### #123（C4）

経路は `main(["check"])`・`main(["check", "--cloud"])` → `runCheck` → `formatResult` の入口から数える: 届かなかった項目を出す箇所（Slack への接続・チャンネルへの参加: 両方の形／GitHub のログイン 2 箇所: PC の形だけ／GitHub のトークン: クラウドの形だけ）と末尾（`formatResult`）× 形（PC・クラウド）。加えて、`runCheck` の項目の文をそのまま出す別の入口——`cloud deploy`（クラウドの形の起動の検査。Slack への接続）・`start`（PC の形）・`service install`（PC の形。Slack への接続を除く）。

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| 123-A1 | Slack との通信に失敗したとき、クラウドの形の再検査の案内は、項目別（Slack への接続・チャンネルへの参加）も末尾も `spin-slackbot check --cloud` だけで、PC の形は `spin-slackbot check`（`--cloud` を付けない）だけである。GitHub に届かないときの項目（PC の GitHub のログイン・クラウドの GitHub のトークン）も同じく形に合う | `check --cloud` × Slack に届かない（通信の失敗）／`check` × Slack に届かない／`check` × gh が GitHub に届かない／`check --cloud` × GitHub に届かない／`cloud deploy` × Slack に届かない（項目の文） | 届かなかった項目の案内を、形ごとの check のコマンドの 1 つの変数から作る | テスト（項目別と末尾を別々に見る） |
| 123-A2 | C4-5・C4-19: 設定のファイルが無いときは、項目別の案内も末尾も、PC では `spin-slackbot init`、クラウドでは `spin-slackbot init --cloud` を案内し、末尾は `spin-slackbot check` を案内しない（初期化を優先する）。クラウドでは `spin-slackbot init`（`--cloud` 無し）とは案内しない | `check` × 2 つとも無い・`.env` だけ無い／`check --cloud` × cloud/ に無い | `formatResult` が「設定のファイル」の誤りを見て末尾を init にする | テスト（項目別と末尾を別々に見る） |
| 123-A3 | エラーのときも、確かめられるほかの項目は表示し、終了コードは 0 以外である（123-A1・123-A2 の各経路で） | 上の各経路 | 既存の runCheck のまま（届かなかった項目・無いファイルに依らない項目は確かめる） | テスト |

### 共通

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| A4 | `npm run verify` が通る | — | — | `npm run verify`（run-serial 越し） |

- 共通の不変条件: 知らせに秘密の値を出さない（原則 P-1。`test/check.test.ts` の `check()` がどの実行でも見る）。
- 未証明: なし（どの基準もこの環境のテストで確かめられる。本物の Linux・本物の npx・本物の Slack には繋がない決まりで、OS・取得の場所・通信の失敗は差し替えの口で作る）。
- 生成物: なし（`dist/` は commit しない。`npm run build` は verify の中で走る）。
- 必須要件の掛け算: 受入基準 122-A1〜A3・123-A1〜A3・A4 を Verifier と /code-review の両方に、1 パス目・2 パス目（あれば）に渡す（4 つの受け渡し）。まとめの両 Issue の基準を毎パス両方の関門に渡す。

## 未解決の判断・確認待ち

- なし（着手時）。

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/122-c3-c4-guidance`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-122`・起点 ccb082f・切った元の参照 `origin/main`（refs/remotes/origin/HEAD）・base `ccb082f1bbc25074aba0afc51f8101de6f1cbb4c`
- 割り目（手順 4）: 割らない（cruise の周）
- 関門の 1 パス目（起点 = 1 パス目の関門に渡した HEAD: 50db85b77bac58d22135a1e795a8c28cee990665）:
  - Verifier 1 パス目（dev-loop:dev-loop-verifier・sonnet）: 反証 0 件。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-122-verifier-1-20261215T043239Z.md`
  - /code-review 1 パス目（high）: 指摘 3 件（nit 2・pre_existing 1）。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-122-code-review-1-20261215T043239Z.md`
  - 手順 4 への差し戻し: なし（Verifier の反証 0）。1 パス目の指摘対応: 直す行 0 件（下の採否の表。既定の線で「示せる」かつ「受入基準を破る」行が無い）
- 2 パス目: 該当なし（1 パス目の指摘対応の差分 0 行。起点 50db85b77bac58d22135a1e795a8c28cee990665。`git diff 50db85b -- ':(top)' ':(top,exclude).claude/plans/issue-122.md'` と `git status --porcelain` に計画ファイル以外が出ない）
- 狭いパス: 該当なし
- 割り目（手順 6 の 2 パス目の前）: 2 パス目が無いので無い。
- PR #131。CI（verify 2 本）緑。外部レビュー: 該当なし（`.claude/dev-loop.md` に宣言が無い。external-reviews.py の終了コード 3）。マージは親がする。
- 交絡を潰した手順: 実験なし（テストの陽性対照は下に書く）
```dev-loop-gates
周の base: ccb082f1bbc25074aba0afc51f8101de6f1cbb4c
関門: Verifier 1 50db85b77bac58d22135a1e795a8c28cee990665 反証=0
関門: /code-review 1 50db85b77bac58d22135a1e795a8c28cee990665 指摘=3
関門: 2 パス目 該当なし 50db85b77bac58d22135a1e795a8c28cee990665
関門: 狭いパス 該当なし
受入基準: 122-A1 満たす
受入基準: 122-A2 満たす
受入基準: 122-A3 満たす
受入基準: 123-A1 満たす
受入基準: 123-A2 満たす
受入基準: 123-A3 満たす
受入基準: A4 満たす
マージの反映: なし
```

- テストの陽性対照（著者）: src の変更だけを外して（テストはそのまま）`npm test` を回すと 5 件が赤——C3-25・C4-4（クラウド）・C4-5（末尾）・C4-19（末尾）・C5-10（check --cloud）。戻すと 535 件すべて緑。
  C3-26・C4-4（PC の 2 件）は直す前も緑（直す前のコードも macOS・npx では npx を先に知らせ、PC の形の案内は check だった）——並べ替えを誤って設定の値を先にしたとき・PC に --cloud を付けたときの回帰を止めるテストである。
- 形式検査: `formal-sync.py touched` は「触れたモデルは無い」（cloud-flow・decision-table・pc-flow は対応の無いモデル。この周はモデルの行為を実装していない——知らせの順と文だけ）。

## 既知の限界・決着済みの論点

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1-1（nit）: PC の形の start で Slack に届かないときの項目の案内が check（--cloud 無し）であることを確かめるテストが無い（checkCommand を常に --cloud にする変異で start のテストは緑のまま） | 示せない（今の start の出力は正しい。変異でだけ起きる） | 無し（123-A1 の表の経路は check と cloud deploy。start の項目の文は check の PC の C4-4 と同じ runCheck の文で、そちらが赤になる） | 残課題 |
| CR1-2（nit）: C4-4 を名乗る新しいテストのうち、gh の repo view だけが届かないもの・check --cloud のものが C4-4 の前提（Slack に届かない・check）と合わない | 示せる（テストの名前と cli.md の C4-4 の行） | 無し（受入基準はテストの名前を決めていない。仕様に GitHub に届かないとき・クラウドの形の C4-4 に当たる行が無い） | 残課題 |
| CR1-3（pre_existing）: cli.ts が runInstall の前に scriptLocation（argv[1] の realpath）を解くので、Linux でそれが失敗すると「macOS だけに対応」の前に「途中で止まった」と出る | 示せない（argv[1] が空か入口のファイルが消えたときだけ。実際の利用でまず起きない） | 無し（122-A1 の経路は scriptPath が解ける install） | 残課題 |

## 手順 8 の記録

- 振り分け（found-lines。直す線: 既定。周の途中の課題 = 台帳に足して直す）: 採否の表の残課題 3 行（CR1-1〜CR1-3）は全部「記録だけ」——CR1-1 は今の出力は正しく変異でだけ起きる、CR1-2 はテストの名前（受入基準を破らない・利用者に見えない）、CR1-3 は実際の利用でまず起きない形。直すの行は 0 件。捨てる行は 0 件。
- 切り分けの層: 学びなし（まとめの 2 行はどちらも同じ仕様レビューの周の指摘で、触るファイルが別でも 1 周で足りた）。
- 焼き戻す学びなし。
- 効いた行（採否の表の 1 件ごと）:
- 効いた行: R-05
- 効いた行: なし
- 効いた行: なし

- この周の起票: 0 件（確認の Issue・直すの行はどちらも無い）

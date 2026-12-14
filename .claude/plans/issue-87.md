# Issue #87 の計画: src/service.ts: 常駐の設定が node のバージョンつきの場所を書き、node の更新で常駐が起動しなくなる

## 周の在り処

- ブランチ: `issue/87-service-stable-node-path`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-87`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`。取り直した）
- 起点コミット: `156b9c0`（`prepare-worktree.sh` の出力。#38 の PR #88 のマージ）
- 周の base: `156b9c0d900bb53cc4c0863fe3b8303bfaf58ae6`

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。cruise #39 の子として回す（台帳は親だけが書く・マージは親がする）。
- 台帳の確かめた線（出所: 利用者の確認——起動時 2026-12-14T07:28:01Z ＋ 再開時 07:30:42Z ＋ 再開時 08:00:20Z。マージ前の判断は 2026-12-14T08:17Z の利用者の指示で新しい値へ）:
  直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 親の委譲文（依頼の印 2026-12-14T14:30:00Z）: 受入基準は Issue #87 のチェックリスト。直す前に赤・直した後に緑を示す。判断が要るものは推奨で決めて進め、利用者に見える振る舞いが変わるなら要確認の Issue（qa.csv の開発の番号は Q-D-110 から）。本物の launchd には登録・解除しない（偽の口で確かめる）。
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。
- 並行の周: #91（`src/start.ts`・`src/real.ts`・そのテスト）。この周は `src/service.ts` と service のテストだけを触る。`package.json` は触らない。

## 変更範囲

触る:
- `src/service.ts` — install が常駐の設定に書く node の場所を、PATH の上の同じ実体の `node`（リンクを解かない形）にする関数 `stableNodePath` を足し、`runInstall` で使う
- `test/service.test.ts` — #87 のテスト（偽の realpath での選び方・本物のファイルで Homebrew の形の版の入れ替え・入口 main(["service","install"]) から）
- `test/service-fakes.ts` — ServiceWorld に node の場所と偽のリンクの表を持たせる（既定は今と同じ値）
- `.claude/plans/issue-87.md` — この計画

触らない:
- `src/cli.ts`（`nodePath: process.execPath` を渡すまま。選ぶのは service.ts）・見張り役が bot を起こす node（見張り役が起動した時の `process.execPath`。見張り役が起動した時点では在る実体だが、ログイン中に版を更新すると起こし直しの時点では消えている——1 パス目の CR1-1。受入基準の外の残課題として PR コメントに残す）
- `src/start.ts`・`src/real.ts`（並行の周 #91）・`package.json`・`package-lock.json`
- 仕様の本文（`docs/v1/spec/`・`docs/v1/requirements/`）・qa.csv（仕様の穴でない——Issue のとおり実現の手段）・形式検査のモデル（`実装の対応` の行を持つモデルは無い）

周の大きさ: 同じことを述べている箇所——`ServiceDeps.nodePath` のコメント（「process.execPath」）と `stableNodePath` のコメント、service.ts の冒頭のコメント（node の場所には触れていない）。2 箇所で同じファイルなので分けない。

依存の追加・更新: なし
仕様の振る舞い: 変えない
プロパティテスト: なし（不変条件は「PATH の並びの最初の一致」と「一致が無ければ前と同じ値」で、入力の形（一致なし・相対のフォルダ・空の項・複数の一致・壊れたリンク・realpath の失敗）を例で尽くせる。往復・冪等・等価の性質を持たない）
差分テスト: なし（振る舞いを変えない周ではない——plist に書く node の場所を変える。一致が無いときの「前と同じ値」は R2 の例のテストで見る）
生成物なし（`dist/`・`.build/` はコミットしない。verify が毎回作り直す）

## 乗るデプロイ経路

デプロイは無い。main へのマージはタグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（`.claude/dev-loop.md` の「マージの扱い」）。マージは親がする。

## 設計（実装の決め）

- 選び方（推奨で決めた。Issue の案の 1 つ目「PATH の上の node をリンクを解かずに使う」）: install を打った環境の PATH（`deps.pathEnv`）を `:` で分け、絶対パスのフォルダだけを前から見て、`<フォルダ>/node` の realpath が `process.execPath` の realpath と同じ最初のものを、リンクを解かない形のまま書く。無ければ（PATH が無い・空・同じ実体が無い・realpath が投げる）、前と同じ `process.execPath` を書く。
- 案の 2 つ目（`/usr/bin/env node` と plist の PATH）は採らない: install を打った node と違う node（nvm で切り替えた別の版・別の入れ方）を常駐が使いうる。1 つ目は同じ実体のときだけ選ぶので、install の時点では必ず同じ node を指す。
- realpath は `ServiceDeps.realpath`（本物は `fs.promises.realpath`）。PATH の項の相対のフォルダは launchd の cwd で意味が変わるので見ない。
- 知らせる文は変えない（利用者に見える出力は同じ。plist の中身の node の場所だけが変わる）。

## 受入基準

| # | 受入基準（本文は下の不変条件） |
| --- | --- |
| R1 | install が plist に書く node の場所は PATH の上の同じ実体の最初の node（リンクを解かない）で、版の更新の後も在る |
| R2 | 同じ実体が PATH に無ければ process.execPath のまま・install は止まらない |
| R3 | 既存の C3 のテストが緑・`npm run verify` が緑 |
| R4 | この PC の本物の口で `/opt/homebrew/bin/node` を選ぶ |

### 不変条件と、それを破りうる経路

不変条件:
- R1: install が常駐の設定（plist）の `ProgramArguments` の 1 つ目に書く node の場所は、install を打った PATH の上に `process.execPath` と同じ実体を指す `node` があれば、そのうち最初のもの（リンクを解かない形）である。Homebrew の形（`<prefix>/bin/node` → `<prefix>/Cellar/node/<版>/bin/node`）なら `<prefix>/bin/node` を書き、同じ入れ方での版の更新（古い版の場所が消え、リンクが新しい版を指す）の後も、その場所は在って新しい版の node を指す。
- R2: PATH の上に同じ実体の `node` が無いとき（PATH が無い・空・相対のフォルダだけ・別の実体の node だけ・リンクが壊れている・realpath が投げる）は、前と同じ `process.execPath` を書き、install は止まらない（別の node を選ばない）。
- R3: 既存の C3 のテスト（`test/service.test.ts`）が緑のまま。`npm run verify`（型・テスト全部・ビルド・smoke）が緑。
- R4: この PC の本物の PATH・`process.execPath`・realpath で、選ぶ場所が版つきの場所（`/opt/homebrew/Cellar/node/<版>/bin/node`）でなく、`/opt/homebrew/bin/node` である（本物の launchd には登録しない。関数を本物の口で呼ぶ）。

破りうる経路（入口一覧から）:
- plist を書くのは `runInstall` だけ（`plistText` の呼び手は `runInstall` とテスト）。`runInstall` の分岐: (a) 常駐なしで新規、(b) 常駐あり・bot が動いている（書いて止めない）、(c) 常駐あり・動いていない（書いて読み込ませ直す）、(d) 読み込ませられず前の中身に戻す（前の中身を書くので、新しい値は書かない）。(a)〜(c) の全部が `stableNodePath` を通った値を書くこと。
- CLI の入口: `slackbot service install`（`src/cli.ts` の `serviceInstallOrUninstall` が `nodePath: process.execPath`・`pathEnv: process.env.PATH`・`realpath` を渡す）。`uninstall`・`run`・`bot` は plist を書かない。
- 見張り役（`service run`）が bot を起こす node は、その時の `process.execPath`（launchd が起こした実体）で、この周は変えない。
- 守り方: service.ts の `runInstall` の 1 箇所で選ぶ（plist を書く唯一の場所）。

証明の手段:
- R1: テスト——偽の realpath（リンクの表）で、PATH の最初の一致・後ろの一致・同じ実体の別の場所の順を見る。本物のファイル（一時のフォルダに Homebrew の形）で入口 main(["service","install"]) から install し、plist の node の場所を読み、版を入れ替えた後もそこが在って新しい版を指すこと。直す前（base の service.ts）に赤・直した後に緑。
- R2: テスト——PATH が undefined・空・相対だけ・別の実体だけ・壊れたリンク・realpath が投げるときに `process.execPath` を返すこと。
- R3: `npm run verify`（run-serial 越し）。
- R4: 本物の口で `stableNodePath(process.execPath, process.env.PATH, fs.promises.realpath)` を走らせ、出力を見る（launchd・plist には触れない）。

### この環境では証明できないもの（未証明）

- なし（R1〜R4 はどれもこの PC で証明できる）。受入基準でない付随の主張「本物の launchd が、ログインのときに `/opt/homebrew/bin/node`（リンク）を ProgramArguments の 1 つ目として起こせる」は、本物の launchd に登録しない決まりなので確かめない——PR コメントに名指しで残す。

## 未解決の判断・確認待ち（仕様の穴・内部の値）

- なし（仕様の穴でない。Issue のとおり実現の手段で、仕様は「入れた slackbot のコマンドの場所を指す」だけを決める）。

## 関門の進捗（再開点）

- 割り目（手順 4 の完了時）: 割らない（cruise の周）。
- 実装: `d62b365`。陽性対照（直す前に赤・直した後に緑）: `runInstall` を base の形（`deps.nodePath` をそのまま plist に書く）に戻すと、#87 の入口のテスト 2 本（Homebrew の形で install・読み込まれていない常駐の設定の作り直し）だけが赤（plist が `<prefix>/Cellar/node/26.8.2/bin/node` を指す。47 件中 2 件）、戻すと緑（47 件）。
- R4 の実機確認: 本物の PATH・`process.execPath`・`fs.promises.realpath` で `stableNodePath` を呼んだ——execPath `/opt/homebrew/Cellar/node/26.8.2/bin/node` に対し `/opt/homebrew/bin/node` を選んだ。PATH が無いときは execPath のまま（launchd・plist には触れていない）。
- `npm run verify`（run-serial 越し）: 緑（テスト 402 件・pack-smoke・git-install-smoke 緑）。
- 交絡: 実験は上の陽性対照（base の形に戻す）と R4 の 1 回の実測。R4 は「主張が偽でも同じ出力」になる形として、PATH を渡さない呼び出し（陽性側: 版つきのまま）を並べた。

- 1 パス目の起点（関門に渡した HEAD）: `2f64ea97e015a5bcb823ff60a26c5de0da1fc85b`。報告 Verifier `/private/tmp/claude-503/s/700913095005/scratchpad/gate-87-verifier-1-20261214T143608Z.md`・/code-review `/private/tmp/claude-503/s/700913095005/scratchpad/gate-87-code-review-1-20261214T143608Z.md`
- Verifier 1 パス目（dev-loop:dev-loop-verifier・sonnet。テンプレート 260 行を読んだ——wc -l と一致）: 反証 0 件（独立の変異 M2 も赤。`npm run verify` 緑 402 件・R4 一致）。
- /code-review 1 パス目（high、汎用の体から Skill で起動）: 差分への指摘 1 件（CR1-1）。スキル本体の出力 4 件は差分の外の既存の C3 のコード（体が確かめていない）。体の変異 M1〜M4 は赤、M5 は等価変異。採否は下の「1 パス目の採否の表」。
- 手順 4 への差し戻し: なし（直す 0 件）。1 パス目の指摘対応: 計画ファイルの「触らない」の理由の訂正だけ（成果物の差分 0 行）。
- 判定: `git diff 2f64ea97e015a5bcb823ff60a26c5de0da1fc85b -- ':(top)' ':(top,exclude).claude/plans/issue-87.md'` が空、`git status --porcelain` は計画ファイルだけ。
- 2 パス目: 該当なし（理由: 1 パス目の指摘対応の差分 0 行。起点 `2f64ea97e015a5bcb823ff60a26c5de0da1fc85b`。判定の 2 本に計画ファイル以外は出なかった）。
- 狭いパス: 該当なし。
- 割り目（2 パス目の前）: 2 パス目が無いので置かない。
- PR #92（https://github.com/spin-dd/slackbot/pull/92）。PR 側の CI: verify（Node.js 22・lts/*）とも pass。外部レビュー: 該当なし（`.claude/dev-loop.md` に `外部レビュー:` の宣言が無い。external-reviews.py の終了コード 3）。`check-gates.py --absent`: 照合を通った（head 79a0f78・受入基準 4 件）。マージは親がする。

## 既知の限界・決着済みの論点

- PATH の上に同じ実体の node が無い入れ方（node を絶対パスで打った・Volta や asdf の shim のように実体へのリンクでない入口）は、前と同じ版つきの場所を書く（R2）。shim を選ぶと install を打った node と違う node を常駐が使いうるので選ばない。
- nvm のように PATH の項そのものが版つきのフォルダ（`~/.nvm/versions/node/<版>/bin`）なら、選ぶ場所も版つき——その入れ方では版を切り替えると global に入れた slackbot も別のフォルダになるので、slackbot を入れ直して install し直す（前と同じ）。
- 版の更新で node のメジャーが変わり、slackbot が新しい node で動かない場合は、手で打っても同じく動かない（常駐だけの問題ではない）。
- 見張り役（service run）が bot を起こし直す node は、見張り役が起動した時の `process.execPath`（版つきの実体）のまま。ログイン中に `brew upgrade node` で古い版が消え、その後 bot が 0・1 以外で止まると、起こし直しは ENOENT（127）で 10 秒ごとに空回りし、次のログインまで戻らない（次のログインからは plist の直しで直る）。受入基準の外（R1 は plist の値）——残課題（CR1-1）。

### 1 パス目の採否の表

直す線: 既定（「示せる」かつ「受入基準を破る」行だけ直す）。V = Verifier・CR = /code-review。

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1-1 見張り役の起こし直しの node が、ログイン中の版の更新の後は消えた版つきの場所のまま（127 の空回り）。計画の「その時に在る実体」という理由が誤り | 示せない（コードの読みと「起こし直しは 127 で 10 秒後に繰り返す」の読み。ログイン中に版を更新して bot を落とす実物では走らせていない） | 無し | 残課題（計画の誤った理由は訂正した） |
| CR1-ext スキル本体の出力 4 件（予期しない例外が 1 になり起こし直さない・bootstrap 失敗の文言・ログアウトで SIGTERM 2 回・bootout の 36）——差分の外の既存の C3 のコード | 示せない（体も確かめていない） | 無し | 残課題（記録だけ） |

## マージ前の判断（線: マージ前の判断 = 推奨で決めて起票（後退・未達を含む））

- 該当なし——満たしていない受入基準・BLOCKED・狭いパスの指摘・後退を示す指摘は無い。

## 関門の記録

```dev-loop-gates
周の base: 156b9c0d900bb53cc4c0863fe3b8303bfaf58ae6
関門: Verifier 1 2f64ea97e015a5bcb823ff60a26c5de0da1fc85b 反証=0
関門: /code-review 1 2f64ea97e015a5bcb823ff60a26c5de0da1fc85b 指摘=1
関門: 2 パス目 該当なし 2f64ea97e015a5bcb823ff60a26c5de0da1fc85b
関門: 狭いパス 該当なし
受入基準: R1 満たす
受入基準: R2 満たす
受入基準: R3 満たす
受入基準: R4 満たす
マージの反映: なし
```

## 手順 8（経験の還元）

- 振り分け（found-lines。元の Issue は `<!-- cruise-found:` の周なので後続の後続——3 つに当たらなければ記録だけ）: 直す 0 件。記録だけ: CR1-1（利用者に見える誤りになりうるが、ログイン中の版の更新と bot の異常終了が重なったときだけで、次のログインで直る——迷ったので記録だけ）・CR1-ext（差分の外・確かめていない）。捨てる: 0 件。
- 切り分けの層: 関門の指摘は「plist の値」と「見張り役の起こし直しの値」が同じ根（node の場所）を持つことだった。Issue の受入基準が plist だけを名指していたため、見張り役の側は範囲の外に残った——戻し先は親 Issue の書き方（周の途中の課題を起票するとき、同じ値を使う別の入口を受入基準に並べる）。PR コメントに書く。
- 効いた行: なし（CR1-1 は「とくに見てほしいこと」の 2——記述の事実確認。台帳の行の対応は親の集計に任せる）
- この周の起票: 0 件

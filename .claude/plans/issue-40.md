# Issue #40 の計画: `npm install -g github:…` が prepare で落ちる（tsc: command not found）

## 周の在り処

- ブランチ: `issue/40-release-dist`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-40`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`。取り直した）
- 起点コミット・周の base: `e26f353fd807971e59f0897f72ae30046d7a7559`
- cruise の周（親 #39）。不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。台帳は親だけが書く。
- 並行の周: #30（C1 slackbot init。`src/` に init と config を足す）。この周は `src/` を触らない。
- 版: PR ごとに上げない（タグで固定する。`.claude/dev-loop.md`）。この周ではタグを打たない（委譲文の指示）。

## 使った線と出所

出所: cruise の確かめた線（台帳 `issue-39`。利用者の確認（起動時・2026-12-14T07:28:01Z ＋ 再開時・07:30:42Z ＋ 再開時・08:00:20Z）。`マージ前の判断` は利用者の指示で 2026-12-14T08:17Z に新しい値へ）

- 直す線: 既定
- 仕様の穴: 推奨で決めて起票
- 実機確認: 止まる
- マージ: 関門を通ればマージ（マージは親がする。子はしない）
- 周の途中の課題: 台帳に足して直す（台帳に足すのは親。子は起票して報告する）
- マージ前の判断: 推奨で決めて起票（後退・未達を含む）
- 割り目（手順 4・手順 6）: 割らない（cruise の周）
- 1 パス目の起点（先に渡した関門の時点の HEAD）: `a394a2d59bc41efeb5f055ac75e72c292d839725`
- 1 パス目: Verifier（dev-loop:dev-loop-verifier・sonnet）反証 3 件（V1-A〜C。C は 2 つに分けて採否の表では 4 行）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-40-verifier-1-20261214T083610Z.md`／/code-review（medium）指摘 4 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-40-code-review-1-20261214T083610Z.md`。差し戻し: あり（直すの行 3 件: CR1-1・V1-B/CR1-3・V1-C1）
- 1 パス目の指摘対応の終点: `65f6d8b`（差分 0 行でない → 2 パス目を回す。2 つ目の割り目: 割らない（cruise の周））
- 2 パス目: Verifier（sonnet）報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-40-verifier-2-20261214T084056Z.md`／/code-review（medium）報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-40-code-review-2-20261214T084056Z.md`。結果: Verifier 2 反証 0 件／/code-review 2 指摘 4 件（どれも nit。直すの行 0 件——下の 2 パス目の採否の表）。/code-review 2 の呼び出しの結果は `[]` で、報告のファイルは 4 件——ファイルの 4 件を採否の表に載せた（体数で打ち消さない）
- 1 パス目の /code-review の報告のファイルは、1 パス目の指摘対応の後に 7 件へ書き直されていた（遅れて届いた票。通知の結果は `[]`）。増えた 3 件（CR1-5〜7）も 1 パス目の採否の表に載せた。どれも直すの行ではない
- 狭いパス: 該当なし（2 パス目で直した行 0 件）
- PR #50（https://github.com/spin-dd/slackbot/pull/50）。作った後に main（#30 の 37f2683）が入って衝突（`CLAUDE.md` の verify の手順の 4）——`origin/main` を取り込み（merge commit `fe8d3a2`）、4 は main の文、5 はこの周の文を残した。取り込んだ後の base（`git merge-base origin/main HEAD`）: `37f268367d9828de9ee6b2976a8f9e9bb8a1b7c1`。名前のぶつかり（Q&A の `Q-D-` の番号・package.json の scripts の名前・scripts/ のファイル名）は無し。取り込んだ後の `npm run verify` は緑（36 件・pack-smoke・git-install-smoke の dist 6 件）
- PR #50 の CI（ubuntu・Node 22 と LTS）: 2 本とも緑（`fe8d3a2`）。ログに `git-install-smoke: 緑` が 2 本とも出た——受入基準 6 を満たす
- マージの直前の取り込み（親の依頼。2026-12-14T08:53Z・09:03Z）: main の c2102c7（#49。`.claude/plans/issue-49.md`・`test/init.test.ts` の C1-8）を衝突なしで取り込み（b49db3c）、push の後に main が 5ceba59（#52 spec-autopilot v1 周 10）へ進んで `docs/v1/shared/qa.csv` の末尾の追記どうしが衝突した。親の判断で、main が書き直した行は main のまま、`Q-S-065`・`Q-S-066` の後に `Q-D-001` を置いて解いた（merge commit `6e1b352`）。番号・名前のぶつかり無し（Q&A の ID の重なり 0・main に `Q-D-` 無し・main が足した `pcf_c_rewrite.*`・`issue-49.md` はこの周に無い名前）。`check-qa-csv.py` OK（98 行）・`npm run verify` 緑（37 件・pack-smoke・git-install-smoke）。解き方の差分だけに Verifier（sonnet）を当て直し: 反証 0・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-40-verifier-3-20261214T0905Z.md`
- 外部レビュー: 該当なし（`external-reviews.py 50` が終了コード 3——`.claude/dev-loop.md` に `外部レビュー:` の宣言が無い）
- 実験: 上の「実機確認」。交絡の候補「A の字句どおりが壊れたのは prepare の中身のせい（下ごしらえでない）」は、M2（prepare = build のまま）は 127、M5・rel1（prepare は飛ばす）は 0 で入れた先が symlink、scripts を外した形は緑——の 3 つで分けた。「`-g` の緑が手元の global の設定に依る」は、`--prefix` を一時のフォルダにし、Verifier・/code-review も別の clone で同じ結果を出した。観測窓: macOS・npm 11.19.1・各 1〜数回。CI の npm（Node 22・LTS）は PR の CI で見る

- /code-review には文面を貼らず、指示のファイル（`i40-review-1-prompt.md`・177 行）を読ませた。報告の 2 行目で 177 行を全部読んだと返った（SKILL.md の「`/code-review` は貼る」から外れた。読んだ行数で照合した）
- 1 パス目の指摘対応: 下の採否の表の直すの 3 行。直す前に赤・直した後に緑（V1-B: 無視している `src/build/q.ts` を置いて a394a2d の release-commit は 0 で commit を作り、直した版は 1 で止まる——`i40exp/ign.sh`）。`npm run verify` 緑（21 件・pack-smoke・git-install-smoke）

## 決めた値（仕様の穴。#45 で利用者の確認待ち）

- 穴: 要求「入れ方とコマンド」の `npm install -g github:spin-dd/slackbot#<タグ>` が、Q-F-004 の「npm の prepare でビルドする」のままでは今の npm で落ちる。
- 選択肢: A（タグの commit にビルドした `dist/` を含める）／B（GitHub のリリースの tarball の URL から入れる。要求を変える）／C（global の git の入れ方を案内から外す。要求を変える）。
- 決めた値: **A**（cruise の親が推奨で決めた。確認の Issue #45——閉じない・`Fixes` で指さない。`Refs #45`）。理由: 利用者が打つコマンドが要求のまま変わらず、npm の版の挙動に依らない。
- **A の 2 つ目の句「`prepare` は `dist/` があればビルドを飛ばす」は、実機で効かなかった**（下の「実機確認」の rel1・M5）:
  npm（pacote 21 の `git.js` `#prepareDir`）は、`package.json` の `scripts` に `postinstall`・`build`・`preinstall`・`install`・`prepack`・`prepare` のどれかがあると、
  包む前に clone の中で `npm install --force` を走らせる。`-g` ではそれが global の形で走り、**clone そのものを global の置き場所に繋ぐ**（`lib/node_modules/slackbot` → 消えた clone への symlink）。
  `prepare` がビルドを飛ばしても、入れた先は壊れる（`npm install` は 0 で終わり、`slackbot` が動かない）。
- だから実装は A を次の形にした（実現の手段の違いで、利用者が打つコマンドも、タグの commit が `dist/` を含むことも、A のまま）:
  **タグを打つ commit は `scripts/release-commit.mjs` で作り、ビルドした `dist/` を含め、`package.json` の `scripts` から上の 6 項目（`scripts/git-prepare-scripts.mjs`）を外す**。
  main の `prepare`（`npm run build`）はそのまま（`npx github:spin-dd/slackbot` が main からビルドする）。`prepare` に「`dist/` があれば飛ばす」は入れない（どの経路でも効かず、手元の古い `dist/` を配る危険だけが増える）。
  **このずれは #45 に印つきのコメントで知らせる**（閉じない）。
- **main に `dist/` をコミットしない**（`.gitignore` のまま）。理由: (1) タグ無しの `npx github:spin-dd/slackbot`（main）は global でないので `prepare` のビルドが通る（実機確認 (b)）。
  (2) main に生成物を置くと、PR ごとに `dist/` の差分が載り、`src/` と食い違った `dist/` が main に入りうる（鮮度を見る口が要る）。タグの commit はスクリプトで作り、`smoke:git` が鮮度を見る。
  (3) main に `dist/` があっても、main の `package.json` は `prepare` を持つので `-g` は直らない（タグの commit で scripts を外すことは要る）。
- Q-F-004 の扱い（`references/spec-gap.md` の「差し戻す」の 2 に従う。委譲文の指示）: 作業中の版の共有の表 `docs/v1/shared/qa.csv` に `Q-D-001`（起票元 `開発（#40）`・回答 `未回答`・状態 `確認中`）を 1 行足す。
  Q-F-004 の行・`shared/infra.csv`「ソースの言語」・要求の文は直さない（直すのは req-loop）。

## 変更範囲

触る:

- `package.json` — `scripts` に `smoke:git`・`release:commit` を足し、`verify` の最後に `npm run smoke:git` を足す（`prepare`・`build`・依存は変えない）
- `scripts/release-commit.mjs` — リリースの commit を作る（新しく置く）
- `scripts/git-install-smoke.mjs` — リリースの commit を git から `-g --prefix` で入れて確かめる（新しく置く）
- `scripts/git-prepare-scripts.mjs` — npm に下ごしらえをさせる scripts の項目の一覧（上の 2 つが読む。新しく置く）
- `CLAUDE.md` — 「実装」の `dist/` の扱い・入れ方の注意・「リリースの手順」を足し、「既知の課題（#40）」を消し、verify の手順に 5 を足す
- `.claude/dev-loop.md` — #40 の行を今の形に直す
- `docs/v1/shared/qa.csv` — `Q-D-001` を 1 行足す（spec-gap.md の「差し戻す」の 2）
- `.claude/plans/issue-40.md` — この計画

触らない:

- `src/`・`test/`——並行の周 #30 が触る。この周の直しは配り方だけ
- `.gitignore`（`dist/` は無視のまま）・`tsconfig*.json`・`package-lock.json`・`.github/workflows/ci.yml`（CI は `npm run verify` を回すだけなので、verify に足した `smoke:git` は CI でも回る）
- `docs/v1/` の仕様と要求の文・`shared/infra.csv`・Q-F-004 の行
- README（D1-7 の入れ方の手順は別の Issue）
- タグを打つこと・GitHub への push のうちタグ（この周ではしない）

仕様の振る舞い: 変える
依存の追加・更新: あり
プロパティテスト: なし（入力の空間が広い不変条件が無い。確かめるのは 1 つの commit の形と、それを入れた結果）
差分テスト: なし（受入基準は「落ちる」を「入る」に変えるもの。今まで動いていた形（npm pack・npx・global でない入れ方）が動き続けることは、受入基準 3 の経路の実機確認で見る。旧い実装を正解にした比べ方の対象が無い）

正本に起票する行: ,開発（#40）,`npm install -g github:spin-dd/slackbot#<タグ>`（要求「入れ方とコマンド」の第一の入れ方）が、今の npm では prepare のビルドで落ちます（Q-F-004 の「npm の prepare でビルドする」のままでは入れられません）。どう直しますか？,A: リリースのタグを打つ commit にビルドした dist/ を含め、その commit では npm にビルドをさせない（利用者が打つコマンドは変わらない。Q-F-004 の「prepare でビルド」は main と npx の形だけになる） / B: 入れ方を GitHub のリリースに置いた tarball の URL からにする（要求を変える） / C: global の git の入れ方を案内から外し、npx と global でない入れ方だけにする（要求を変える）,A,利用者が打つコマンドが要求のまま変わらず、npm の版の挙動に依らない。変わるのはリリースの手順（タグを打つ commit を scripts/release-commit.mjs で作る）だけ。推奨で決めて実装した（確認の Issue #45）,未回答,—,確認中,A はリリースのたびに手順が 1 つ増える（スクリプトで作る）。運用費は A・B・C で変わらない

（同じ中身を `docs/v1/shared/qa.csv` に `Q-D-001` で足した——委譲文が spec-gap.md の「差し戻す」の 2 に従えと名指したため。spec-writeback.md は「表に書かない」とするので、食い違いを PR に書く）

周の大きさ（同じことを述べている箇所の数）: 「タグの commit に dist/ を含め、scripts を外す」を述べる箇所は 5——`CLAUDE.md` の「リリースの手順」・`scripts/release-commit.mjs` の冒頭・`scripts/git-install-smoke.mjs` の冒頭・`scripts/git-prepare-scripts.mjs` の冒頭・`.claude/dev-loop.md` の 1 行。
scripts の項目の一覧そのものは `scripts/git-prepare-scripts.mjs` の 1 箇所に寄せた。分けない理由: 作る側と確かめる側が同じ一覧を見ないと、片方だけ古くなる。

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。CI は PR と main への push で `npm run verify`（この周で `smoke:git` が足される）。
- main へのマージは配布にあたる（タグ無しの `npx github:spin-dd/slackbot`）。この周は main の `prepare`・`build`・`dist/` の扱いを変えないので、タグ無しの `npx` の中身は `scripts/` と `package.json` の `scripts` の 2 項目のほか変わらない。
- タグで入れる形には、次のタグを `npm run release:commit` で作って打つまで届かない（タグはこの周では打たない）。

## verify の受入基準

| # | 不変条件（受入基準） | 破りうる経路 | どう守るか・どう確かめるか |
| --- | --- | --- | --- |
| 1 | （Issue のチェックリスト）リリースの手順で作ったタグの commit を `npm install -g --prefix <tmp> git+file://…#<タグ>` で入れると、0 で終わり、入れた先が実体のフォルダで、`slackbot --help` が 0 で終わる | (a) `-g` の git の形（npm の下ごしらえ = clone の中の global の `npm install`）(b) タグの commit の `package.json` に下ごしらえを起こす scripts が残る（`prepare` を「飛ばす」形を含む）(c) タグの commit に `dist/` が無い (d) commit がどの参照からも辿れない（npm が clone で取れない）(e) 既定の prefix・GitHub（codeload の tarball）から取る形 | `scripts/release-commit.mjs` が `dist/` を含め、6 項目を外す。`scripts/git-install-smoke.mjs` が (a)〜(d) を確かめる（`npm run smoke:git` は作業ツリーから作った commit で、`npm run smoke:git -- <タグ>` はそのタグで）。著者の陽性対照: base の形（dist 無し・prepare = build）は 127・`tsc: command not found`、A の字句どおり（prepare は飛ばす）は 0 で終わって入れた先が壊れた symlink。(e) は未証明（下） |
| 2 | タグの commit の `dist/` は、同じ commit の `src/` をビルドした物と同じ（古い `dist/` を配らない） | (a) ビルドの後に `dist/` が書き換わる (b) 作業ツリーが HEAD と違う（commit していない変更・`src/` の新しいファイル）のまま release-commit を走らせる (c) HEAD が既にリリースの commit | `release-commit.mjs` は (b)・(c) で止まる。`git-install-smoke.mjs` が commit の `src/` を今の `node_modules` の tsc でビルドして `dist/` とバイトで比べる |
| 3 | 今まで動いていた入れ方が動き続ける | (a) `npx github:spin-dd/slackbot`（main。dist 無し・prepare でビルド）(b) `npx github:…#<タグ>` (c) global でない `npm install github:…#<タグ>` (d) `npm pack` した物（`smoke:pack`）(e) main の `npm ci --ignore-scripts` → `npm run verify`（CI） | main の `prepare`・`build`・`files`・`bin` を変えない。(a)〜(c) は git+file の手元の代わりで実機確認、(d)・(e) は `npm run verify` |
| 4 | `release-commit.mjs` は、ブランチ・作業ツリーの追跡しているファイル・git の index・タグを動かさない（commit の object を 1 つ足すだけ。`dist/` は作り直す） | (a) main の上で走らせる (b) 走らせた後の `git status`・`git rev-parse HEAD`・`git tag` | 一時の index（`GIT_INDEX_FILE`）と `commit-tree` で作る。走らせる前と後の `git rev-parse HEAD`・`git status --porcelain`・`git tag` を比べる |
| 5 | リリースの手順（タグの commit に `dist/` を含める手順と、その検査）が `CLAUDE.md` にあり、書いたコマンドがそのとおりに動く | (a) 手順の順（release:commit → tag → smoke:git → push）(b) `npm run smoke:git -- <タグ>` の引数の渡り方 (c) 手順の文の事実（npm の下ごしらえの説明・タグ無しの `-g` は落ちる） | 著者が手順のとおりに一時の clone で走らせる（実機確認 (e)）。文の事実は pacote の `git.js` と実機確認 |
| 6 | verify（CI）が、リリースの commit の形が `-g` で入ることを毎回確かめる | (a) `npm run verify` に `smoke:git` が入る (b) CI（ubuntu・Node 22 と LTS。git の名前の設定が無い・shallow の checkout）で走る (c) レジストリに繋がずに走る | `verify` の最後に `smoke:git`。一時のリポジトリの commit には名前を環境変数で渡す。作業ツリーの写しから作るので checkout の深さに依らない。PR の CI 2 本の緑で見る |
| 7 | Q-F-004 を変えることを、spec-gap.md の「差し戻す」の 2 のとおり共有の Q&A 表に起票する（仕様の文は直さない） | (a) `docs/v1/shared/qa.csv` の形（spec-loop の `check-qa-csv.py`）(b) 番号が版をまたいで重ならない（`Q-D-` は今 0 件）(c) Q-F-004・infra.csv・要求の文を変えない | `Q-D-001` を 1 行足す。`check-qa-csv.py` が OK。差分が qa.csv の 1 行の追加だけ |
| 8 | （依存の追加・更新: あり）Verifier が、追加・更新した包ごとの表を返す（この周は包を足さない・上げないので、0 行であることを `package.json` の依存と lockfile の差分で示す） | (a) `dependencies`・`devDependencies` (b) `package-lock.json` | 依存の欄と lockfile を触らない |

必須要件の掛け算: 受入基準を Verifier と `/code-review` の両方に渡す × 1 パス目・2 パス目 = 4 つの受け渡し（2 パス目が「該当なし」なら 2 つ）。

### この環境で証明できないもの（未証明）

- 1 の (e): 既定の prefix の `npm install -g github:spin-dd/slackbot#<タグ>` そのもの（利用者の機械の global に入る・タグはこの周で打たない）。
  pacote は github の形を codeload の tarball（`git archive` と同じ中身）で取って同じ `#prepareDir` に渡す（`pacote/lib/git.js` の `#clone`）ので、git+file と同じ判定を通ると読む。`.gitattributes` の `export-ignore` は無い。
- npm の版: 確かめたのは npm 11.19.1（手元）と CI の Node 22・LTS に付く npm。利用者の npm がほかの版で、下ごしらえの条件（6 項目）が違えば外れる。

### 生成物

- 生成物あり: リリースの commit の `dist/`（`tsc` の出力）。鮮度は受入基準 2（`smoke:git` が同じ commit の `src/` のビルドと比べる）。main には置かない。
- `docs/v1/shared/qa.csv` は手で書く表（生成物でない）。`package-lock.json` は触らない。

## 未解決の判断・確認待ち

- #45（A で決めた。利用者の確認待ち）。A の 2 つ目の句（prepare で飛ばす）を実装しなかったずれは #45 にコメントで知らせる。
- `Q-D-001` が状態 `確認中` のまま共有の表にある間、spec-loop の `scaffold.py --check`（仕様レビューを抜ける条件 1）が 1 になる（spec-writeback.md の「同じリポジトリの表に足さない理由」）。この周の CI は scaffold を回さないので赤くならない。

## 実機確認（手順 5。著者が回したもの）

一時のフォルダは scratchpad の `i40exp/`。npm 11.19.1・Node.js 26.8.2・macOS。

- base の赤（陽性対照）: base（e26f353）をそのまま clone して `npm install -g --prefix <tmp> git+file://…#e26f353` → 127・`sh: tsc: command not found`・bin 無し。
- A の字句どおり（rel1）: prepare を `scripts/prepare.mjs`（`dist/bin.js` があれば飛ばす）にし、`dist/` を含めた commit → install は 0、`allowScripts` の警告、`lib/node_modules/slackbot` が `~/.npm/_cacache/tmp/git-clone…`（消えた clone）への symlink、`bin/slackbot` は壊れた symlink。
- 直した形（`npm run smoke:git`、作業ツリーから）: 緑（dist 5 件が src のビルドと同じ・`--help` 0）。
- 変異（作業ツリーの写しに当てて `node scripts/git-install-smoke.mjs`。worktree は変えない）:
  - M1 release-commit が scripts を外さない → 1・「build・prepare が残っている」
  - M2 M1 ＋ 検査 2 を外す → 1・install が 127（tsc が無い）
  - M3 ビルドの後に `dist/cli.js` を書き換える → 1・「dist/ が src/ のビルドと違う: cli.js」
  - M4 M2 ＋ 入れた先の検査を外す → 1・install が 127
  - M5 A の字句どおり（prepare は飛ばす）＋ 検査 2 を外す → 1・「入れた先が実体のフォルダでない」
- 経路（作業ツリーの写しを main の形の commit にし、release-commit で作った commit にタグ `v0.0.0-smoke` を打った一時のリポジトリ。`routes.sh`）:
  (e) `-g --prefix` で git+file のタグ → install 0・`--help` 0（smoke のコードを通さない別の手順 `try.sh`）／
  (a) 同じく main の形の commit → 127・`tsc: command not found`（タグ無しの `-g` は落ちるまま）／
  (b) `npx git+file://…#<main の形>` --help → 0／(c) `npx git+file://…#<タグ>` --help → 0／(d) global でない `npm install git+file://…#<タグ>` → 0・`--help` 0

## 関門の進捗（再開点）

- 割り目（手順 4・手順 6）: 割らない（cruise の周）

```dev-loop-gates
周の base: e26f353fd807971e59f0897f72ae30046d7a7559
関門: Verifier 1 a394a2d59bc41efeb5f055ac75e72c292d839725 反証=3
関門: /code-review 1 a394a2d59bc41efeb5f055ac75e72c292d839725 指摘=7
関門: Verifier 2 65f6d8b 反証=0
関門: /code-review 2 65f6d8b 指摘=4
関門: 狭いパス 該当なし
関門: 当て直し b49db3c21baba872e0891a10bb886c8b52111db9 6e1b352e590f2d32d0e26d5e6af6a0b9545d0e2d 反証=0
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

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| A の「prepare は dist/ があればビルドを飛ばす」 | 採らなかった（タグの commit の scripts から 6 項目を外す形にした） | 実機で、飛ばしても npm の下ごしらえが global の `npm install` で clone を繋いで壊す（rel1・M5）。利用者が打つコマンドとタグの commit が dist を含むことは A のまま。#45 に知らせる |
| main に dist/ をコミットするか | しない | 上の「決めた値」の (1)〜(3) |
| タグの commit を main に入れるか | 入れない（main の commit を親にした commit をタグだけが指す） | main の `package.json` は `prepare` を持つ必要がある（タグ無しの npx）。両立しない |
| タグをこの周で打つか | 打たない | 委譲文の指示。手順と検査を用意し、手元の一時のリポジトリで示す |
| `smoke:git` を verify に入れる | 入れた | 受入基準 1 の形を CI で毎回確かめる。レジストリに繋がない（依存が無く、下ごしらえも走らない） |
| `smoke:git` の鮮度の比べ方は、今の `node_modules` の tsc でビルドする | 採った | 古いタグを新しい tsc で比べると違いうる。リリースの手順では直前に `npm ci` する |
| Windows | 見ない | CI は ubuntu。`git+file://` のパスと bin の形は POSIX だけを書いた |

### 1 パス目の採否の表

関門 1 パス目の起点（先に渡した関門の時点の HEAD）: `a394a2d59bc41efeb5f055ac75e72c292d839725`。直す線: 既定。

| # | 指摘 | 出所 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- | --- |
| CR1-1 | release-commit の最後の案内「smoke で確かめてからタグを打つ」の順では、smoke が参照の無い commit を拒むので必ず落ちる。CLAUDE.md の手順の順とも食い違う | /code-review 1 | 示せる（案内どおり `git-install-smoke.mjs <sha>` → 1・「どの参照からも辿れない」） | 5（書いたコマンドがそのとおりに動く） | 直す（案内を「タグを打ってから `npm run smoke:git -- <タグ>`。赤なら `git tag -d`」に） |
| CR1-2 | `.claude/dev-loop.md` の「タグの commit が dist/ を含むときだけ動く」は必要条件だけで、scripts を外すことを書いていない | /code-review 1 | 示せない（文は偽でない。読み違えの形） | 無し | 残課題 |
| V1-B・CR1-3 | release-commit の未追跡の検査が、無視している `src/` のファイル（`src/build/x.ts`）を見ず、HEAD に無い物を dist/ に入れる | Verifier 1・/code-review 1 | 示せる（a394a2d の版で 0・commit に `dist/build/q.js`） | 2（経路 (b)。release-commit が止まるはず） | 直す（`--ignored` も見る） |
| V1-C1 | CLAUDE.md の `git switch --detach` の行の注記「commit していない変更があると止まる」は switch の挙動として偽（止めるのは release:commit） | Verifier 1 | 示せる（switch は衝突しない変更を持ったまま通る） | 5（手順の文の事実） | 直す（注記を release:commit の行へ移す） |
| V1-A | 手元の git が `commit.gpgsign=true` で署名に失敗する設定だと、smoke:git（verify）の一時のリポジトリの commit が落ちる | Verifier 1 | 示せる（`GIT_CONFIG_*` で gpgsign と `/usr/bin/false`） | 無し（6 は CI。CI には無い設定） | 残課題 |
| V1-C2 | node_modules が symlink の作業ツリーでは、引数なしの smoke:git が `ERR_FS_EISDIR` の生のスタックで落ちる | Verifier 1 | 示せる（Verifier の clone） | 無し（worktree の node_modules は実体。CI も実体） | 残課題 |
| CR1-4 | `git archive \| tar -x` の終了コードは tar だけで、archive の失敗が SmokeError でない ENOENT で落ちる（赤にはなる） | /code-review 1 | 示せない（object の欠けたリポジトリが要る） | 無し | 残課題 |
| V1-12 | 受入基準 3 は「振る舞いを変えない」に近いが差分テストが `なし`（Verifier は反証としない参考） | Verifier 1 | 示せない | 無し | 残課題（main の prepare・build・files・bin は不変で、経路 (a)〜(c) は実機確認） |
| CR1-5 | Q-D-001 の推奨の理由「npm の版の挙動に依らない」は、A の実装が pacote の 6 項目に依るので事実と食い違う | /code-review 1（遅れて届いた分） | 示せない（今の npm では動く。将来の npm の変更の形） | 無し（7 は表の形と仕様の文を変えないこと） | 残課題（#45 のコメントと PR コメントで「npm の下ごしらえの条件には依る。smoke:git が CI で毎回見る」と補う。表の行は req-loop で直す） |
| CR1-6 | pacote は `workspaces` があっても下ごしらえを走らせるが、一覧・release-commit・検査 2 は見ない | /code-review 1（遅れて届いた分） | 示せない（今の package.json に workspaces は無い） | 無し | 残課題 |
| CR1-7 | タグの commit の上では `verify` が `Missing script: build` で回らない | /code-review 1（遅れて届いた分） | 示せる（タグを checkout して `npm run verify`） | 無し（タグの commit は配る物で、開発の場所ではない） | 残課題 |

### 2 パス目の採否の表

| # | 指摘 | 出所 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- | --- |
| CR2-1 | `--ignored` は tsc が読まない無視ファイル（`src/.DS_Store`）でも止め、文言も「commit していない変更」と誤って伝える | /code-review 2 | 示せる（`.DS_Store` を置くと 1） | 無し（止まる側。dist/ の鮮度を破らない） | 残課題 |
| CR2-2 | `workspaces` でも下ごしらえが走る（CR1-6 と同じ） | /code-review 2 | 示せない | 無し | 残課題 |
| CR2-3 | 一時のリポジトリの `git commit` が手元の global の `core.hooksPath` の pre-commit を走らせ、落ちれば verify が赤（V1-A と同じ型） | /code-review 2 | 示せない（この手元・CI に hooksPath は無い） | 無し | 残課題 |
| CR2-4 | release-commit の SHA を取る正規表現が 40 桁だけで、sha256 のリポジトリでは赤 | /code-review 2 | 示せない（sha256 のリポジトリを使っていない） | 無し | 残課題 |

## 手順 8 の記録

- 振り分け（`references/found-lines.md`。3 つのどれにも当たらなければ記録だけ。迷ったら記録だけ）:

| 行 | 出所 | 実物で失敗を示せるか | 振り分け |
| --- | --- | --- | --- |
| CR1-2 dev-loop.md の文が必要条件だけ | #40 /code-review 1 パス目 | 示せない | 記録だけ（文言） |
| V1-A 署名に失敗する gpgsign の手元で smoke:git が赤 | #40 Verifier 1 パス目 | 示せる（設定を作れば） | 記録だけ（署名の道具が壊れた手元はまれ。CI に無い） |
| V1-C2 node_modules が symlink だと smoke:git が生のスタック | #40 Verifier 1 パス目 | 示せる（symlink にすれば） | 記録だけ（ふつうの `npm ci` は実体） |
| CR1-4 git archive の失敗が隠れる | #40 /code-review 1 パス目 | 示せない | 記録だけ（赤にはなる。文言） |
| CR1-5 Q-D-001 の理由「npm の版に依らない」 | #40 /code-review 1 パス目 | 示せない | 記録だけ（文言。PR と #45 のコメントで補った。表の文は req-loop） |
| CR1-6・CR2-2 workspaces でも下ごしらえが走る | #40 /code-review 1・2 パス目 | 示せない | 記録だけ |
| CR1-7 タグの commit の上で verify が回らない | #40 /code-review 1 パス目 | 示せる | 記録だけ（タグの上で開発しない） |
| CR2-1 無視している `src/.DS_Store` でも release-commit が止まる | #40 /code-review 2 パス目 | 示せる | 記録だけ（止まる側。出力に `!! src/.DS_Store` と名指すので消せば通る） |
| CR2-3 global の hooksPath で smoke:git が赤 | #40 /code-review 2 パス目 | 示せない | 記録だけ |
| CR2-4 sha256 のリポジトリで smoke:git が赤 | #40 /code-review 2 パス目 | 示せない | 記録だけ |
| V1-12 差分テストが `なし` | #40 Verifier 1 パス目 | 示せない | 捨てる（Verifier 自身が反証としない。経路 (a)〜(c) を実機で見た） |

- 切り分けの層: 学びあり——#40 は #28 の周で見つかった課題で、#45 の決めた値（prepare で飛ばす）が実機で効かなかった。戻し先: 親 Issue の書き方（推奨で決めた値に、実現の手段まで書くと、実機で外れたときに確認の Issue とずれる）——cruise の親に報告で返す（この周では親 Issue を直さない）
- 焼き戻し: `CLAUDE.md` の「リリースの手順」（この PR の中）
- この周の起票: 0 件（確認の Issue は親が立てた #45。周の途中の課題で直すに当たる行は無い）
- 効いた行: R-04
- 効いた行: R-02
- 効いた行: V-05
- 効いた行: V-03
- 効いた行: V-12


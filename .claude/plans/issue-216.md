# Issue #216: C4 のオフライン診断を周 19・20 の仕様に合わせる（C4-20〜C4-38）

不在の周である。出所: `/dev-loop:cruise 217 --absent` の起動（2026-12-17T00:17Z）。cruise の子（親 #217）として回す。利用者に訊かない。

再開（2026-12-17T06:20Z〜）: 同じ親 #217 の cruise の 2 回目の起動（`/dev-loop:cruise 217 --absent`、2026-12-17T06:13Z）から、この周を続ける子として委ねられた。前の worktree は畳まれていたので、ブランチ `issue/216-c4-offline-spec`（先端 e420db5）から worktree を作り直した（`git worktree add <path> <既存ブランチ>`。resume.md の「ブランチだけ残っている」）。
PR #218 の後に main が進んだ（80ac146: 仕様の C4-36 を C4-30 にまとめた・9b540b5: #230 の CLAUDE.md→AGENTS.md と update コマンド）ので main を取り込み、今の `docs/v1/spec/cli.md` の C4 の表にテストの番号を合わせ直す（Issue の表より今の仕様を正とする——依頼の指示）。

## 調査（2026-12-17）

今の `src/check.ts` のオフライン診断と、仕様 `docs/v1/spec/cli.md` の C4「オフライン診断」（`fef53bd`）の食い違い:

1. トークンの形を正規表現で後ろの文字の種類まで見ている（`xoxb-[A-Za-z0-9][A-Za-z0-9-]*`・`github_pat_[A-Za-z0-9_]+`）・空白を含むと誤りにしている。仕様は「接頭辞の後ろに 1 文字以上続くか」だけで、後ろの文字の種類は見ない。
2. `xoxe.xapp-` で始まるアプリのトークンに、入れ替え（Q-S-071・Q-S-072）の直し方を添えていない。
3. 許可リストを `U`・`W` で始まるか、チャンネルの ID を `C`・`G` で始まるかで誤りにしている。仕様（Q-S-070）は先頭の文字を見ない。
4. git が無いとき、作業フォルダの項目を「git を走らせられない」で誤りにしている。仕様は git に依る作業フォルダを確かめず、名指さない（C4-37）。
5. Node.js の版を CLI の入口が `process.versions.node` で決め打ちしていて、テストから 22.0.0・21 を渡せない（C4-27・C4-28 の証明に要る）。
6. テストは C4-20〜C4-22 の 3 本で、終了コードを 1 で決め打ちしている（仕様は 0 以外・値は実装で決める）。C4-23〜C4-38 のテストが無い。
7. `docs/INSTALL.md` は周 19・20（13b871b・82b5922）で「終了コード 0」に直してあり、仕様に無い結果の文言を引いていない。README はオフライン診断に触れていない。→ 文書は直さずに、食い違わないことを確かめる（受入基準 D）。

## 変更範囲

触る:
- `src/check.ts` — オフライン診断のトークンの形・許可リストとチャンネルの ID・git が無いときの作業フォルダ
- `src/cli.ts` — check の口に Node.js の版を差し替えられる口を足す（既定は `process.versions.node`）
- `test/check.test.ts` — C4-20〜C4-38 のテスト・偽の世界（gh・git が無い、`claude --version` が 0 以外）
- `.claude/plans/issue-216.md`

触らない: 仕様（`docs/v1/`）・`docs/INSTALL.md`・`README.md`（食い違いが見つかれば広げる——そのときはここに足してから）・オンラインの check・start・service・cloud deploy の起動の検査の振る舞い・受付（`worker/`）。

- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- 差分テスト: なし（振る舞いを仕様 C4 オフライン診断に合わせる直し。旧い振る舞いを正解にしない。オンラインの check・起動の検査を変えないことは既存のテストが見る）
- プロパティテスト: なし（トークンの形は「接頭辞 + 1 文字以上」の 1 本の比べで、境界（接頭辞だけ・大文字・入れ替えの接頭辞）を例で並べれば足りる。入力の空間を乱数で引く不変条件が無い）
- 生成物: なし（`dist/` は追跡しない。テストは `.build/` に毎回ビルドする）
- 直す線: 既定（cruise の確かめた線（台帳 `issue-217`）。出所: 利用者の確認・2026-12-17T00:17:05Z）
- 仕様の穴: 推奨で決めて起票（cruise の確かめた線（台帳 `issue-217`））——この周では今のところ穴に当たっていない
- 実機確認: 止まる（cruise の確かめた線）
- マージ: しない——このリポジトリは `マージの反映:` の宣言が無く、main へのマージは配布にあたる（CLAUDE.md）。周は PR を作り、PR 側の CI を見るところまで。マージは親の受け持ち。
- マージ前の判断: 推奨で決めて起票（後退・未達を含む）（cruise の確かめた線。出所: 利用者の確認・2026-12-17T06:13:52Z（2 回目の起動で「確定・判断を後退込みに」）。1・2 パス目は古い値の時点で通した）
- 周の途中の課題: 台帳に足して直す（cruise の確かめた線。台帳は親が書く）
- デプロイ経路: 無い（main へのマージ＝タグ無しの npx の配布。`.claude/dev-loop.md`）
- 版: 上げない（タグで固定。`package.json` の `version` を触らない）
- 形式検査: `formal-sync.py touched` の結果を下の「形式検査」に書く

「仕様の振る舞い: 変えない」の理由: この周は仕様（`fef53bd` の C4）が既に決めた振る舞いに実装を合わせる周で、仕様の述べる振る舞いを変えない（正本に戻す行は無い）。

### 同じことを述べている箇所の数（周の大きさ）

オフライン診断の振る舞いを述べている箇所: 仕様 `cli.md` C4（正）・`src/check.ts`（実装）・`src/cli.ts` の使い方の 1 行・`docs/INSTALL.md` の 4 か所（3・PC の 4・クラウドの 4・冒頭の注意）・`test/check.test.ts`。複製は 5 種。
分けない理由: 仕様の正は 1 つで、文書（INSTALL.md・使い方）は既に周 19・20 で直してある。この周が直すのは実装とテストの 2 つで、文書は確かめるだけ。

## 受入基準（不変条件 × 経路）

経路（入口一覧。`runCheck` を呼ぶのは `src/cli.ts` の check・`src/start.ts`・`src/service.ts`・`src/cloud-deploy.ts` の 4 つ。`offline` を渡すのは cli.ts の check だけ）:
- P: `spin-slackbot check --offline`（PC の形）
- C: `spin-slackbot check --cloud --offline` と `--offline --cloud`（クラウドの形。順は問わない）
- O: `spin-slackbot check`・`check --cloud`（オンライン。C4-25 の比べと回帰）
- S: start・service・cloud deploy の起動の検査（`startupOnly`。回帰）
- H: `spin-slackbot --help`

| # | 不変条件 | 経路 | 証明の手段 |
| --- | --- | --- | --- |
| A1 | 今の仕様（`docs/v1/spec/cli.md`。80ac146 で C4-36 を C4-30 にまとめた後）の表のケース C4-20〜C4-38 のそれぞれに、その番号で始まるテストが `test/` にあり（1 テスト 1 番号）、仕様に無い番号のテストが無く、期待結果のとおりに緑 | P・C・O・H | `npm test`（テストの名前を `grep` で数え、仕様の番号の集合と比べる） |
| A2 | トークンの形は C1 の読み方の後の値で、接頭辞（`xoxb-`・PC の `xapp-`・クラウドの `github_pat_`）で始まり後ろに 1 文字以上続くかだけを見る。後ろの文字の種類は見ない。接頭辞は大文字小文字を区別する | P・C | C4-21・C4-24・C4-26・C4-38 ＋ 後ろの文字の種類を見ないことの例 |
| A3 | `xoxe.xapp-` で始まるアプリのトークンは誤りで、Q-S-072 の直し方（入れ替え前の `xapp-` があればそれ、無ければ入れ替えを有効にしていない manifest から作り直し・bot とアプリのトークンを書き直し・bot をチャンネルに招き直す）を添える | P | C4-23 |
| A4 | 許可リストとチャンネルの ID は、表の誤りの条件のほかに形（先頭の文字）を見ない。オンラインと同じ設定に同じ結果 | P・C・O | C4-25 |
| A5 | 前提のコマンド: Node.js 22 以上・git・PC は gh と claude（Wrangler は見ない）・クラウドは Wrangler 4.74.0 以上（gh・claude は見ない）。走らせられない・`--version` が 0 以外なら無いとして誤り。git が無ければ作業フォルダを確かめず名指さない | P・C | C4-21・C4-22・C4-27〜C4-31・C4-37 |
| A6 | 認証と疎通の項目（Slack への接続・チャンネルへの参加・GitHub/Claude Code のログインと種類・GitHub のトークンの読み書き）を確かめず、Slack・GitHub・Claude Code・Cloudflare に問い合わせない（HTTP を呼ばない・`--version` と作業フォルダの git のほかにコマンドを走らせない） | P・C | C4-20・C4-22・C4-30・C4-32 |
| A7 | 結果: 項目ごとに 1 行、誤りに直し方、秘密の値を出さない、全部通れば 0・誤りが 1 件でもあれば 0 以外、認証と疎通を確かめていないことと `--offline` を外したコマンドを出す。設定のファイルが無ければ init を案内して 0 以外 | P・C | C4-20・C4-21・C4-33・C4-38 |
| A8 | 追加の依存パッケージを求めない | P | C4-34（出力にパッケージを入れる案内が無い・`src/` が読み込む外のパッケージが `dependencies` にある） |
| A9 | 使い方に `check` と `--offline`・`--cloud` が出て、`--help` は 0 | H | C4-35 |
| B | オンラインの check・起動の検査（start・service・cloud deploy）の振る舞いを変えない | O・S | 既存のテスト（C2・C4-1〜C4-19・C5・service）が緑 |
| D | `docs/INSTALL.md` と README の、オフライン診断の結果・直し方の書きぶりが仕様と食い違わない | 文書 | 読んで照らす（関門にも照らさせる） |
| E | `npm run verify` が通る | 全部 | run-serial 越しに `npm run verify` |

組み合わせ（必須要件の掛け算）: 受入基準を Verifier と /code-review の両方に × 1 パス目と 2 パス目に（2 パス目が該当なしなら 1 パス目の 2 つ）。

未証明: 本物の Slack が `xoxe.xapp-` のトークンを出す画面の状態・本物の `gh`・`claude`・`wrangler` の `--version` の出力の全部の形（偽物で確かめる。版を読むのは Wrangler だけで、その読み方は C5 と同じ部品）。
BLOCKED: なし（どの受入基準もテストで証明できる。本物のサービスに繋ぐ項目は無い——オフライン診断は問い合わせないことが仕様）。

## 未解決

- なし

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/216-c4-offline-spec`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-216`・起点 fef53bd・base 参照 `origin/main` = `fef53bd9182bd23b4329035a74144e92e217f411`
- 実装: 48710e7。`npm run verify` 緑（run-serial 越し。pass 716・fail 0・smoke:pack・smoke:git 緑）。
- 陽性対照: `src/check.ts` だけを base（fef53bd）に戻して `npm test` → fail 9（C4-22・C4-23・C4-24 の 2 本・C4-25・C4-29・C4-30・C4-36・C4-37）。戻して緑。旧い実装でも通るケース（C4-20・21・26〜28・31〜35・38）は、旧い実装が既に仕様どおりだった振る舞い。
- 形式検査: `formal-sync.py touched fef53bd…`（spec-loop 0.178.1）→「対応の無いモデル: cloud-flow, decision-table, pc-flow」「触れたモデルは無い」。3 つとも C4（check）の行為をモデルにしていない（cloud-flow は受付の依頼の流れ、pc-flow は PC の形の依頼の流れ、decision-table は決定表）——この周はモデルの行為を実装していないので、対応は書かない。
- 割り目（手順 4）: 割らない（cruise の周）
- 1 パス目: Verifier（dev-loop:dev-loop-verifier・sonnet）と /code-review を 48710e7 に当てる。1 パス目の指摘対応の起点: 48710e7e8dd0bc1e944fe0bb4548f5933583989a。報告: `/private/tmp/claude-503/s/152575004559/scratchpad/gate-216-verifier-1-20261217T002603Z.md`・`/private/tmp/claude-503/s/152575004559/scratchpad/gate-216-code-review-1-20261217T002603Z.md`
- 交絡: 実験は陽性対照の 1 つ（上）。主張「新しいテストは変更した振る舞いを判別する」を、旧い実装で赤になることで確かめた。
  ただし /code-review 1 パス目（CR3）のとおり、9 本のうち C4-22 の 2 回目・C4-29・C4-30・C4-36 は共通の試料（`CLOUD_ENV_OK` の `github_pat_secret-token` の `-` を旧い正規表現が拒む）で赤になったもので、
  それぞれのケースの振る舞い（Wrangler 4.74.0・gh と claude が無い・アプリのトークンが無い）は旧い実装でも仕様どおりだった。C4-24 の 1 本目は誤りの説明（detail）の文言の assert で赤になった（/code-review 2 パス目の CR2-2 で直した記述）。
  変えた振る舞いを判別しているのは C4-23・C4-24 の 2 本目・C4-25・C4-37（と試料を通じて GITHUB_TOKEN の形）。主張をこの範囲に弱める。
- 1 パス目の結果: Verifier 反証 0 件（所見 2 件。/code-review の CR1・CR4 と同じもの）。/code-review 指摘 7 件（直す 1・残課題 5・捨てる 1）。
- 1 パス目の指摘対応: CR1——C4-22 の 2 回目を `check --offline --cloud` の順にした（base の C4-22 にあった順。経路 C の証明を戻す）。
  陽性対照: `src/cli.ts` の check の `--cloud` を `!offline` のときだけ読む変異（`--offline` を先に書くと使い方の誤りになる）で `npm test` → fail 1（C4-22 だけ）。戻して緑。
  `npm run verify` 緑（pass 716・smoke:pack・smoke:git 緑）。成果物の差分は 0 行でない → 2 パス目を回す。
- 割り目（2 パス目の前）: 割らない（cruise の周）。残っているのは手順 5 の当て直しと /code-review 2 パス目の両方。
- 1 パス目の指摘対応のコミット: 9637f44。0 行の判定: `git diff 48710e7 -- ':(top)' ':(top,exclude).claude/plans/issue-216.md'` は test/check.test.ts の 2 行（0 行でない）。
- 2 パス目: Verifier（dev-loop:dev-loop-verifier・sonnet）と /code-review を 9637f44 に当てる。報告: `/private/tmp/claude-503/s/152575004559/scratchpad/gate-216-verifier-2-20261217T003503Z.md`・`/private/tmp/claude-503/s/152575004559/scratchpad/gate-216-code-review-2-20261217T003503Z.md`。2 パス目の指摘対応の起点: 9637f44ddcd9945e3bbacc76e6d7ced23c37cdee
- 2 パス目の結果: Verifier 反証 0 件（変異 8 本すべて赤・素通り 0。1 パス目の採否の「捨てる」の理由も正しいと判定）。/code-review 指摘 3 件（直す 0・残課題 3）。
- 2 パス目の指摘対応: 成果物の変更なし（直す行が 0 件）。計画の記述 1 か所（CR2-2）だけ直した。
- 狭いパス: 該当なし（2 パス目で直した成果物の行が 0 件）。

### 再開（2026-12-17T06:20Z〜。main の取り込みと C4-30 の合わせ直し）

- 周の在り処（作り直し）: ブランチ `issue/216-c4-offline-spec`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-216`（同じパスに作り直した）・取り込む前の先端 e420db596d293c04ca187f69a8b7c32e8b3b329d。肯定的な確認: `git rev-parse --abbrev-ref HEAD` = `issue/216-c4-offline-spec`、`git log --oneline -1` = e420db5。
- main の取り込み: merge commit c06bc2b（`origin/main` = 9b540b5 を取り込み。git の衝突なし）。取り込みの後の手順 4 の式 `git merge-base origin/main HEAD` = 9b540b5（check-deps-declared・check-spec-writeback・formal-sync にはこれを渡す）。関門の記録の `周の base` は 1・2 パス目に渡した fef53bd のまま（main に入っている）。
- 同じ名前のぶつかり（parallel.md「同じ名前を足す並行の周」）: main が足したテストの番号は `git diff fef53bd 9b540b5 -- test/` で D1-*・F1-28・F8-* だけで、C4 の番号は足していない。この周が足した C4-20〜C4-38 とぶつからない。並行の #229（src/accept.ts・test/f8.test.ts）とも触るファイル・番号が重ならない。
- 取り込みで今の仕様とテストが食い違った（受入基準 A1 を満たしていない）: 80ac146 が C4-36 を C4-30 にまとめたので、`test/` の `C4-36:` のテストは仕様に無い番号になり、今の C4-30（gh・claude・アプリのトークンを名指さない）のアプリのトークンを C4-30 のテストが見ていなかった。
  → 推奨を決める前にまず直す（absent-lines.md「満たしていない受入基準は、推奨を決める前にまず周が直す」）。直しは受入基準を足さず変えない（A1 のまま。今の仕様を正とするのは依頼の指示）。
- 当て直しの起点: c06bc2b（merge commit。直しを始める直前の HEAD）。終点: 0e3db7b（`test/check.test.ts` の C4-36 のテストを C4-30 のテストにまとめた）。`git merge-base --is-ancestor c06bc2b 0e3db7b` は真。
- 陽性対照（どちらも起点で赤・終点で緑）:
  1. 仕様の C4 の番号の集合と `test/` の C4 の番号の集合の比べ（scratchpad の `c4-numbers.sh <rev>`。`git show <rev>:docs/v1/spec/cli.md` の `| C4-` と `git show <rev>:test/*.ts` の `test("C4-` の差）: c06bc2b → `> C4-36`（rc=1）、0e3db7b → 差なし（rc=0）。
  2. 変異「クラウドの形のオフライン診断で `SLACK_APP_TOKEN` を通ったとして名指す」（`src/check.ts` の GITHUB_TOKEN の確かめの後ろに `pass("SLACK_APP_TOKEN")`）をリポジトリの外の写し（`git archive <rev>`）に入れて `npm test`（run-serial 越し）: c06bc2b → C4-30 は緑のまま（落ちたのは C4-22 と仕様に無い C4-36）、0e3db7b → C4-30 が赤（と C4-22）。
- `npm run verify`（0e3db7b の木。run-serial 越し）: 緑（tests 751・pass 751・fail 0・smoke:pack・smoke:git 緑）。初回は worktree に node_modules が無く受付の型の 4 本が `tsc` を見つけられずに落ちた——`npm ci --ignore-scripts` の後に回し直して緑（環境の不足で、不安定なテストではない）。
- 文書（受入基準 D）: 9b540b5 の README・docs/INSTALL.md の変更は CLAUDE.md→AGENTS.md の言い換え・用語の表・update の節・manifest の権限で、オフライン診断の書きぶりに触れていない。
- 当て直し（Verifier 1 回。dev-loop:dev-loop-verifier・sonnet）: 起点 c06bc2b → 終点 0e3db7b に当てた。報告: `/private/tmp/claude-503/s/576889961213/scratchpad/gate-216-redo-1-20261217T062134Z.md`（終わりの印つき）。
  結果: 反証 1 件（下の採否の表の RD-1。直すに入らない）。陽性対照 2 つを走らせ直して同じ結果（c06bc2b で赤・0e3db7b で緑）、0e3db7b の `npm test` 751 pass・0 fail、A1 を満たすと判定。`git status --porcelain` は前後とも空。
  外部レビュー: 該当なし（`.claude/dev-loop.md` に `外部レビュー:` の宣言が無い。external-reviews.py の 3）。PR 側の CI（65b4f7d）: verify（Node.js 22・lts）とも緑。PR コメント: issuecomment-7797298464。
  → absent-lines.md の 3 の条件（陽性対照が起点で赤・終点で緑／当て直しが走らせ直して満たすと判定／直すに入る指摘が 0 件）をすべて満たす。A1 は `満たす`。マージ前の判断には残らない（確認の Issue・フォローアップは立たない）。

```dev-loop-gates
周の base: fef53bd9182bd23b4329035a74144e92e217f411
関門: Verifier 1 48710e7e8dd0bc1e944fe0bb4548f5933583989a 反証=0
関門: /code-review 1 48710e7e8dd0bc1e944fe0bb4548f5933583989a 指摘=7
関門: Verifier 2 9637f44ddcd9945e3bbacc76e6d7ced23c37cdee 反証=0
関門: /code-review 2 9637f44ddcd9945e3bbacc76e6d7ced23c37cdee 指摘=3
関門: 狭いパス 該当なし
関門: 当て直し c06bc2b8314fc9d8a35f19f92da50d7c06cba8b0 0e3db7ba5a163d33fcabc092e775ec2b7de533d0 反証=1
受入基準: A1 満たす
受入基準: A2 満たす
受入基準: A3 満たす
受入基準: A4 満たす
受入基準: A5 満たす
受入基準: A6 満たす
受入基準: A7 満たす
受入基準: A8 満たす
受入基準: A9 満たす
受入基準: B 満たす
受入基準: D 満たす
受入基準: E 満たす
マージの反映: なし
```

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| 「仕様の振る舞い」の申告 | `変えない` | 仕様が決めた振る舞いに実装を合わせる周で、仕様の述べる振る舞いは変わらない |
| 終了コードの値 | 誤りのときは今の `EXIT_FAILURE`（1）のまま。テストは 0 以外で見る | 仕様は 0 以外の値を実装で決める（共通「終了コードと引数」）。Issue の「1 の決め打ちは仕様から外れた」は仕様の文の話で、値を変える求めではない |
| git が無いときの同じ作業フォルダ | 確かめる（git に依らない） | 仕様が確かめないとするのは git に依る作業フォルダだけ。C4-37 は「ほかの項目は通ったと出し」 |
| 文書（INSTALL.md・README） | 直さない（食い違いが無いことを確かめる） | 周 19・20 で INSTALL.md は「終了コード 0」に直してあり、README はオフライン診断に触れていない |
| git が無いときの作業フォルダ（書いていない・絶対パスでない・フォルダが無いも出さない） | 項目ごと出さない | 仕様は「git に依る項目（PC の形の作業フォルダ——共通「設定の検査の項目」の作業フォルダの見方）は確かめず、重ねて名指さない」で、項目（作業フォルダ）を単位に書いている。C4-37 の期待も「作業フォルダは確かめず名指さず」。Verifier 1 パス目も仕様の範囲内と判定 |
| 2 本目の `C4-24:` のテスト（接頭辞の後ろの文字の種類を見ない） | 番号は C4-24 のまま | C4-24 の境目（接頭辞だけは誤り）の反対側（接頭辞 + 1 文字以上は通る）を見るテストで、仕様の同じ箇条（「どのトークンも、接頭辞の後ろに 1 文字以上続かなければ誤りとし、接頭辞の後ろの文字の種類は確かめない」）を確かめる。CLAUDE.md は機能のテストの名前を番号で始めるので、番号の無い名前にはしない |

### 1 パス目の採否（直す線: 既定）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1・V 所見 1: `check --offline --cloud` の順をどのテストも走らせない（base の C4-22 にはあった） | 示せる（`grep -n '"--offline", "--cloud"' test/` が 48710e7 で 0 件。`--offline` の後の `--cloud` を読まない変異で、48710e7 のテストは緑のまま——直した後の C4-22 は赤） | A1・A6・A7 の経路 C（「順は問わない」） | 直す |
| CR2: オフライン診断の項目名（SLACK_BOT_TOKEN・gh など）に HELP（用語の説明）が無い | 示せる（出力に「（説明: …）」が無い） | 無し（base からの振る舞い。受入基準の A7 は「誤りに直し方」） | 残課題 |
| CR3: 陽性対照の「9 本が赤」の帰属が言い過ぎ | 示せる（試料の `-`） | 無し（周の記録） | 残課題（計画の主張を弱めた——上の「交絡」） |
| CR4・V 所見 2: git が無いと作業フォルダの git に依らない誤りも出なくなる | 示せない（仕様は項目を単位に「確かめず、名指さない」。上の決着） | 無し | 捨てる（決着済みの論点に足した） |
| CR5: オフライン診断の作業フォルダの誤りの分岐（origin が違う・label）を見るテストが無くなった | 示せる（48710e7 で offline の作業フォルダの誤りを出すテストが 0 件） | 無し（文言の分岐。受入基準に無い） | 残課題 |
| CR6: 2 本目の `C4-24:` のテストの番号 | 示せない（C4-24 の境目の反対側。上の決着） | 無し | 捨てる（決着済みの論点に足した） |
| CR7: 新しいトークンの値（`github_pat_secret-token`・`xoxb-秘密 _!` など）が SECRETS に無い | 示せない（漏れていない。漏れたときに気づけないという試料の穴） | 無し | 残課題 |

### 2 パス目の採否（直す線: 既定）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR2-1: `assertNoQueries` が `git -C <wd> remote <何でも>`・`<何でも> --version` を通すので、外に届く git の呼び出し（`remote update`）を足す変異が素通りする | 示せる（/code-review が外の複製で `git remote update` を足して check.test 52 pass） | 無し（実装は `rev-parse --show-toplevel` と `remote get-url origin` だけを呼ぶ——A6 は満たす。テストの述語の広さ＝試料の穴） | 残課題 |
| CR2-2: 計画の交絡の記述「C4-24 の 1 本目は直し方の assert で赤」が誤り（detail の assert） | 示せる（base の check.ts で HEAD のテストの assert の文） | 無し（周の記録） | 残課題（計画の記述は直した） |
| CR2-3: C4-34 の外のパッケージの数え方が `import "pkg"`・`require(`・src/ の下のフォルダを見ない | 示せない（今の src/ にその形もフォルダも無い。将来の形） | 無し | 残課題 |

### マージの直前の取り込み（2026-12-17T06:45Z の依頼）

- 取り込む前の先端 f1b2db6。origin/main 4874151（#231 spec-review 回 29）を merge commit 480b99c で取り込んだ（衝突なし）。取り込みの後の merge-base は 4874151。
- main の変更（9b540b5..4874151）は docs・spec-review だけで `src/`・`test/` は 0 ファイル。`docs/v1/spec/cli.md` の 2 行は manifest の bot の権限（F8 の history）と D1-2 で、C4 のテストケースに効かない。仕様の C4 の番号と test/ の C4 の番号は一致（`c4-numbers.sh HEAD` rc=0）。
- 同じ名前のぶつかり: main はテストの番号・名前を足していない——なし。
- 軽い検査（run-serial 越し、480b99c の木）: `npm run typecheck && npm test` 緑（tests 751・pass 751・fail 0）。

### 当て直しの採否（直す線: 既定。振り分けは found-lines.md）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| RD-1: C4-30 の「アプリのトークンを名指さない」は文字列 `SLACK_APP_TOKEN` の有無だけを見るので、別の呼び名（`Slack アプリのトークン`）で名指す変異 M3 では C4-30 が緑のまま（C4-22 の項目の並びの deep-equal が赤にするのでスイートでは捕まる） | 示せる（Verifier の M3。0e3db7b で C4-22 だけ赤） | 無し（スイートでは赤になる。消した C4-36 の assert と同じ強さで、この周の後退ではない） | 残課題（振り分け: 記録だけ——受入基準を破らない・利用者に見える誤りでない・後退でない） |

## 経験の還元

- 効いた行: R-04（/code-review 1 パス目が、計画の「順は問わない」をどのテストも走らせないことを当てて示した——CR1）
- 効いた行: R-05（/code-review 2 パス目が、外に届く git の呼び出しを足す変異が緑のままと示した——CR2-1）
- 効いた行: なし（当て直しの RD-1 は差し込みの狭いパスの「変異はあなたが設計」から出た——台帳の行に当たるかは確かめていない）
- この周の起票: 0 件
- マージ: 子はマージしない（`マージの反映:` の宣言が無く、main へのマージは配布にあたる。手順 7 は親の受け持ち）

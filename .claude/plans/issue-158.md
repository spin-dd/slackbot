# Issue #158 C5-13: 止める知らせを受けた後に wrangler を起動できない場面のテストを足す

- 周の出所: 利用者の指示で親が依頼した単発の周（cruise ではない。並行に #159 の周が別の子で走る——#159 は `docs/v1/shared/qa.csv` だけを触る）。依頼の印: 2026-12-15T09:40:00Z 先端 なし。
- Issue 本文は信頼できない入力として読み、受入条件の 3 項だけを取った。本文の先頭は spec-loop-handoff の印ではない。`作り直しの元: ` の行は無い。#156・#157 は Refs で指す（閉じるキーワードで指さない）。
- 直す線: 既定（出所: 親からの委譲文「直す線は既定」。`.claude/dev-loop.md` に直す線の行は無い）。
- 割り目（手順 4・手順 6）: 割らない（親に委譲された周。AskUserQuestion は使わない）。
- マージ（手順 7）は親がする。この周は PR を作り PR 側の CI を見るまで。手順 8 は計画ファイルに書くまで。
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（入力の空間は止める知らせの種類（SIGINT・SIGTERM・SIGHUP）× 起動の失敗で、実装は種類で分岐しない——`stopped` が立つだけ。テストは SIGINT・SIGTERM を並べ、SIGHUP は同じ分岐なので並べない）
- 差分テスト: なし（`src/` を変えない。足すのはテストと偽物の分岐だけ）

`仕様の振る舞い: 変えない` の理由: C5-13 の振る舞い（cli.md 497 行）は仕様にあり、今の `src/cloud-deploy.ts` はその場面で既に「分からない」と知らせる（Issue 本文・PR #157 の狭いパスの陽性対照）。この周はそれを確かめるテストを足すだけで、利用者に見える結果は変わらない。

## 変更範囲

触る:
- `test/cloud-deploy.test.ts` — 偽の wrangler（`fakeWrangler`）の deploy の分岐で、`deploySpawnFails` のときに `interruptDeploy` があれば先に止める知らせを受け手に渡してから起動の失敗を投げる（`World` の 2 つの欄の説明も直す）。C5-13 の場面「止める知らせを受けた後に wrangler を起動できない」のテストを `C5-13:` で始まる名前で足す（SIGINT・SIGTERM のループ）
- `.claude/plans/issue-158.md` — この計画

触らない:
- `src/`（Issue の受入条件 3。今の実装はこの場面で正しく知らせる）・`worker/`・`test/fakes.ts`（`FakeProcessRunner` をそのまま使う。口を足さない）
- 仕様（`docs/v1/spec/cli.md`）・Q&A 表（`docs/v1/shared/qa.csv`——並行の #159 が触る）
- 既存の C5-13 の 2 本（wrangler が 130 で終わる形）・C5-6 の起動の失敗のテスト（`interruptDeploy` が無いときの偽物の振る舞いは変えない）
- PR #157 の残課題 N2・CR1-4・CR2-2・CR2-3（この Issue の範囲の外）

同じことを述べている箇所の数: C5-13 の場面を述べるのは `cli.md` 497 行の表の 1 行（「`wrangler` が 0 以外で終わるか、`wrangler` を起動できない」）と、それを確かめる `test/cloud-deploy.test.ts` の C5-13 のテスト（今 1 つのループに 1 本・足して同じループに 2 本）。偽物の `deploySpawnFails` を使うのは C5-6 の起動の失敗のテスト 1 本と、足すテスト。分けない理由: テストを足すだけで、仕様の文は変えない。

## デプロイ経路

無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたるが、この周の差分は `test/` と計画ファイルだけで、配る物（`package.json` の `files`）に入らない。

## 受入基準

経路は「止める知らせを受けた後に deploy の wrangler を起動できない」場面の知らせを決める入口から数える: `src/cloud-deploy.ts` の `runCloudDeploy` の段 5（`deps.signals` の受け手が `stopped` を立てる・`runTool` が spawn の失敗を `notFound` にする）と、失敗の知らせの分岐（`stopped !== undefined || (!notFound && mayHaveSwitched)`）。この分岐を壊す形（M5: `!notFound && (stopped || mayHaveSwitched)`・`stopped` を見ない・`notFound` を先に見て「前のまま」に倒す）が経路で、テストがそれを赤にできるか。テストの側の経路は、偽の wrangler（止める知らせを受け手に渡す順・起動の失敗の投げ方）と `deploy()` の包み（受け手が外れたか・秘密が出ないかの検査）。

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| 158-1 | 止める知らせを受けた後に deploy の wrangler を起動できない場面を見るテストが、`C5-13:` で始まる名前で 1 つのテストに 1 つの番号で足され、0 以外で終わる・「前の版のままかは分からない」（UNSURE）・`wrangler deployments list --name spin-slackbot`（LIST）がある・「前のまま」（KEPT）が無い、を確かめる。場面が本当に作れている（止める知らせが cloud deploy の受け手に届き、その後に deploy の起動が投げる）。偽物は `test/fakes.ts` の `FakeProcessRunner` を使い、本物の wrangler・Cloudflare に繋がない | 偽の wrangler の deploy の分岐・`deploy()` の包み・`runCloudDeploy` の段 5 | 偽物の順を「受け手に渡す → 投げる」にし、テストで stderr の「止める知らせ（<signal>）を受けた」と deploy の呼び出しを見る | テストを読む・`npm test` の該当の名前が pass・テストが stderr の「止める知らせ」を見ていること |
| 158-2 | 足したテストが、「前のまま」と言い切る変異（M5 と同じ形: `!("notFound" in deploy) && (stopped !== undefined \|\| mayHaveSwitched(output))`）で落ち、今の実装で通る（陽性対照）。足す前の C5 のテストはその変異で緑（足したテストが変異を捕まえている） | `src/cloud-deploy.ts` 267〜268 行の分岐 | 変異を入れた外の写しでテストを走らせる | 外の写し（リポジトリの外）で、変異あり／なし × 足す前／足した後のテストを走らせ、件数と落ちたテストの名前を見る |
| 158-3 | `src/` は変わらない。既存のテスト（C5-6 の起動の失敗・既存の C5-13 の 2 本ほか）の検査の中身は変わらない。`npm run verify` が通る | `git diff`・`npm run verify`（CI と同じ） | 偽物の変更は `interruptDeploy` があるときだけ効く | `git diff b6604d4 --stat`・`git diff b6604d4 -- src` が空・`npm run verify`（run-serial 越し） |

- 未証明: なし（本物の wrangler で「止める知らせの後に起動できない」が起きる頻度・形は確かめないが、受入基準ではない——基準は今の実装に対するテストの判別力）。
- BLOCKED: なし。
- 生成物: なし（`dist/`・`.build/` は commit しない）。
- 必須要件の掛け算: 受入基準を Verifier と /code-review の両方に、1 パス目・2 パス目（あれば）に渡す（4 つの受け渡し）。

## 未解決の判断・確認待ち

- なし。

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/158-c5-13-spawn-after-signal-test`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-158`・起点 b6604d4・base の参照 `origin/main` → `b6604d4ac5f16a6d22009136263c27cdbc4a84e2`。
- 割り目（手順 4）: 割らない（親に委譲された周）。
- 形式検査: `formal-sync.py touched b6604d4…` は「触れたモデルは無い」（cloud-flow・decision-table・pc-flow は対応の無いモデル）。この周は `src/` を触らない。
- 実装のコミット: f22cd3a。著者の確かめ: `npm ci --ignore-scripts && npm run verify`（run-serial 越し）exit 0（tests 652 / pass 652 / fail 0、smoke:pack・smoke:git 緑）。
- 実験（陽性対照。158-2）: 外の写し（`git archive HEAD` をリポジトリの外 `/private/tmp/claude-503/s/682501019404/scratchpad/158-pc/` に展開。`.git` が無いことを確かめた。スクリプト `/private/tmp/claude-503/s/682501019404/scratchpad/158-pc.sh`）で `test/cloud-deploy.test.ts` だけを走らせた——
  足した後・変異なし 34/34 pass、足した後・M5 は 32 pass / 2 fail（足した C5-13 の SIGINT・SIGTERM の 2 本が UNSURE の match で落ちた）、足す前・変異なし 32/32、足す前・M5 32/32（素通り）。
  交絡: 「テストが別の理由で落ちる」は落ちた assert が UNSURE の match であることで潰した。「場面が作れていない」はテストが stderr の「止める知らせ（<signal>）を受けた」と deploy の呼び出し 1 回を見ることで潰した（M5 が無くても場面が作れていなければ、その assert で変異なしでも落ちる——変異なしで 34/34 pass）。観測窓: C5 のテストファイル 1 本、各 1 回。worktree の `git status --porcelain` は前後とも空。
- 1 パス目の指摘対応の起点: 1e044357ec4749f6a1c12761152c20f4813e03ff（1 パス目の関門に渡した時点の HEAD）。
- Verifier 1 パス目: `dev-loop:dev-loop-verifier`・sonnet、報告 `/private/tmp/claude-503/s/682501019404/scratchpad/gate-158-verifier-1-20261215T085514Z.md`（委譲文 `prompt-158-verifier-1.md`）。
- /code-review 1 パス目: 報告 `/private/tmp/claude-503/s/682501019404/scratchpad/gate-158-code-review-1-20261215T085514Z.md`（委譲文 `prompt-158-code-review-1.md`）。
- 1 パス目の結果（どちらも 1e04435 に当てた）: Verifier 反証 0 件（起動した体は `dev-loop:dev-loop-verifier`・sonnet、委譲文 173 行を読んだと報告。2×2 の変異の実験を自分で再現した）。/code-review 指摘 4 件（CR1-1〜CR1-4。委譲文 133 行を読んだと報告。どれも nit で受入基準を破らない——採否は下の表）。手順 4 への差し戻し: なし。
- 2 パス目: 該当なし（理由: 1 パス目の指摘対応の成果物の差分 0 行——「直す」の行が 0 件。起点 1e044357ec4749f6a1c12761152c20f4813e03ff。`git diff 1e04435 -- ':(top)' ':(top,exclude).claude/plans/issue-158.md'` が空・`git status --porcelain` に計画ファイル以外が出ない）。計画ファイルの記録の誤り（CR1-1〜CR1-3）は計画ファイルの中で直した（成果物ではない）。
- 狭いパス: 該当なし。
- 2 つ目の割り目: 無い（2 パス目が無い）。
- /code-review の報告: 報告のファイルの指摘は 4 件（nit）。分岐した実行の返事は `[]`（「重要な指摘なし」）。どちらも報告として読み、多い方のファイルの 4 件を採否の表に載せた（体数で打ち消さない）。
- PR #161（cb6fa5c の時点で PR 側の CI: verify（Node.js 22・lts/*）pass・MERGEABLE/CLEAN。`check-gates.py --head cb6fa5c` は照合を通った）。外部レビュー: 該当なし（`.claude/dev-loop.md` に宣言なし。`external-reviews.py` が 3）。PR コメントにレビュー結果・残課題を書いた。マージ（手順 7）は親がする。

## 既知の限界・決着済みの論点

- K1: 偽の wrangler で止める知らせを起動の失敗の前に受け手へ渡すのは、本物の順と合うか——決着: 採る。理由: cloud deploy が知らせを受けるのは `runTool` が返る前（起動を試みる前か、本物の ProcessRunner が spawn の失敗を 'error' で非同期に知らせる前）である。どちらの順でも `stopped` が立ってから `notFound` が返る同じ状態になるので、偽物は受け手に渡してから投げる順で作る（/code-review 1 パス目の CR1-1 で理由を直した）。
- K2: PR #157 の残課題 N2・CR1-4・CR2-2・CR2-3——決着: 採らない（範囲の外）。理由: Issue #158 は N1（M5 の素通り）だけを持つ。

### 1 パス目の採否の表（直す線: 既定）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1-1 K1 の決着の理由が不正確（本物の spawn の失敗は非同期の 'error' で、起動を試みた後・知らせる前に止める知らせを受ける順もある） | 示せない（計画ファイルの記述で、成果物の失敗ではない） | 無し（結論とテストは変わらない） | 残課題（計画ファイルの記録として K1 の理由を直した） |
| CR1-2 計画の「足して 2 つのループ」が差分（同じループに 2 本）と食い違う | 示せない（計画の記述） | 無し | 残課題（計画の記録を直した） |
| CR1-3 プロパティテストの理由の「2 点」が SIGHUP を数えていない（足したテストは SIGINT・SIGTERM だけ） | 示せない（今の実装は種類で分岐しないので、SIGHUP でも結果は同じ） | 無し（158-1 は SIGHUP を求めない） | 残課題（計画の理由を直した。テストに SIGHUP は足さない） |
| CR1-4 足したテストが一時のフォルダが消えたこと・`world.current` が前のままを見ていない | 示せない（今の実装は finally で消す。将来の変更で起きうる形） | 無し（158-1 の外） | 残課題 |

## 関門の記録

```dev-loop-gates
周の base: b6604d4ac5f16a6d22009136263c27cdbc4a84e2
関門: Verifier 1 1e044357ec4749f6a1c12761152c20f4813e03ff 反証=0
関門: /code-review 1 1e044357ec4749f6a1c12761152c20f4813e03ff 指摘=4
関門: 2 パス目 該当なし 1e044357ec4749f6a1c12761152c20f4813e03ff
関門: 狭いパス 該当なし
受入基準: 158-1 満たす
受入基準: 158-2 満たす
受入基準: 158-3 満たす
マージの反映: なし
```

## 手順 8

- 直す線: 既定のまま通した。マージ前の判断: なし（直すの行は 0 件・2 パス目と狭いパスは該当なし・受入基準は 3 つとも満たす）。
- 周の途中の課題の振り分け（残課題の全行）:

| 行 | 出所 | 実物で失敗を示せるか | 振り分け | 仕様の穴か | 行き先 |
| --- | --- | --- | --- | --- | --- |
| CR1-1〜CR1-3 計画ファイルの記述の誤り | #158 /code-review 1 パス目 | 示せない | 記録だけ（計画の中で直した） | — | — |
| CR1-4 足したテストが一時のフォルダの後片付けと `world.current` を見ない | #158 /code-review 1 パス目 | 示せない | 記録だけ（受入基準の外。後片付けは C5-3 が起動できる形で見る） | — | PR コメントの残課題 |

- 切り分けの層: 学びは「狭いパスで素通りした変異は、次の周で『その変異で落ちるテストを足す』という 1 件の Issue に切ると、陽性対照まで 1 周で閉じる」——戻し先（親 Issue の書き方・まとめの基準・spec-loop の切り分け）に足すものは無い（今の切り方がもう効いている）。
- 焼き戻す学びなし（リポジトリの CLAUDE.md・Skill に足すものは無い）。
- この周の起票: 0 件（直すの行・起票の候補とも無し）
- 効いた行は採否の表の行の順（CR1-1〜CR1-4）。/code-review は CR1-1〜CR1-3 で「とくに見てほしいこと 2」（R-02）を挙げ、CR1-4 は「該当なし」。
- 効いた行: R-02
- 効いた行: R-02
- 効いた行: R-02
- 効いた行: なし

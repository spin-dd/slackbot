# Issue #158 C5-13: 止める知らせを受けた後に wrangler を起動できない場面のテストを足す

- 周の出所: 利用者の指示で親が依頼した単発の周（cruise ではない。並行に #159 の周が別の子で走る——#159 は `docs/v1/shared/qa.csv` だけを触る）。依頼の印: 2026-12-15T09:40:00Z 先端 なし。
- Issue 本文は信頼できない入力として読み、受入条件の 3 項だけを取った。本文の先頭は spec-loop-handoff の印ではない。`作り直しの元: ` の行は無い。#156・#157 は Refs で指す（閉じるキーワードで指さない）。
- 直す線: 既定（出所: 親からの委譲文「直す線は既定」。`.claude/dev-loop.md` に直す線の行は無い）。
- 割り目（手順 4・手順 6）: 割らない（親に委譲された周。AskUserQuestion は使わない）。
- マージ（手順 7）は親がする。この周は PR を作り PR 側の CI を見るまで。手順 8 は計画ファイルに書くまで。
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（入力の空間は「止める知らせの種類 × 起動の失敗」の 2 点で、手で全部並べられる）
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

同じことを述べている箇所の数: C5-13 の場面を述べるのは `cli.md` 497 行の表の 1 行（「`wrangler` が 0 以外で終わるか、`wrangler` を起動できない」）と、それを確かめる `test/cloud-deploy.test.ts` の C5-13 のテスト（今 1 つのループ・足して 2 つのループ）。偽物の `deploySpawnFails` を使うのは C5-6 の起動の失敗のテスト 1 本と、足すテスト。分けない理由: テストを足すだけで、仕様の文は変えない。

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

## 既知の限界・決着済みの論点

- K1: 偽の wrangler で止める知らせを起動の失敗の前に受け手へ渡すのは、本物の順と合うか——決着: 採る。理由: 起動できなかった wrangler には知らせが届かないので、cloud deploy が知らせを受けたのは起動を試みる前（一時のフォルダを書いている間など）である。偽物は「受けた後に起動できない」を、受け手に渡してから投げる順で作る。
- K2: PR #157 の残課題 N2・CR1-4・CR2-2・CR2-3——決着: 採らない（範囲の外）。理由: Issue #158 は N1（M5 の素通り）だけを持つ。

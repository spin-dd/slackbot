# Issue #199: 要約の見え方を本物の Slack で確かめる手動の e2e スクリプト

仕様の振る舞い: 変えない
依存の追加・更新: なし
差分テスト: なし（振る舞いを変えない周ではない——手で走らせる道具を足すだけで、既存のコードの振る舞いに触れない）
プロパティテスト: なし（入力の空間が広い不変条件が無い。確かめる場面は Issue が名指した固定の文）
生成物: `dist/`（スクリプトが読む）は配る物のビルドで、この周は `src/` を変えないので鮮度は変わらない。ほかに生成物なし
直す線: 既定（出所: 手順 3 の回答 2026-12-16）

## 変更範囲

触る:
- `scripts/slack-e2e.mjs` — 手で走らせる e2e のスクリプト（新規。`.claude/plans/check-177-slack.mjs` を元に F3-20 を足して一般化）
- `safety/README.md` — 使い方の節を足す（D1 のテストが見る欄・「**状態: 未実施。**」は変えない）
- `test/slack-e2e.test.ts` — スクリプトが `npm test`・verify・CI から走らないこと・トークンが無いと Slack に繋がずに止まることの歯止め
- `.claude/plans/issue-199.md` — この計画

触らない:
- `src/`・`worker/src/`（要約の逃がし方は変えない）
- `slack-manifest.yml`・`cloud/slack-manifest.yml`（D1-2・D1-11 で権限が決まっている）
- `package.json` の `scripts`・`.github/workflows/ci.yml`（スクリプトを入れない）
- `.claude/plans/check-177-slack.mjs`（メインの作業ツリーの未追跡の作業用の物。この周では消さない）

## 周の在り処

- ブランチ: `issue/199-slack-e2e-script`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-199`
- 起点: 17ee101（start-point `origin/main`）
- 周の base: `origin/main` → 17ee101c85df909cbfd70e618a33e7b729e45ab1
- デプロイの経路: 無い（main へのマージはタグ無しの npx に届くが、`scripts/` は `files` に無いので配る物は変わらない）

## 受入基準（不変条件 × 経路）

| # | 不変条件 | 破りうる経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| 1 | スクリプトが `npm test`・`npm run verify`・CI から走らない（本物の Slack に繋がない） | (a) `scripts/run-tests.mjs` が `test/` の外を拾う (b) `package.json` の `scripts` から呼ばれる (c) `ci.yml` から呼ばれる (d) `test/` のテストが import／実行する (e) スクリプトを `*.test.ts` の名前・`node:test` の読み込みにする (f) `SLACKBOT_NO_REAL=1` の下で手で起こしてしまう | `test/` の外に置き `.mjs`・`node:test` を読まない。`test/slack-e2e.test.ts` が package.json の scripts と ci.yml にスクリプト名が無いことを見る。`SLACKBOT_NO_REAL=1` なら Slack に繋ぐ前に終了コード 2 で止まる | テスト＋verify |
| 2 | 3 つの場面（F3-20・F3-23/#168・#177）と陽性対照を 1 本で流せ、場面ごとに OK・NG と blocks の要点（link の url・見える文字・メンションの要素）を出す | 組を絞る引数で陽性対照が落ちる／観測点（link・メンション・見える文字・太字・コード）ごとの陽性対照が欠ける | 各組に、その組の観測点の陽性対照を持たせ、組で絞っても陽性対照は残る（場面と同じ組に入れる） | 実機（本物の Slack） |
| 3 | 終了コードが NG の数で決まる（NG 0 → 0・NG 1 以上 → 1・設定の不足／API の失敗 → 2） | 陽性対照の NG を数えない／API エラーを NG 0 と読む | 陽性対照も同じ NG に数える。API の失敗は例外で 2 | 実機＋手元（トークン無しで 2） |
| 4 | トークンの値を出力に出さない | エラーの文言・`console.log` の引数・fetch の例外の文言・.env の中身の表示 | トークンは Authorization の見出しにだけ使い、出力には Slack の `error` の文字列だけを出す | 読解＋実機の出力（3 回分）にトークンの値が 0 件（テストはトークンを使う前に止まる経路しか見ないので、この基準の証明にはならない——CR6） |
| 5 | 使い方（ビルドが先に要る・権限 `chat:write` と `channels:history`/`groups:history` をテスト用のアプリにだけ足す・テスト用のチャンネルで走らせる・全員へのメンションが飛びうる）が書いてある | 書いた場所が D1 のテストを壊す／manifest の権限を変える | `safety/README.md` の新しい節と、スクリプトの `--help` に同じことを書く。manifest は触らない | verify（D1 テスト）＋読解 |
| 6 | `npm run verify` と PR 側の CI が通る | — | — | verify＋`gh pr checks` |
| 7 | `dist/result.js` が無いときに分かる文で止まる | ビルドしていない作業ツリーで走らせる | 動的 import の失敗を捕まえ、`npm run build` を案内して 2 | 手元 |

### この環境では証明できないもの（未証明）

- なし（実機確認は利用者の許可を得て本物の Slack で流す）。ただし陽性対照 `<!channel>`（逃がさない形）は送らない——全員への知らせになるので。F3-23 の「全員へのメンションにならない」の陽性対照は bot 自身への参照・このチャンネルの参照で取る（`broadcast` の要素そのものの陽性対照は無い）。

### 必須要件の掛け算

- 受入基準を Verifier と /code-review の両方に、1 パス目・2 パス目（2 パス目が該当なしなら 1 パス目だけ）で渡す。

## 未解決の判断

- なし

## 関門の進捗（再開点）

- 実装: 3056d03（`npm run verify` 緑・694 件）
- 実機確認（本物の Slack・利用者の許可 2026-12-16）: 1 回目 NG=5——(1) 番号の行が見える文字に混ざる観測の誤り（F3-20 の 4 件）、
  (2) 177-3a は素の URL の自動リンク（見える文字＝行き先。#177 の記録と同じ）で、期待 `link: false` が誤り → 期待を「見える文字と違う行き先のリンクが無い」に直し、
  177-2 の陽性対照に同じ観測点を足した。2 回目: 24 場面 NG=0・終了コード 0・blocks の出所 conversations.replies。`--only f320` は 4 場面（陽性対照を含む）。
  交絡: 各組の観測点（見える文字・太字・コード・メンション・link・誤誘導のリンク）に陽性対照があり、どれも期待どおりに動いた。トークンの値は 3 回分の出力に 0 件。
- 割り目（手順 4 の後）: 訊いた → 「このまま続ける」
- 1 パス目の起点（関門に渡した HEAD）: ec39c46
- Verifier 1（dev-loop:dev-loop-verifier・sonnet）: 反証 2 件（V1・V2）。報告 `/private/tmp/claude-503/s/748027312564/scratchpad/gate-199-verifier-1-20261216T071028Z.md`（指示ファイル 187 行と報告、wc -l は 186——末尾の改行の差）
- /code-review 1（high）: 指摘 10 件（CR1〜CR10）。報告 `/private/tmp/claude-503/s/748027312564/scratchpad/gate-199-code-review-1-20261216T071028Z.md`
- 手順 4 への差し戻し: あり（V2=CR1・CR2・CR5 を直す）
- 指摘対応: bf67b55（V2=CR1・CR2・CR5。差分 scripts/slack-e2e.mjs +16/-2）。直した後の偽の fetch・壊れた dist の写しで CR2=2・CR5=2・F3-23b=NG を確かめ、本物の Slack で 24 場面 NG=0（ts=1797405326.780499）・verify 緑 694 件
- 2 パス目: 残り＝Verifier 2 と /code-review 2 の両方（差分は ec39c46→bf67b55 の指摘対応。経路一覧は再導出——指摘対応は新しい入口を作っていない: 引数・環境・ファイルの読み方は変えていない）
- 割り目（2 パス目の前）: 訊いた → 「ここで割る」（2026-12-16）。再開は worktree の中で `/clear` → `/dev-loop 199`。次は Verifier 2 と /code-review 2（周の base 17ee101 を渡し、2 パス目の差し込みに 1 パス目の採否の表を添える）
- 再開（2026-12-16・/clear の後）: 肯定的な確認 → ブランチ `issue/199-slack-e2e-script`・HEAD bf1d62a（一致）
- Verifier 2（dev-loop:dev-loop-verifier・sonnet）: 反証 0 件（指示 195 行・wc -l と一致）。報告 `/private/tmp/claude-503/s/998875316880/scratchpad/gate-199-verifier-2-20261216T071711Z.md`（指示 `prompt-199-verifier-2.md`）
- /code-review 2（high）: 指摘 5 件（CR2-1〜CR2-5。important 3・nit 2）。報告 `/private/tmp/claude-503/s/998875316880/scratchpad/gate-199-code-review-2-20261216T071711Z.md`（指示 `prompt-199-code-review-2.md`）
- 2 パス目の指摘対応: CR2-1・CR2-2・CR2-3 を直す（採否は下の「2 パス目の採否」）。狭いパスの起点は、この採否を書いたコミット（次の行に SHA）
- 狭いパスの起点: 52f3fcd6e7f356a0eb4271c13fc8080e80282278 ／ 終点: 1f8e7e1cb8087bec9ab0812f001bb8798756ffec（CR2-1・2・3。verify 緑 694 件。偽の fetch で本文なし 22 NG・.env／channels.yml がフォルダで rc=2・トークン 0 件）
- 狭いパス（dev-loop:dev-loop-verifier・sonnet）: 反証 0 件・気づき 2 件（N1・N2。採否は人間が決める——下の「狭いパスの指摘」）。報告 `/private/tmp/claude-503/s/998875316880/scratchpad/gate-199-narrow-1-20261216T072516Z.md`（指示 `prompt-199-narrow-1.md` 214 行・wc -l と一致）
- 実機確認（直した版・利用者の許可 2026-12-16 の AskUserQuestion「流す」）: 24 場面 NG=0・終了コード 0・blocks の出所 conversations.replies（ts=1797405948.769679）。F3-23b〜h の見える文字は足した期待どおり。トークンの値 0 件
- 交絡: 実機確認の各組に陽性対照あり。採否の「示せる」は偽の fetch（`--import` で差し替え・HOME は空の一時フォルダ・偽のトークン）と dist の壊れた写しで走らせた出力

```dev-loop-gates
周の base: 17ee101c85df909cbfd70e618a33e7b729e45ab1
関門: Verifier 1 ec39c46 反証=2
関門: /code-review 1 ec39c46 指摘=10
関門: Verifier 2 bf1d62a 反証=0
関門: /code-review 2 bf1d62a 指摘=5
関門: 狭いパス 52f3fcd 1f8e7e1 反証=0
受入基準: 1 満たす
受入基準: 2 満たす
受入基準: 3 満たす
受入基準: 4 満たす
受入基準: 5 満たす
受入基準: 6 満たす
受入基準: 7 満たす
マージの反映: なし
```

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| 逃がさない `<!channel>` の陽性対照を送るか | 送らない | チャンネルの全員に知らせが飛ぶ。メンションの観測点の陽性対照は `<@bot>`・`<#このチャンネル>` で取る |
| `conversations.replies` の権限が無いとき | `chat.postMessage` の応答の blocks で代え、出所を出力に書く | 権限を足していない利用者でも動かせるように。出所を見れば保存された blocks でないと分かる |
| 使い方を README（利用者向け）に書くか | `safety/README.md` に書く | README は利用者向けの導入の文書で、D1 が節を見る。Issue は「README か safety/ の近く」 |

### 1 パス目の採否（直す線: 既定）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| V2=CR1: 読み直しに場面のメッセージ・blocks が無いと否定の期待が空振りで OK | 示せる——偽の fetch で replies から F3-23b を外すと `OK F3-23b`・陽性対照も OK | 3（読めなかった場面を NG に数えない） | 直す |
| CR2: dist/result.js の読み込みが失敗すると終了コード 1 | 示せる——壊れた dist の写しで `rc=1` | 7・3 | 直す |
| CR5: replies が権限以外の理由（ratelimited）で失敗しても黙って応答の blocks に代える | 示せる——偽の fetch で ratelimited を返すと出所が「chat.postMessage の応答」になり 2 で止まらない | 3（API の失敗は 2） | 直す |
| V1=CR3: 引数も SLACK_TEST_CHANNEL も無いと channels.yml のチャンネル（作業用）に送る | 示せない（Issue が既定として求めた選び方。実害の記録なし） | 無し（5 は使い方を書くこと） | 残課題 |
| CR4: F3-23b〜d・g・h に見える文字の期待が無く、`<!subteam^S0>` は逃がさなくてもメンションにならないおそれ | 示せない（実機で未送信） | 無し（メンションの観測点の陽性対照は p1・p2） | 残課題 |
| CR6: トークンを出さないテストが、トークンを使う前に止まる経路しか見ない | 示せない（失敗ではなくテストの弱さ） | 無し（4 は破れていない。証明の欄を読解＋実機に直した） | 残課題 |
| CR7: dist が src より古くても止まらない | 示せない | 無し | 残課題 |
| CR8: テストが SLACKBOT_NO_REAL を外して偽のトークンで走らせる（順番に依って繋がない） | 示せない（今は繋がない） | 無し | 残課題 |
| CR9: .env・channels.yml を本体と違う読み方で読む | 示せない | 無し | 残課題 |
| CR10: `--only` の 2 回目が前を捨てる・text の無い link を見える文字に入れない | 示せない | 無し | 残課題 |

### 2 パス目の採否（直す線: 既定）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR2-1: 読み直した blocks に番号の段落しか無い（本文を観測できない）と、否定の期待だけの場面が OK | 示せる——偽の fetch（blocks は番号だけ）で F3-23b〜h・177-1a〜d・177-3a〜c の 13 場面が `OK`（著者が走らせた） | 3（観測できなかった場面を NG に数えない。V2=CR1 の残り） | 直す |
| CR2-2: `.env`・`channels.yml` の読み込みの失敗が try の外で終了コード 1・スタックにパス | 示せる——`~/.config/slackbot/.env` をフォルダにして rc=1・`node:fs` のスタック（著者が走らせた） | 3（設定の不足は 2） | 直す |
| CR2-3: f323 の broadcast・usergroup の要素に陽性対照が無いのに、`--help`・`safety/README.md` は「どの組も、その組の観測点の陽性対照を含む」。CR4 を残課題にした理由（p1・p2）は broadcast・usergroup に当たらない | 示せる——`--help` 31 行・README 41 行と場面の表（p1・p2 は user・channel だけ）。実機の記録（1 パス目の 2 回目の出力）では F3-23b〜g の送った文がそのまま見える文字に出ていた | 2・5（陽性対照の主張・使い方の記述） | 直す（F3-23b〜g に見える文字の期待を足し、文を「broadcast・usergroup の要素の陽性対照は送らない」に弱める） |
| CR2-4: replies の has_more・ページ送りを見ず、読み足りないと NG（1）になる | 示せない——`limit: "100"` を渡しており、場面 24 件＋親では has_more にならない。偽の fetch は limit を無視して 15 件で切っていた | 無し | 残課題 |
| CR2-5: chat.postMessage を 24 本続けて送り Retry-After を見ない | 示せない（実機 3 回で起きていない） | 無し | 残課題 |

- 気づいたこと（関門の指摘ではない。残課題）: 1 パス目の実機の出力で F3-23h（`- **\<\!channel>** に知らせる`）の見える文字が `!channel> に知らせる` で、`<` が見えていない。メンションにはなっていない（F3-23 の基準は満たす）が、F3-20 の「書いたとおりに見える」に当たる形かもしれない。この周は `src/` を触らないので、PR コメントに残す。

### 狭いパスの指摘（直さない。採否は人間が決める）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| N1: `test/slack-e2e.test.ts` は CR2-1（本文なしを NG）・CR2-2（設定がフォルダで 2）を見ない——回帰を捕まえるテストが無い | 示せない（今は直っている。基準 3 の証明は実機＋手元） | 無し | 人間が決める |
| N2: F3-23h の期待 `!channel> に知らせる` は部分文字列なので、`<` が見えるようになっても、`<` が消えた退行でも通る | 示せない | 無し | 人間が決める |

## 手順 8 の記録

- この周の起票: 1 件（#209——実機で F3-23h の `<` が見えない。手順 8 で利用者が承認）
- 外部レビュー: 該当なし（`.claude/dev-loop.md` に `外部レビュー:` の宣言が無い）

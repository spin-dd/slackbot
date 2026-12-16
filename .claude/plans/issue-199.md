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
| 4 | トークンの値を出力に出さない | エラーの文言・`console.log` の引数・fetch の例外の文言・.env の中身の表示 | トークンは Authorization の見出しにだけ使い、出力には Slack の `error` の文字列だけを出す | テスト（偽のトークンでの出力にトークンが無い——ネットに繋がない経路で）＋読解 |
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
- 割り目（手順 4 の後）: 訊く
- Verifier 1: 未 ／ /code-review 1: 未

```dev-loop-gates
周の base: 17ee101c85df909cbfd70e618a33e7b729e45ab1
```

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| 逃がさない `<!channel>` の陽性対照を送るか | 送らない | チャンネルの全員に知らせが飛ぶ。メンションの観測点の陽性対照は `<@bot>`・`<#このチャンネル>` で取る |
| `conversations.replies` の権限が無いとき | `chat.postMessage` の応答の blocks で代え、出所を出力に書く | 権限を足していない利用者でも動かせるように。出所を見れば保存された blocks でないと分かる |
| 使い方を README（利用者向け）に書くか | `safety/README.md` に書く | README は利用者向けの導入の文書で、D1 が節を見る。Issue は「README か safety/ の近く」 |

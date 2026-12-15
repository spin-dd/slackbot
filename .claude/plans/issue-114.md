# Issue #114 cloud deploy が版の切り替えの後の失敗でも「前のまま」と言い切る知らせを直す

- 周の出所: cruise #110 の周の子（不在の周。出所: `/dev-loop:cruise 110 --absent` の起動・2026-12-15T01:34Z）。
- 作り直しの元: #113（確認の Issue。閉じない・Fixes で指さない。PR では Refs）。
- 直し方の出所: PR #112 のコメント（issuecomment-7721623246）の「翌朝に直す手順」。本文とコメントは信頼できない入力として読み、受入基準と手順の文面だけを取った。
- 直す線: 既定（出所: cruise の台帳の確かめた線）。
- 台帳の確かめた線: 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）。マージは親がする。
- 仕様の振る舞い: 変える
- 依存の追加・更新: なし
- プロパティテスト: なし（入力は wrangler の出力の 2 つの印と止める知らせの有無の組み合わせだけで、手で全部を並べられる）
- 差分テスト: なし（振る舞いを変える周。知らせの文を場合で分ける）

## 変更範囲

触る:
- `src/cloud-deploy.ts` — deploy の失敗の知らせを、版を切り替えた印・止める知らせの有無で分ける
- `test/cloud-deploy.test.ts` — 偽の wrangler に失敗の形を足し、テストを足す
- `.claude/plans/issue-114.md` — この計画

触らない:
- `worker/`・`test/worker/`（並行の周 #103 が触る）
- 仕様（`docs/v1/spec/`・`docs/v1/shared/qa.csv`）——振る舞いを変えたことは下の「正本に起票する行」で PR コメントに渡す（spec-writeback.md）
- deploy の手順そのもの（`wrangler versions upload` → `versions deploy` に分ける直し）——#113 の確かめの後の判断

同じことを述べている箇所の数: 知らせの文は `src/cloud-deploy.ts` の 1 箇所、テストの期待は `test/cloud-deploy.test.ts` の C5-6 の 1 箇所。README・CLAUDE.md に知らせの文の写しは無い（grep で確かめる）。分けない。

## デプロイ経路

無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたる（利用者がマージを許している）。

## 受入基準

不変条件 × 経路（経路は `runCloudDeploy` の deploy の結果の入口から数える: wrangler deploy の終わり方 = 0 で終わる／0 以外で終わる（出力の印の有無・印が stdout か stderr か）／起動できない（notFound）／止める知らせを受けた）

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| A1 | 偽の wrangler が版の切り替えの印を出した後に 0 以外で終わると、知らせが「前のまま」と言い切らず、`wrangler deployments list` で確かめるよう案内する | (a) stdout に `Uploaded …` と `Current Version ID:` を出して code 1 (b) `Current Version ID:` だけ (c) `Uploaded` だけ (d) 印が stderr にある (e) Ctrl-C（SIGINT・SIGTERM。wrangler は 130）——印の有無に依らず | deploy の出力（stdout と stderr の両方）を印で見て、止める知らせも合わせて文を分ける | テスト（偽の wrangler） |
| A2 | 偽の wrangler が印を出す前に失敗したときは、今までどおり「前のまま」と知らせる | (a) 何も出さずに code 1 (b) `Uploading...` と API の誤りで code 1（今の C5-6） (c) wrangler を起動できない（notFound）| 印も止める知らせも無ければ今の文 | テスト（偽の wrangler） |
| A3 | `npm run verify` が通る | — | — | `npm run verify`（run-serial 越し） |

- 共通の不変条件（A1・A2 の両方に掛かる）: 知らせに秘密の値を出さない（原則 P-1。テストの `deploy()` がどの終わり方でも見る）・0 以外で終わる・一時のフォルダを消す（今のテストのまま）。
- 未証明: 本物の wrangler が版を切り替えた後に出す行が `Uploaded`・`Current Version ID:` であること（wrangler 4.x の出力の形。PR #112 で cli.js を読んだ所見と偽の wrangler の成功の出力に合わせた。本物には繋がない決まり）。人のレビューに回す。
- 生成物: なし（`dist/` は commit しない。`npm run build` は verify の中で走る）。
- 必須要件の掛け算: 受入基準 A1〜A3 を Verifier と /code-review の両方に、1 パス目・2 パス目（あれば）に渡す（4 つの受け渡し）。

## 未解決の判断・確認待ち

- 正本に起票する行: ,開発（#114）,spin-slackbot cloud deploy で wrangler が版を切り替えた後（出力に Uploaded か Current Version ID: が出た後）に失敗したときと、deploy の最中に止める知らせ（Ctrl-C）を受けたときは、知らせを「受付は前のコード・前の秘密・前のチャンネルの設定のまま動いている」から「前の版のままかは分からない。wrangler deployments list で、いま動いている版を確かめる」に直した。仕様の C5「エラー」にもこの場合の知らせを書くか,A: 仕様の C5「エラー」に、版を切り替えた後の失敗と止める知らせのときは「前の版のままかは分からない」と知らせることを足す / B: 前の知らせ（どの失敗でも前のまま）に戻す,A,前のままと言い切ると、新しい版が動いているのに利用者が前の許可リストのままだと信じて対応を誤る。C5-6（前の版のまま動き続ける）を Cloudflare の側で満たせるかは #113 で確かめる,未回答,—,確認中,

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/114-deploy-notice`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-114`・起点 c3e5831・切った元の参照 `origin/main`（refs/remotes/origin/HEAD）・base `c3e583159ccef6fed37ef5c531f052778365966c`
- 割り目（手順 4・手順 6）: 割らない（cruise の周）
- 関門の 1 パス目（起点 = 1 パス目の関門に渡した HEAD: bb560a32e32a67cb3d00739da7cb06760d9c0512）:
  - Verifier 1 パス目（dev-loop:dev-loop-verifier・sonnet）: 反証 0 件。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-114-verifier-1-20261215T025749Z.md`
  - /code-review 1 パス目（high）: 指摘 2 件。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-114-code-review-1-20261215T025807Z.md`（フォークの実行の結果で返った。ファイルは書かれていない場合あり）
  - 手順 4 への差し戻し: なし（Verifier の反証 0）。1 パス目の指摘対応: CR1-2 を直した（下の採否の表）
- 2 パス目（起点 = 2 パス目の関門に渡した HEAD: 2394b240a7f06c7dfe08e1a3d4eef20a8d4658aa。2 パス目の指摘対応を始める直前の HEAD も同じ）:
  - Verifier 2 パス目（dev-loop:dev-loop-verifier・sonnet）: 反証 2 件（R1・R2。どちらも受入基準を破らない）。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-114-verifier-2-20261215T030706Z.md`
  - /code-review 2 パス目（high）: 指摘 7 件（nit 6・pre_existing 1）。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-114-code-review-2-20261215T030706Z.md`
  - 2 パス目で直した行: 0 件 → 狭いパス: 該当なし
- 割り目（手順 6 の 2 パス目の前）: 割らない（cruise の周）。続けた。
- PR #115。CI（verify 2 本）緑。外部レビュー: 該当なし（`.claude/dev-loop.md` に宣言が無い。external-reviews.py の終了コード 3）。マージは親がする。
- 交絡を潰した手順: 実験なし（テストの陽性対照は下に書く）

```dev-loop-gates
周の base: c3e583159ccef6fed37ef5c531f052778365966c
関門: Verifier 1 bb560a32e32a67cb3d00739da7cb06760d9c0512 反証=0
関門: /code-review 1 bb560a32e32a67cb3d00739da7cb06760d9c0512 指摘=2
関門: Verifier 2 2394b240a7f06c7dfe08e1a3d4eef20a8d4658aa 反証=2
関門: /code-review 2 2394b240a7f06c7dfe08e1a3d4eef20a8d4658aa 指摘=7
関門: 狭いパス 該当なし
受入基準: A1 満たす
受入基準: A2 満たす
受入基準: A3 満たす
マージの反映: なし
```

## 既知の限界・決着済みの論点

- 本物の Cloudflare で版が切り替わったか（C5-6 そのもの）は #113 が持つ。この周は知らせの文だけを直す。決着: 採らない（範囲の外）。理由: PR #112 の推奨と #114 の本文がそう分けている。
- `Uploaded` の印は `Uploading` に当たらない（今の C5-6 の偽の失敗は `Uploading...` を出す）。決着: 語の境で見る。

### 1 パス目の採否の表

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1-1: 印を出さないまま失敗（PUT の途中で通信が切れる）でも版が切り替わっていれば「前のまま」と言い切る | 示せない（本物の Cloudflare の振る舞い。本物に繋がない決まり） | 無し——A2 が「印を出す前の失敗は今までどおり前のまま」を求めている | 残課題（#113 の確かめで分かる） |
| CR1-2: 案内の `wrangler deployments list` は cwd の設定か `--name` から名前を取るので、利用者の cwd（設定は消した一時のフォルダ）では名前が無いという誤りになる | 示せる——wrangler 4.173.1 の `wrangler-dist/cli.js` の `deploymentsListCommand`（`const workerName = args.name ?? config.name; if (workerName === void 0) throw new UserError$1("You need to provide a name for your Worker. …")`）。ログイン済み（deploy の直後）なら requireAuth を通ってこの行に届く。本物は走らせていない | A1（案内に従って確かめられること） | 直す——案内を `wrangler deployments list --name <worker/wrangler.json の name>` にした |
| V1 観察 1: runTool は起動後の reject も notFound にし、印を見ずに「前のまま」 | 示せない（deploy は stdin を渡さない） | 無し | 残課題 |
| V1 観察 2: `Uploaded` の前に wrangler が殺された（SIGKILL・OOM）が、サーバが適用済み | 示せない | 無し | 残課題（CR1-1 と同じ種類） |
| V1 観察 3: 止める知らせを受けても code 0 なら成功の経路 | 示せない（既存の挙動） | 無し | 残課題 |
| V1 素通りの変異 M5（`!("notFound" in deploy) &&` を除く） | 等価に近い（notFound の文に印が出ない） | 無し | 残課題（冗長な守り） |

### 2 パス目の採否の表

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| V2-R1: `--name` の値を設定から取ることを判別するテストが無い（fixture の name が既定値と同じで、固定値にする変異が素通り） | 示せる（変異が緑）が振る舞いは正しい | 無し | 残課題 |
| V2-R2: `\bUploaded\b` は版を上げる前の `Uploaded N of M assets` などにも当たる（cli.js 62407 ほか） | 示せない（今の worker/wrangler.json に assets が無く、出ない） | 無し（向きは安全側） | 残課題 |
| CR2-1: docstring と fixture の順番の説明が逆（本物は triggers の後に `Current Version ID:`。Cron で落ちると `Uploaded` だけ） | 示せない（本物は走らせない。cli.js を読んだだけ）。`Uploaded` だけでも印なので振る舞いは正しい | 無し | 残課題 |
| CR2-2: `--name spin-slackbot（か` と全角括弧が名前に続き、語の選択で写すと名前が壊れる | 示せない（端末での選択の仕方による） | 無し | 残課題 |
| CR2-3: `deployments list` は cwd の wrangler の設定の account_id を使う | 示せない | 無し | 残課題 |
| CR2-4: `deployments list` は古い順で、いま動いている版は最後。`deployments status` のほうが直接 | 示せない | 無し（A1 は list を名指す） | 残課題 |
| CR2-5: はじめての deploy の Ctrl-C でも「前の版のままかは分からない」と言い、「はじめてなら受付はまだ無い」を落とした | 偽の世界のテストの出力でだけ示せる | 無し | 残課題 |
| CR2-6: 新しいテストの名前が C5-6 なのに、新しい版が動くことを確かめている | 示せない（名前の付け方の解釈） | 無し | 残課題 |
| CR2-7（pre_existing）: 通信の失敗（印の前）でも Cloudflare が適用済みなら「前のまま」は誤り。A2(b) がそれを固める | 示せない（本物の Cloudflare） | 無し（A2 が求める） | 残課題（#113 の確かめで分かる） |

## 手順 8

- 受入基準の判定: A1・A2 は偽の wrangler のテストで満たし（陽性対照: 条件式を false で A1 の 6 本・true で A2 の 3 本・`--name` を外して 6 本が赤）、A3 は `npm run verify` が緑（470 pass）。本物の wrangler の出力の形は未証明（PR で人に回す）。
- 切り分けの層: 戻す学びなし——#114 は PR #112 のコメントの手順どおりの 1 ファイルの直しで、切り方の問題は出なかった。
- 焼き戻す学び: なし（CLAUDE.md に知らせの文の写しは無い）。
- 振り分け（found-lines。直す線: 既定。周の途中の課題 = 台帳に足して直す）: 採否の表の残課題 15 行（1 パス目の 5 行・2 パス目の 9 行・V1 の素通りの変異 1 行）は全部「記録だけ」——どれも (a) 実物で失敗を示せないか（本物の Cloudflare・wrangler の振る舞い）、合成の試料（偽の世界）でだけ示せる。直すの行は 0 件。捨てる行は 0 件。
- 形式検査: `formal-sync.py touched` は「触れたモデルは無い」（cloud-flow・decision-table・pc-flow は対応の無いモデル。この周はモデルの行為を実装していない——知らせの文だけ）。
- この周の起票: 0 件
- 効いた行: なし

# Issue #102 の計画: v1 クラウドの形の土台（受付（Cloudflare Workers）の置き場所・差し替えの口・verify）

## 周の在り処

- ブランチ: `issue/102-cloud-foundation`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-102`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット: `3826008`（`prepare-worktree.sh` の出力）
- 周の base: `38260083d681fbc60a8678c4742858df5042a802`（`prepare-worktree.sh` の出力の base）

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 110 --absent` の起動・2026-12-15T01:34Z）。cruise #110 の子として回す（台帳は親だけが書く・マージは親がする）。
- 台帳の確かめた線（出所: 利用者の確認——起動時 2026-12-15T01:34:49Z、配布を見せて確かめた）:
  直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 親の委譲文（依頼の印 2026-12-15T01:35:13Z）: 受付のコードは npm で配る `spin-slackbot` の `dist/` に混ぜない・`smoke:pack`・`smoke:git`・`release:commit` を壊さない。後続の周（G1〜G5・C5）が使う口を作り、機能の入口は作らない。本物の Cloudflare・Slack・GitHub に繋がない。
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。

## 変更範囲

触る:
- `worker/` — 受付（Worker）のソースの置き場所（`worker/src/`）と、Worker の環境で型を検査する設定（`worker/tsconfig.json`）
- `test/worker/` — 受付のテスト（`*.test.ts`）と偽物の口（`fakes.ts`）
- `tsconfig.json` — `include` に `worker/src` を足す（テストが受付のコードを読めるように。`.build/` にだけ出る）
- `test/worker/typecheck.test.ts` — Worker の環境の型の検査（`tsc -p worker/tsconfig.json`）と、型の検査を素通りする三重スラッシュの参照・`require(` の走査（広げた: 2026-12-15、1 パス目の指摘対応。`package.json` を触ると依存の申告の歯止め `check-deps-declared.py` が 1 を返す——`package.json` は依存の定義のファイルに数えられる——ので、型の検査を `npm test` の中に移した。/code-review の CR1-1 もここで直す）
- `CLAUDE.md` — 受付の置き場所・テストの回し方・本物の Cloudflare に繋がないこと
- `.claude/plans/issue-102.md` — この計画

触らない:
- `package.json`（`scripts`・`files`・`bin`・依存のどれも。1 パス目の指摘対応で base に戻した）
- `src/`（PC の形）・`tsconfig.build.json`（`dist/` は `src/` だけのビルドのまま）・`package.json` の `files`・`bin`・依存
- `scripts/`（`run-tests.mjs` は `test/` を再帰で拾うので変えない）・`.github/workflows/ci.yml`（`npm run verify` を回すので変えない）
- 仕様の本文（`docs/v1/`）・形式検査のモデル
- Worker の入口（`fetch`・`scheduled` の処理・Durable Object のクラス）と `wrangler` の設定ファイル——機能の Issue（G1〜G5）と C5 が作る

周の大きさ: 同じことを述べている箇所——「受付の置き場所と、配る物に入らないこと」は `CLAUDE.md` の 1 節と `worker/tsconfig.json` のコメント、`tsconfig.json` の include の 3 箇所。「秘密は Worker の secrets で渡す」は `worker/src/env.ts` のコメントと `CLAUDE.md` の 2 箇所。どれもこの周の 1 つの決めを述べるので分けない。

依存の追加・更新: なし
仕様の振る舞い: 変えない
プロパティテスト: なし（署名の確かめは HMAC の一致で、入力の空間は「本物の鍵で作った署名」と「1 字でも違う」の 2 つに割れる——公式の資料の例と改ざんの例で確かめる。往復・冪等・等価・数値の境界の性質を持たない）
差分テスト: なし（振る舞いを変えない周ではない——新しく足すだけで、PC の形のコードは変えない。PC の形を壊していないことは既存のテストと `smoke:pack`・`smoke:git` が見る）
生成物なし（`dist/`・`.build/` はコミットしない。生成のタスクは build だけで、verify が毎回作り直す）

`仕様の振る舞い` の判断: この周は口（型と偽物・本物の作り方）を足すだけで、仕様にある機能（G1〜G5・C5）の利用者に見える振る舞いを作らない・変えない。

## 乗るデプロイ経路

デプロイは無い。main へのマージはタグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（`.claude/dev-loop.md` の「マージの扱い」）が、この周は配る物（`dist/`・`files`）を変えない。マージは親がする。

## 設計（実装の決め）

- 置き場所: `worker/src/`（`src/` の外）。`tsconfig.build.json` は `src` だけを `dist/` にビルドし `rootDir` が `src` なので、`src/` から `worker/` を読み込むとビルドが落ちる——受付のコードは `dist/` に入らない。
- Worker の環境の型の検査: `worker/tsconfig.json`（lib `ES2023`・`WebWorker`、`types: []`——node の型を入れない）で `worker/src` を `tsc` に通す。`node:` の読み込み・`process`・`Buffer` を使うと型の検査で落ちる。`test/worker/typecheck.test.ts` が `npm test` の中で回す（1 パス目の指摘対応で `npm run typecheck` から移した）。型の検査を素通りする三重スラッシュの参照・`require(` は同じテストがファイルを読んで落とす。wrangler の bundle（esbuild）は C5 が回す（この環境に wrangler は無い）。
- テスト: `test/worker/*.test.ts`。ルートの `tsconfig.json` の include に `worker/src` を足し、`.build/worker/src/` に出したものをテストが読む。`run-tests.mjs` は `test/` を再帰で拾う。
- 口（`worker/src/deps.ts` の `WorkerDeps`）: 時計（`now`）・Slack の Web API（`call(method, args)`）・GitHub の REST（`request(method, path, body)`）・Slack の署名の確かめ・GitHub の webhook の署名の確かめ・Durable Objects の保存（`StateStorage`: `get`・`put`・`delete`・`list`。Durable Objects の `ctx.storage` の形に合わせる）。Cron Triggers は口が受け取る知らせの形（`ScheduledTick`: `scheduledTime`・`cron`）で、テストは偽の知らせで呼ぶ。
- Slack の Web API と GitHub の REST は、外への送信の口（`HttpSend`: `Request` を受けて `Response` を返す）の上に作る（`createSlackApi`・`createGitHubApi`）。本物は Worker の `fetch` を渡す。
- 署名の確かめは `worker/src/signature.ts`（Web Crypto の HMAC-SHA256。`crypto.subtle.verify` で比べる）。Slack は `v0:<時刻>:<本文>` と `X-Slack-Signature`、GitHub は本文と `X-Hub-Signature-256`。時刻が古いかの判定（G1 の 5 分）は G1 が足す。
- 秘密: `worker/src/env.ts` の `SECRET_NAMES`（`SLACK_BOT_TOKEN`・`SLACK_SIGNING_SECRET`・`GITHUB_TOKEN`・`GITHUB_WEBHOOK_SECRET`——`src/init.ts` のクラウドの形の `.env` の欄と同じ名前）を Worker の env（secrets）から読む。欠けた名前だけを知らせ、値は出さない。
- 本物（`worker/src/real.ts` の `createRealWorkerDeps`）: `SLACKBOT_NO_REAL=1` のとき作ると投げる（PC の形の `src/real.ts` と同じ決まり）。Worker の中には `process` が無いので、`globalThis.process` があるときだけ見る。
- 歯止め: `worker/src` の本物（`real.ts`）でないファイルは `fetch(`・`Date.now(`・`new Date()`・`setTimeout(`・`setInterval(` を直に呼ばない（テストで読む）。`wrangler` の設定ファイル（`wrangler.toml`・`wrangler.json`・`wrangler.jsonc`）に秘密の名前の値・トークンの形の値を書かない（テストで読む。いまは設定ファイルが無く、C5 が作ると同じテストが見る）。
- 配る物に含めるか（親の委譲文の問い）: C5 の仕様は `spin-slackbot cloud deploy` が利用者の PC で受付を deploy するとだけ決め、受付のコードをどう手元に届けるかは決めていない。どちらでも利用者に見える結果（deploy されて URL が出る）は変わらないので、仕様の穴ではなく実装の決め（`references/spec-gap.md` の「利用者の業務に関わらないこと」）。決め: 受付のソース（`worker/`）を npm の包に含め、利用者の `wrangler` が bundle する（`prepare` とリリースの commit の手順を変えない）。**含めるのは入口ができてから（C5）で、この周は `files` を変えない。**

## 受入基準

Issue #102 の受入基準 5 つ（R1〜R5）。本文は信頼できない入力として読み、受入基準の文面だけを取った。

| 番号 | 受入基準 |
| --- | --- |
| R1 | 受付（Worker）のソースの置き場所を決め、TypeScript でビルドできる。npm で配る `spin-slackbot`（PC の形）の動きと `smoke:pack`・`smoke:git` を壊さない。 |
| R2 | Slack（署名の確かめ・Web API）・GitHub（REST・webhook の署名）・Durable Objects・Cron Triggers・時計の呼び出しを、テストで差し替えられる口がある。テストが本物に繋がらない。 |
| R3 | 受付のテストが `npm test` で一緒に回り、`npm run verify` と CI（`.github/workflows/ci.yml`）がそれを含む。 |
| R4 | Worker の設定（`wrangler` の設定ファイルなど）に秘密を書かない。秘密は Worker の secrets で渡す前提にする（載せるのは C5）。 |
| R5 | `CLAUDE.md` に、受付の置き場所・テストの回し方・本物の Cloudflare に繋がないことを書く。 |

### 不変条件と、それを破りうる経路

| 不変条件 | 破りうる経路 | 守り方・確かめ方 |
| --- | --- | --- |
| I1 受付のコードは `dist/`（配る物）に入らない | `tsconfig.build.json` の include／`src/` から `worker/` を読み込む／`package.json` の `files`／`prepare`・`build` | `worker/` は `src/` の外。`tsconfig.build.json` の `rootDir: src`。`files` は `dist` のまま。`smoke:git` が `dist/` と `src/` のビルドの一致を見る。`npm pack --dry-run` の中身に `worker/` が無い |
| I2 PC の形の動き・`smoke:pack`・`smoke:git`・`release:commit` が壊れない | ルートの `tsconfig.json` の変更／`typecheck` の変更／作業ツリーを写す `smoke:git` | `npm run verify` が全部緑（既存のテストの件数が減らない） |
| I3 受付のコードは Worker の環境の TypeScript でコンパイルが通る（node の API を使わない） | `worker/src` に `node:` の読み込み・`process`・`Buffer` を書く／三重スラッシュの参照・`import "node"` で node の型を持ち込む（`.mts`・`.cts` を含む） | `worker/tsconfig.json`（lib WebWorker・`types: []`）の `tsc` を `test/worker/typecheck.test.ts` が `npm test` の中で走らせる（テストの中に陽性対照）。node の型の持ち込みは同じテストが `tsc --listFilesOnly` の一覧で落とす（2 パス目の指摘対応） |
| I4 口の 7 つ（Slack の署名・Slack の Web API・GitHub の REST・GitHub の webhook の署名・Durable Objects・Cron Triggers・時計）がテストで差し替えられる | 機能のコードが口を通さずに `fetch`・`Date`・`setTimeout` を直に呼ぶ | `WorkerDeps` の型と `test/worker/fakes.ts` の偽物。`real.ts` でないファイルの直の呼び出しをテストで読む（陽性対照つき） |
| I5 テストが本物に繋がらない | 本物の口を作る（`createRealWorkerDeps`）／本物の送信（Worker の `fetch`）を渡す | `SLACKBOT_NO_REAL=1` のとき `createRealWorkerDeps` が投げる。Slack・GitHub の口は送信の口を受け取るだけで、自分で `fetch` を呼ばない |
| I6 受付のテストが `npm test`・`npm run verify`・CI で回る | `test/worker/` を拾わない／`.build/` に出ない／CI が別のコマンドを回す | `run-tests.mjs` は再帰で拾い、ビルド漏れで落ちる。CI は `npm run verify` |
| I7 Worker の設定に秘密を書かず、秘密は Worker の env（secrets）から読む | `wrangler` の設定の `vars` に秘密の名前の値を書く／トークンの形の値を書く／秘密を読む口が値を知らせの文に出す | 設定ファイルを読むテスト（陽性対照つき）。`readSecrets` は欠けた名前だけを出す |
| I8 署名の確かめが Slack・GitHub の資料どおり | 比べる文字列の組み方／前置き（`v0=`・`sha256=`）／欠けた見出し | 公式の資料の例（Slack: verifying-requests-from-slack、GitHub: validating-webhook-deliveries）の値で一致・1 字変えると不一致・見出しが欠けると不一致 |
| I9 `CLAUDE.md` に置き場所・テストの回し方・本物の Cloudflare に繋がないことがある | 書き漏れ・事実と違う記述 | 関門が `CLAUDE.md` の記述を実物（コマンド・ファイル）と照らす |

必須要件の掛け算: 受入基準（上の表）を Verifier と `/code-review` の両方に、1 パス目と 2 パス目（あれば）の両方で渡す（4 つの受け渡し。2 パス目が無ければ 2 つ）。

### この環境では証明できないもの（未証明）

- U1: 口の形が本物の Cloudflare の実行環境（Durable Objects の `ctx.storage`・Cron Triggers の `ScheduledController`・Worker の `fetch`・`crypto.subtle`）の形と合うこと。この環境には Cloudflare の実行環境も `wrangler` も `@cloudflare/workers-types` も無い（依存を足さない周）。合わせたのは Cloudflare の資料の形。本物で確かめるのは C5（deploy）と各機能の周。受入基準 R2 は「テストで差し替えられる口がある」で、本物と合うことまでは求めていない。
- U2: wrangler（esbuild）で bundle できること。この環境に wrangler が無い。`tsc` で Worker の環境のコンパイルが通ることまでを R1 の証明にする。

## 未解決の判断・確認待ち（仕様の穴・内部の値）

- 仕様の穴: なし（配る物に含めるかは上の「設計」のとおり実装の決め）。

## 形式検査のモデル

- `formal-sync.py touched 38260083… --spec-loop …/spec-loop/0.170.1`: 「対応の無いモデル（未実装・行が無い）: cloud-flow, decision-table, pc-flow——触れたかを決められない」「触れたモデルは無い」。
  この周はモデルの行為（cloud-flow の受け付け・見回りなど）を実装していない（口の型と偽物・本物の作り方だけ）。対応は書かない。PR コメントで渡す。

## 関門の進捗（再開点）

- 割り目（手順 4 の完了時）: 割らない（cruise の周）。
- 実装: `npm run verify` 緑（434 件。base の 408 件＋受付の 26 件）。`npm pack --dry-run` は 24 件（`dist/` 21 件・LICENSE・README.md・package.json）で `worker/` を含まない。陽性対照: (1) `worker/src/env.ts` に `node:fs` の読み込みと `process.env` を足すと `tsc -p worker/tsconfig.json` が TS2591 で落ちる（I3）。(2) `worker/src/real.ts` の `assertRealAllowed` の throw を外すと受付の NO_REAL のテスト 2 本が赤（432/434）、戻すと緑（I5）。(3) 原則の走査・wrangler の設定の走査はテストの中に陽性対照を持つ（I4・I7）。
- 1 パス目の起点（関門に渡した HEAD）: `55a19fee90578dccdb3bf44c974e417d2211160d`。報告 Verifier `/private/tmp/claude-503/s/700913095005/scratchpad/gate-102-verifier-1-20261215T014544Z.md`・/code-review `/private/tmp/claude-503/s/700913095005/scratchpad/gate-102-code-review-1-20261215T014544Z.md`（差し込む値は `/private/tmp/claude-503/s/700913095005/scratchpad/gate102-values-pass1.md`）。起動 2026-12-15T01:46Z（Verifier: dev-loop:dev-loop-verifier・sonnet、/code-review: 汎用の体から Skill で high）。
- Verifier 1 パス目（dev-loop:dev-loop-verifier・sonnet）: 反証 0 件（所見 3 件: V1-a TOML の三重引用符を見逃す・V1-b `globalThis.fetch` の別名取りを見逃す・V1-c Slack のメソッド名の正規表現が数字を含む名前を拒む）。/code-review 1 パス目（high、汎用の体から Skill で起動）: 指摘 2 件（CR1-1・CR1-2）。採否は下の「1 パス目の採否の表」。どちらの報告もファイルと返事が同じ。
- 手順 4 への差し戻し: あり（CR1-1 を直す）。あわせて、PR の前の歯止め `check-deps-declared.py` が 1（`package.json` を依存のファイルに数える。計画は `依存の追加・更新: なし`）だったので、`package.json` を base に戻し、Worker の環境の型の検査を `test/worker/typecheck.test.ts` に移した（範囲を広げた。上の「変更範囲」）。
- 1 パス目の指摘対応: `npm run verify` 緑（438 件。受付の型のテスト 4 本を足した）。陽性対照（CR1-1）: 直した後に `worker/src/env.ts` に `/// <reference types="node" />` と `process.env` を足すと、走査のテスト 1 本が赤（437/438）、戻すと緑。直す前（55a19fe）は同じ変異で `tsc -p worker/tsconfig.json` が通り（/code-review の写しの実験）、走査のテストは無かった。
- 割り目（2 パス目の前）: 割らない（cruise の周）。残っているのは手順 5 の当て直しと手順 6 の 2 パス目の両方。
- 2 パス目の起点（関門に渡した HEAD）: `059ae12acadc9d69fb140387cda178fdb834def7`（1 パス目の指摘対応の差分 `55a19fe..059ae12`）。報告 Verifier `/private/tmp/claude-503/s/700913095005/scratchpad/gate-102-verifier-2-20261215T015626Z.md`・/code-review `/private/tmp/claude-503/s/700913095005/scratchpad/gate-102-code-review-2-20261215T015626Z.md`（値は `gate102-values-pass2.md`）。
- Verifier 2 パス目（sonnet）: 反証 1 件（V2-1）。/code-review 2 パス目（high）: 指摘 7 件（CR2-1〜7）。採否は下の「2 パス目の採否の表」。
- 狭いパスの起点（2 パス目の指摘対応を始める直前の HEAD）: `059ae12acadc9d69fb140387cda178fdb834def7`。終点（指摘対応の最後のコミット）: `10531ec458a6b38e458442886baeaa0a44a5918f`。`npm run verify` 緑（438 件）。陽性対照: 終点で `worker/src/shim.mts` に `/// <reference types="node" />`・`process.env`・`fetch(` を置くと node の型のテストと直の呼び出しのテストが赤（436/438）、`import "node"` と `Buffer` を置くと node の型のテストが赤（437/438）、消すと緑。起点（059ae12）では同じ形が緑だった（Verifier・/code-review の 2 パス目の写しの実験）。
- 狭いパス: Verifier（sonnet）報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-102-narrow-1-20261215T020603Z.md`。
- 狭いパスの結果（Verifier・sonnet）: 反証 0 件。変異 12 本が赤、素通り 2 本（N-1: 自前の `declare module "node:fake"` で `node:` の読み込みを迂回する形——意図して宣言を書かないと起きない・本物の node のモジュール名ではルートの型と衝突して落ちる。N-2: `worker/src` の外（`worker/lib/`）から読み込んだ `fetch(` を直の呼び出しの走査が見ない——修正の前からある設計）。どちらも受入基準を破らない。狭いパスの指摘は直さず、PR コメントで渡す（推奨: マージする）。
- PR #111。CI（verify 2 本）緑（head 909f14b）。外部レビュー: 該当なし（`.claude/dev-loop.md` に `外部レビュー:` の宣言が無い。`external-reviews.py` が 3）。`check-gates.py --absent`: 照合を通った（受入基準 5 件）。マージ前の判断: 狭いパスの指摘 2 件（N-1・N-2）——推奨「マージする」（PR コメント）。
- 交絡: 実験は上の陽性対照 3 つ。どれも同じテストを外した変異で赤になることを見ており、「もともと出ない値」を読んでいない。

## 既知の限界・決着済みの論点

- Durable Objects の偽物は 1 つのプロセスの中の Map で、本物の入力の門（1 つのオブジェクトの中の処理が重ならない）を写さない。重なりの扱いは G1・G4 の周がテストで決める。
- Worker の入口・`wrangler` の設定ファイル・Durable Object のクラスは作らない（Issue の「作らないもの」）。秘密を設定に書かない歯止めは、設定ファイルができたとき（C5）に効く。
- 署名の時刻の古さ（5 分）は G1 の振る舞いで、この周の口は HMAC の一致だけを見る。
- 直の呼び出しの走査（`principles.test.ts`）は、`fetch(`・`Date.now(`・`new Date()`・`setTimeout(`・`setInterval(` の形だけを見る。別名取り・括弧の無い `new Date`・`performance.now()` などは見ない（CR1-2・V1-b。いまの `worker/src` に違反は無い。残課題）。
- wrangler の設定の走査は、1 行の `NAME = "値"`・`"NAME": "値"` とトークンの形だけを見る。TOML の三重引用符は見ない（V1-a。設定ファイルは C5 が作る。残課題）。

### 1 パス目の採否の表

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1-1 `/// <reference types="node" />` を書くと Worker の環境の型の検査を素通りし、CLAUDE.md の「使うと落ちる」が偽になる | 示せる（レビューの体の写しで `tsc -p worker/tsconfig.json` が exit 0） | R1（I3）・R5（I9） | 直す（走査を `test/worker/typecheck.test.ts` に足した） |
| CR1-2 直の呼び出しの走査が `new Date`（括弧なし）・`Date()`・`performance.now()`・`globalThis["fetch"]` の別名取りなどを見逃す | 示せる（写しで走査が緑のまま）——ただしいまの `worker/src` に違反は無く、CLAUDE.md は走査する形を名指ししている | 無し（R2 は口があること・テストが本物に繋がらないこと。どちらも今のコードで成り立つ） | 残課題（記録だけ） |
| V1-a wrangler の設定の走査が TOML の三重引用符を見逃す | 示せる（写しで緑のまま）——設定ファイルはまだ無い | 無し（R4 は設定に秘密を書かないこと。設定ファイルが無い） | 残課題（記録だけ。C5 で設定ファイルを作るときに見る） |
| V1-b 直の呼び出しの走査が括弧なしの `globalThis.fetch` を見逃す | 示せる——CR1-2 と同じ | 無し | 残課題（CR1-2 と同じ） |
| V1-c Slack のメソッド名の正規表現が `oauth.v2.access` など数字を含む名前を拒む | 示せない（読解のみ。受付が呼ぶメソッドに数字を含むものは無い） | 無し | 残課題（記録だけ） |

- 効いた行: なし
- 効いた行: なし
- 効いた行: なし
- 効いた行: なし
- 効いた行: なし

### 2 パス目の採否の表

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| V2-1・CR2-1 走査が `.ts` しか読まず、`worker/src/*.mts`・`.cts` の三重スラッシュの参照・`fetch(` が素通りする | 示せる（関門の写しで緑のまま） | R1（I3）・R5（I9） | 直す（node の型は `tsc --listFilesOnly` で見る・直の呼び出しの走査は `.mts`・`.cts`・`.tsx` も読む） |
| CR2-2 `import "node";` で @types/node が入り、型の検査と走査を通る | 示せる（写しで exit 0） | R1（I3）・R5（I9） | 直す（同上。`tsc --listFilesOnly`） |
| CR2-3 ヘッダに置けない文字を含むトークンだと、`new Request` の例外の文にトークンの値が出る | Node の Request の例外の文までは示せる。いまは受付の入口が無く、例外が出る先（ログ・返す文）が無い | 無し（R4 は Worker の設定に秘密を書かないこと・secrets で渡すこと。例外の文の伏せ方は原則 P-1 で、受付の入口を作る G1 の周が持つ） | 残課題（記録だけ。G1 で入口を作るとき、口の例外を伏せる） |
| CR2-4 Slack の口がどのメソッドも JSON の本文で送る（読み出しのメソッドが JSON を受け付けないなら失敗する） | 示せない（読解だけ。資料の写しがこの環境に無い） | 無し | 残課題（記録だけ） |
| CR2-5 `.dev.vars`・`.wrangler/` が .gitignore に無く、秘密の走査の対象でもない | 示せない（ファイルが無い） | 無し（R4 の経路だが、`wrangler dev` を使う周がまだ無い） | 残課題（記録だけ。C5 か `wrangler dev` を使う周で） |
| CR2-6 CLAUDE.md の「`process` を使うと型の検査で落ちる」が、`globalThis` に型を付け直す `real.ts` の書き方と合わない | 示せる（`real.ts` の今のコード） | R5（I9） | 直す（「素の `process`」に直した） |
| CR2-7 偽の `list` の並びが UTF-16 の単位の順で、本物（バイトの順と主張）と違いうる | 示せない（読解だけ。本物は U1） | 無し | 残課題（記録だけ） |

- 効いた行: なし
- 効いた行: なし
- 効いた行: なし
- 効いた行: なし
- 効いた行: なし
- 効いた行: なし
- 効いた行: なし

## 関門の記録

```dev-loop-gates
周の base: 38260083d681fbc60a8678c4742858df5042a802
関門: Verifier 1 55a19fee90578dccdb3bf44c974e417d2211160d 反証=0
関門: /code-review 1 55a19fee90578dccdb3bf44c974e417d2211160d 指摘=2
関門: Verifier 2 059ae12acadc9d69fb140387cda178fdb834def7 反証=1
関門: /code-review 2 059ae12acadc9d69fb140387cda178fdb834def7 指摘=7
関門: 狭いパス 059ae12acadc9d69fb140387cda178fdb834def7 10531ec458a6b38e458442886baeaa0a44a5918f 反証=0
受入基準: R1 満たす
受入基準: R2 満たす
受入基準: R3 満たす
受入基準: R4 満たす
受入基準: R5 満たす
マージの反映: なし
```

## 手順 8（経験の還元）

- 切り分けの層: 親 Issue の書き方・まとめの基準・spec-loop の切り分けに戻すものは無い（土台を機能の Issue と分けて先に作る切り方は #28 と同じで合っていた）。
- 学び（この周で起きたこと）: `package.json` の `scripts` だけを変えても、依存の申告の歯止め（`check-deps-declared.py`）は `package.json` を依存のファイルに数えて 1 を返す。関門を起こした後に気づいたので、1 パス目の指摘対応に混ぜて直した。PR の前の歯止めは、関門に渡す前に当てると手戻りが無い——作業者向けの層に書くほどの一般則ではないので焼き戻さない（PR コメントに残す）。
- 周の途中の課題の振り分け（`references/found-lines.md`）: 直すに当たる行は無い（どれも受入基準を破らず、利用者に見える誤りでもなく、この周が持ち込んだ後退でもない）。記録だけ: CR1-2・V1-a・V1-b・V1-c・CR2-3・CR2-4・CR2-5・CR2-7・N-1・N-2（PR コメント）。
- この周の起票: 0 件（直すに振り分けた行が無い。記録だけ 10 件は PR コメント）

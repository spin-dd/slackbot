# Issue #262 の計画: README に CLAUDE.md と AGENTS.md の注意を足し、D1-12・D1-13 のテストを足す

## 周の在り処

- ブランチ: `issue/262-readme-claude-agents-d1-12-13`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-262`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット: `7bc1e49`（`prepare-worktree.sh` の出力）
- 周の base: `7bc1e498114036bb78bd2be55559fee7c55e95c7`（`prepare-worktree.sh` の出力。関門にはこれを渡す）

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 263 --absent` の起動・2026-12-21。cruise #263 の子として回す。台帳は親だけが書く・マージは親（利用者）がする）。
- 台帳の線（親の委譲文）: 直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ（ただしこの周の子はマージしない）, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票。
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。
- 依頼の印: `2026-12-21T06:20:00Z 先端 なし`

## 変更範囲

触る:
- `README.md` — 「注意」の節に D1-13 の項目を 1 つ足す
- `test/d1.test.ts` — D1-12・D1-13 のテストを足す
- `test/result.test.ts` — F3-23 のテスト名（「3 行・2 行目」→「3 項目・2 項目目」。名前だけ）
- `test/worker/g3.test.ts` — 同上
- `.claude/plans/issue-262.md` — この計画

触らない:
- `docs/INSTALL.md`（今の中身が D1-12 を満たす見込み。テストで確かめる。満たさなければ範囲を広げて直す）
- `src/`・`worker/`・`package.json`・`package-lock.json`（実装と依存は変えない）
- `docs/v1/spec/`・`requirements/`・`shared/`（仕様は変えない）
- `src/cli.ts`・`src/real.ts`・`test/cli.test.ts`・`test/real.test.ts`（別の周 #261 / PR #265 の範囲）

同じことを述べている箇所の数: D1-13 の文面は README の 1 箇所（仕様 `docs/v1/spec/cli.md` は正本で触らない）。F3-23 の名前は 2 ファイル。分けない理由: どれも 1 つの Issue の受入基準で、名前の変更は振る舞いを変えない。

仕様の振る舞い: 変えない
依存の追加・更新: なし
プロパティテスト: なし（文書の中身を見る検査で、入力の空間が広い往復・冪等・等価・数値の境界は無い）
差分テスト: なし（振る舞いを変えないを含む受入基準は無い。F3-23 は名前だけを変える）
生成物: なし（`dist/` は commit しない。生成して commit するファイルは無い）
形式検査のモデル: `docs/v1/spec/formal/` の `実装の対応` に README・`test/` を挙げたモデルは無い。
実験: なし

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの `npx github:spin-dd/slackbot` が取る中身を変える。マージは親（利用者）がする。
- マージの反映の宣言は無い（記録は `なし`）。

## 受入基準

Issue #262 の表（原文は Issue 本文と `docs/v1/spec/cli.md` の D1 の表）。

| 番号 | 判定の対象（要点） | 証明手段 |
| --- | --- | --- |
| D1-12 | INSTALL.md に PC の形とクラウドの形の手順ごとのコマンドと期待する結果・利用者が操作する段階・`check --offline` があり、README と AGENTS.md から辿れる | テスト `D1-12:` |
| D1-13 | README の注意に、`CLAUDE.md` があると `AGENTS.md` が読まれないことと `@AGENTS.md` を書く案内がある | テスト `D1-13:` と README の目視 |
| F3-23 | テスト名が「3 項目・2 項目目」の文言で F3-23 で始まる（振る舞いは変えない） | `npm run verify` とテスト名の grep |
| チェック1 | D1-12・D1-13 に `D1-n:` で始まるテストがあり、README の注意に D1-13 の項目がある | テスト |
| チェック2 | F3-23 のテスト名を今の文言にそろえた | grep |
| チェック3 | `npm run verify` が緑 | `npm run verify` |

### 不変条件と、それを破りうる経路

アプリの入口: 配るもの（README・docs/INSTALL.md）を `test/d1.test.ts` が読む。実行時の経路は無い。

- **I1（D1-13 の文が仕様と食い違わない）**: README の注意の 1 項目に「`CLAUDE.md` があると `AGENTS.md` は読まれない」と「`@AGENTS.md` を書いて読み込む」の両方がある。経路: 「注意」の節以外に同じ文を書かない（見出し `### PC の形`・`### クラウドの形` を足さない。C1-7 のテストが最初に当たった見出しで読む）。
- **I2（D1-12 が INSTALL.md の実物を見る）**: PC の形・クラウドの形の節ごとに、コマンド・結果・人に頼む段・`check --offline` を見る。README と AGENTS.md の導入ガイドへの参照を見る。経路: INSTALL.md の見出し・コマンド名が変わると赤になる（変異で確かめる）。
- **I3（F3-23 の名前だけの変更）**: テスト本体を変えない。経路: `test/result.test.ts`・`test/worker/g3.test.ts`（PC の形・受付の形）。

### この環境では証明できないもの（未証明）

- なし。

### BLOCKED

- なし。

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| D1-13 の文を README のどこに置くか | 「注意」の節の項目 | 仕様が「README の注意を開く」と書く。 |
| `docs/INSTALL.md` は変えない | 変えない | 今の中身が仕様の D1-12 を満たす（テストで確かめる）。 |

## 関門の進捗（再開点）

- 実装のコミット: `063ec21843709a38ed253964ec1f341f8bf36d22`。`npm run verify`（run-serial.py 越し）緑（tests 823・pass 819・fail 0・skipped 4）。
- 周の在り処・base は上のとおり。割り目: 割らない（cruise の周）。
- 1 パス目（HEAD `063ec21843709a38ed253964ec1f341f8bf36d22` を両方に渡す）:
  - Verifier 1: 報告 `/tmp/262/gate-262-verifier-1-20261221T073500Z.md`
  - /code-review 1: 報告 `/tmp/262/gate-262-code-review-1-20261221T073500Z.md`
- 1 パス目の指摘対応の起点 SHA: `063ec21843709a38ed253964ec1f341f8bf36d22`

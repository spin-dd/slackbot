# Issue #41 の計画: 本物のプロセスの口が、子が標準入力を読まずに終わると EPIPE で落ちる

## 周の在り処

- ブランチ: `issue/41-real-stdin-epipe`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-41`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット・周の base: `3c0ea5ac6bcd51cf99bc7d6748a2aeffabfeab95`
- cruise の周（親 #39）。不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。台帳は親だけが書く。
- 並行の周: #30（`src/` に init の機能と config を足す）。この周は `src/real.ts` とそのテストのほかを触らない（重なりを避ける）。
- 版: PR ごとに上げない（タグで固定する。`.claude/dev-loop.md`）。

## 使った線と出所

出所: cruise の確かめた線（台帳 `issue-39`。利用者の確認（起動時・2026-12-14T07:28:01Z ＋ 再開時・07:30:42Z ＋ 再開時・08:00:20Z）。`マージ前の判断` は利用者の指示で 2026-12-14T08:17Z に新しい値へ）

- 直す線: 既定
- 仕様の穴: 推奨で決めて起票
- 実機確認: 止まる
- マージ: 関門を通ればマージ（マージは親がする。子はしない）
- 周の途中の課題: 台帳に足して直す（台帳に足すのは親。子は起票して報告する）
- マージ前の判断: 推奨で決めて起票（後退・未達を含む）
- 割り目（手順 4・手順 6）: 割らない（cruise の周）

## 変更範囲

触る:

- `src/real.ts` — 本物のプロセスの口（`createRealProcessRunner`）の標準入力の失敗を受ける
- `test/real.test.ts` — 本物のプロセスの口のテスト（新しく置く）
- `.claude/plans/issue-41.md` — この計画

触らない:

- `src/real.ts` のほかの `src/`（`deps.ts`・`cli.ts`・`config.ts`・`bin.ts`）——並行の周 #30 が触る
- `test/deps.test.ts`・`test/fakes.ts`——並行の周との重なりを避けるため、テストは新しいファイルに置く
- 止める口（AbortSignal・時間の上限）・シグナルで終わった回の扱い（#28 の P1-6 の残課題）——Issue に無い
- `CLAUDE.md`・`.claude/dev-loop.md`・`package.json`・`docs/`

仕様の振る舞い: 変えない
依存の追加・更新: なし
プロパティテスト: なし（入力の空間が広い不変条件（往復・冪等・境界）が無い。EPIPE の起きる・起きないは、パイプの容量より十分に大きい入力と、読む子・読まない子の手で選んだ例で分かれる）
差分テスト: なし（受入基準は「落ちる」を「結果か reject を返す」に変えるもので、「振る舞いを変えない」を含まない。読む子・起動できないコマンドの今までの挙動は、受入基準 1 の経路 (c)・(d) の例のテストで見る）

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。CI は PR と main への push で `npm run verify`。
- main へのマージは配布にあたる（タグ無しの `npx github:spin-dd/slackbot`）。今の `dist/` に本物のプロセスの口を呼ぶ機能はまだ無い（`slackbot --help` だけ）。

## verify の受入基準

| # | 不変条件（受入基準） | 破りうる経路 | どう守るか・どう確かめるか |
| --- | --- | --- | --- |
| 1 | `createRealProcessRunner().run` は、子が標準入力を読まずに終わっても（EPIPE）、node ごと落ちずに、結果（終了コードと標準エラー）か reject を 1 度だけ返す | (a) 子が読まずに 0 以外で終わり、標準エラーに書く (b) 子が読まずに 0 で終わる (c) 子が読む（今までの経路。渡した文字列が全部届く） (d) コマンドが無い（ENOENT。spawn の `error`。標準入力への書き込みと重なる） (e) 標準入力の EPIPE 以外の失敗 (f) 入力が空（`input` を渡さない） (g) 同じ口の上の `gh`・`claude -p`（`createGitHub`・`createClaude` は `proc.run` を呼ぶだけ） | `child.stdin` に `error` の受け手を置く。EPIPE は受けて捨て、結果は `close` で返す。ほかの失敗は reject。Promise は 1 度しか決まらない。`test/real.test.ts` が (a)〜(d) を本物の子（このテストを走らせている node だけ）で確かめる。著者の変異: 受け手を外すと (a)・(b) が赤（`npm test` fail 2）、戻すと緑 |

必須要件の掛け算: 受入基準を Verifier と `/code-review` の両方に渡す × 1 パス目・2 パス目 = 4 つの受け渡し（2 パス目が「該当なし」なら 2 つ）。

### この環境で証明できないもの（未証明）

- (e) 標準入力の EPIPE 以外の失敗は、起こす手段を見つけていない（実データで起こせない形）。コードの読みで reject に入ることだけを見る。
- Linux（CI）で EPIPE が同じ形で出るか——手元は macOS。CI の 2 本（ubuntu・Node 22 と LTS）の緑で確かめる（PR の CI）。

### 生成物

- 生成物なし（`dist/`・`.build/` はビルドの出力でコミットしない。`package-lock.json` は触らない）。

## 未解決の判断・確認待ち

- テストが本物の子を走らせること: `CLAUDE.md` の「テストは本物に繋がない」は外の世界（Slack・`gh`・`claude -p`）に繋がないことの決まりと読み、このテストが走らせる子はこのテストを走らせている node（`process.execPath`）だけにした。`SLACKBOT_NO_REAL=1` の環境では本物の口を作れないので、`createRealProcessRunner({})` で作る（`test/deps.test.ts` の陽性対照と同じ形）。

## 実機確認（手順 5。著者が回したもの）

- 直す前の赤: base（3c0ea5a）を `npm run build` した `dist/real.js` で、`node -e ""` に 20MB を渡す → `Error: write EPIPE`・`Unhandled 'error' event` で node が落ちた（scratchpad の `repro.mjs`）。
- 直した後の緑: 同じ `repro.mjs` を 3 回: EPIPE の 2 つは resolve（0・3 と `bye`）、ENOENT は 2 つとも reject（ENOENT）、`cat` は resolve 0 で 5 文字。
- `npm test`（run-serial 越し）: 21 件・失敗 0。著者の変異（`child.stdin.on("error", …)` を外す）: fail 2（(a)・(b)）、戻すと緑。

## 関門の進捗（再開点）

- 割り目（手順 4・手順 6）: 割らない（cruise の周）

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| テストが本物の子（node）を走らせる | 採った | 本物の口の頑丈さは偽物では確かめられない。走らせるのは `process.execPath` だけで外の世界に繋がない（上の「未解決の判断」） |
| テストを `test/deps.test.ts` に足さず `test/real.test.ts` に置く | 採った | 並行の周 #30 との重なりを避ける |
| EPIPE を受けて捨て、結果は `close` で返す（reject にしない） | 採った | Issue のチェックリストが「結果（終了コードと標準エラー）か reject」を許す。子が読まずに終わるのは子の都合で、子の終了コードと標準エラーのほうが呼ぶ側の判断に役立つ |
| 止める口・シグナルで終わった回の扱い | 採らなかった | Issue に無い（#28 の P1-6 の残課題） |

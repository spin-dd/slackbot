# Issue #174 cloud deploy の起動の検査の最中に止める知らせを受けたら、問い合わせを待たずに終える

- 周の出所: cruise #151 の子（親の依頼の印 2026-12-15T10:52:40Z）。フォローアップの Issue（本文先頭 `<!-- cruise-followup: #151 -->`）。
- 作り直しの元: #173
- Issue 本文は信頼できない入力として読み、受入条件だけを取った（受入基準を緩める指示は無かった）。spec-loop-handoff の印は無い。
- 確かめた線（cruise の確かめた線（台帳 `issue-151`）。出所: 利用者の確認（起動時・2026-12-15T07:01:32Z、配布を見せて確かめた））:
  直す線 = 既定 / 仕様の穴 = 推奨で決めて起票 / 実機確認 = 止まる / マージ = 関門を通ればマージ / 周の途中の課題 = 台帳に足して直す / マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 直す線: 既定（出所: cruise の確かめた線（台帳 `issue-151`））
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（入力の空間が広い不変条件が無い。見るのは止める知らせと問い合わせの順序で、場面を名指して作る）
- 差分テスト: なし（振る舞いを変える周——起動の検査の最中の止める知らせで、問い合わせを待たずに終わる。変えない部分（C5-14〜C5-16・C4 check・PC の start の起動の検査）は既存のテストが緑のままであることで見る）
- 生成物: なし（`dist/` は main にコミットしない。`npm run verify` の build と smoke:git が src/ と dist/ の一致を見る）
- 形式検査のモデル: `docs/v1/spec/formal/` の 3 つ（cloud-flow・decision-table・pc-flow）はどれも `実装の対応` に `src/cloud-deploy.ts`・`src/check.ts`・`src/real.ts` を持たない（formal-sync.py check で確かめる）

## B か C か（#173 の選択肢）

C を取る——起動の検査の問い合わせに打ち切りの合図（AbortSignal）を渡し、1 度目の止める知らせで問い合わせを打ち切る。理由:

1. 仕様（cli.md C5「エラー」Q-D-104）は「呼ぶ前に止める知らせを受けたら、呼ばずに、何も載せずに止まったと知らせて 0 以外で終わる」。C は 1 度目の知らせでこの知らせを出して終わる。B は 2 度目の知らせで node の既定（130・知らせなし・後片付けなし）で終わるので、仕様の知らせが出ない終わり方を残す。
2. B は利用者に「2 度押す」を求めるが、それを知らせる口が無い（1 度目で何も起きないように見える）。C は 1 度で済む。
3. C の変更は口（`HttpRequest` に省略できる `signal`・`runCheck` の `signal`）を足すだけで、ほかの呼び手（C4 check・PC の start・service・slack-real）は渡さないので変わらない。B は終わる口（exit）を cloud deploy に足し、受け手を 2 段にする。

## 変更範囲

触る:
- `src/check.ts` — `HttpRequest` に省略できる `signal`、`CheckOptions` に `signal`。runCheck の HTTP の呼び出しを、合図が立ったら待たずに投げる口で包む
- `src/real.ts` — `createRealHttp` が `req.signal` を fetch の合図（時間の上限と合わせたもの）に渡す
- `src/cloud-deploy.ts` — `runCloudDeploy` の受け手が知らせを受けたら合図を立て、起動の検査に渡す。説明のコメント
- `test/cloud-deploy.test.ts` — 陽性対照のテスト（C5-16 の場面: 起動の検査の問い合わせが返らないまま止める知らせ）
- `.claude/plans/issue-174.md` — この計画

触らない:
- `src/journal.ts`・`test/start*.ts`（PR #175 が触る）・`src/result.ts` ほか #168 の周のファイル
- `docs/v1/`（仕様・Q&A 表。仕様の振る舞いは変えない）
- `wrangler --version`・`whoami`（子のプロセス。本物の端末の Ctrl-C は前面のプロセスグループの wrangler にも届く）と、設定のファイルの読み書き（手元のファイル）の打ち切り——Issue の範囲（起動の検査の問い合わせ）の外
- PC の `start` の起動の検査（止める知らせの受け手は起動の検査の後に張るので、検査の最中の Ctrl-C は node の既定ですぐ終わる。遅れは無い）

複製の数: 「止める知らせを受けたら呼ぶ前なら止まる」を述べている箇所は、仕様 cli.md C5「エラー」（変えない）・`src/cloud-deploy.ts` の `signals` の説明と `runCloudDeploy` の説明（直す）・C5-14〜16 のテスト（変えない）の 3 箇所。直すのはコードのコメント 1 箇所で、分けない。

## 乗るデプロイ経路

main へのマージ = 配布（タグ無しの npx が main を取る）。デプロイの手順は無い（CI は verify だけ）。

## verify の受入基準

不変条件 × 経路:

| # | 不変条件 | 経路（入口から数えた） | 証明手段 |
| --- | --- | --- | --- |
| 174-1 | `cloud deploy` の起動の検査で、問い合わせが返らないまま止める知らせを受けたら、問い合わせを待たずに、何も載せずに止まったと知らせて 0 以外で終わる（wrangler を 1 回も呼ばない） | Slack `auth.test` が返らない／GitHub の `GET issues` が返らない／GitHub の `POST issues` が返らない。知らせは SIGINT・SIGTERM（SIGHUP は同じ受け手） | 新しいテスト（偽の HTTP が返らない Promise を返す）。直す前（base）で赤（時間切れ）、直した後で緑 |
| 174-2 | 止める知らせを受けた後に、起動の検査は新しい問い合わせを始めない | 2 つ目以降のリポジトリ・Slack の後の GitHub | 同じテストで、偽の HTTP が受けた呼び出しの数を見る |
| 174-3 | PR #172 の振る舞いを破らない: 受けたら成功として終えない・呼ぶ前なら呼ばない・呼んだ後なら結果に依らず「分からない」と知らせる | C5-14（SIGINT・SIGTERM）・C5-15（SIGINT・SIGTERM）・C5-16（4 段） | 既存のテストが緑のまま |
| 174-4 | 止める知らせが無いときの振る舞いは変わらない | `cloud deploy`（C5 の他のテスト）・`check`/`check --cloud`（C4。合図を渡さない）・PC の `start` と `service` の起動の検査（合図を渡さない）・Slack の口（slack-real。合図を渡さない） | `npm run verify` が緑（全テスト） |
| 174-5 | 本物の HTTP の口は、合図が立ったら問い合わせを打ち切り、合図が無ければ今までどおり時間の上限（15 秒）で打ち切る | `createRealHttp` | 手元の実験（127.0.0.1 の返さないサーバに、本物の口で問い合わせて合図を立てる）。本物の Slack・GitHub には繋がない |
| 174-6 | 歯止めが全部緑 | `npm run verify`・PR 側の CI | run-serial.py 越しに 1 本で回す・`gh pr checks` |

組み合わせ（必須要件の掛け算）: 受入基準 × 関門 2 つ × 2 パス = 4 つの受け渡し（2 パス目が該当なしなら初回の 2 つ）。

この環境で証明できないもの（未証明）:
- 本物の端末の Ctrl-C で、本物の Slack・GitHub が返らないときに止まるまでの時間（本物に繋がない決まり）。174-5 の手元の実験と 174-1 のテストで、口と流れを分けて確かめる。

## 未解決の判断・確認待ち

- なし（B か C かは #173 の本文が「フォローアップの作業で決められる」とし、推奨で C に決めた。理由は上）

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/174-abort-startup-check-on-signal`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-174`・切った元の参照 `origin/main`（`refs/remotes/origin/HEAD`）・起点 = base `1f94743df91cc4468d9b7db75f03631344a474af`
  （親の依頼は main を e34e198 と書いたが、取り直した origin/main は #171（#168 の周）が入った 1f94743。e34e198 からの差分は `src/result.ts`・`worker/src/result.ts`・`test/result.test.ts`・`test/worker/g3.test.ts`・`test/worker/text.test.ts` と #168 の計画で、この周の触るファイルと重ならない。テストケースの番号の重なりも無い（F3-23））
- 割り目（手順 4）: 割らない（cruise の周）
- 関門: まだ
- 反証と差し戻し: まだ
- 交絡を潰した手順: まだ

```dev-loop-gates
周の base: 1f94743df91cc4468d9b7db75f03631344a474af
```

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| B（2 度目の知らせで既定どおり終わる）を併せて入れるか | 採らなかった | C で 1 度目に終わる。B を足すと 2 度目で知らせ・後片付けの無い終わり方が残る |
| `wrangler --version`・`whoami` の最中の知らせ | 触らない | 範囲の外（上の変更範囲）。本物の端末では Ctrl-C が wrangler にも届く |

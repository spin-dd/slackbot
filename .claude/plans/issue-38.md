# Issue #38 の計画: C3 slackbot service install・uninstall

## 周の在り処

- ブランチ: `issue/38-service-install`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-38`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット: `b204ee1`（`prepare-worktree.sh` の出力）
- 周の base: `cec2384815c698e83811270ec075f4365fed04c7`（main（#74 のマージ）を取り込んだ後に `git merge-base origin/main HEAD` を当て直した値。関門にはこれを渡す。切ったときの base は `b204ee12372d9f07a4bcf2342c34ec81ddf603f8`）
- 取り込み: `cb80bac`（main `cec2384` を merge。衝突なし。同じ名前のぶつかり: 無し——main 側は `src/journal.ts`・`test/journal.test.ts`・`.claude/plans/issue-74.md` だけで、qa.csv の番号（Q-D-080・081）・新しいファイル・export の名前は重ならない）

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。cruise #39 の子として回す（台帳は親だけが書く・マージは親がする）。
- 台帳の確かめた線（出所: 利用者の確認——起動時 2026-12-14T07:28:01Z ＋ 再開時 07:30:42Z ＋ 再開時 08:00:20Z。マージ前の判断は 2026-12-14T08:17Z の利用者の指示で新しい値へ）:
  直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 利用者の指示（親の委譲文、依頼の印 2026-12-14T13:25:16Z）: 判断が要るもの（仕様の穴・依存の追加など）は推奨で決めて進め、要確認の Issue（`<!-- cruise-decision: #39 -->`）を立てる。qa.csv の開発の起票は Q-D-080 から。仕様は今の main の `docs/v1/spec/cli.md` の C3 を正とし、Issue の表と食い違う行は計画と PR に書く。
  常駐の仕組み（launchd）を利用者の機械に実際に登録・解除するコマンドは、テストでも手元でも本物を走らせない（偽の口で確かめる）。本物で確かめられない受入基準は未証明として PR に書く（実機確認の線は「止まる」ではなく、未証明の報告でよい）。
  #62 の F7-9 をこの周で満たす（テスト名は `F7-9:`、PR に `Refs #62`。#62 は閉じない）。
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。
- 並行の周: #81（`src/start.ts`・`src/leftover.ts`・`src/lock.ts`・Socket Mode の見張り）・#74（`src/journal.ts`）。それらのファイルは読む・使うだけで書き換えない。service は新しいファイルと `src/cli.ts` に置く。`package.json` は触らない（触る必要が出たら止まって報告する）。

## 変更範囲

触る:
- `src/service.ts` — 新しいモジュール（C3 の本体: install・uninstall・常駐の見張り役（`service run`）・launchd の設定の中身）
- `src/service-real.ts` — 新しいモジュール（本物の口: 設定のファイルを一時のファイルから置き換える書き方・bot の子を起こす・異常終了の終了コード）
- `src/cli.ts` — `service` のサブコマンド（`install`・`uninstall` と、常駐が使う内部の `run`・`bot`）・使い方の文・`CliEnv` に `service` の口
- `test/service.test.ts` — C3 のテストと F7-9（入口 `main(["service", …])` から）
- `test/service-fakes.ts` — 偽の launchd・偽のファイル・偽の子（`node:test` を読み込まない）
- `test/cli.test.ts` — 使い方の文の変化に合わせる（必要なら）
- `docs/v1/shared/qa.csv` — 仕様の穴の起票（Q-D-080 から）
- `.claude/plans/issue-38.md` — この計画

触らない:
- `package.json`・`package-lock.json`（依存を足さない）
- `src/start.ts`・`src/leftover.ts`・`src/lock.ts`・`src/slack-real.ts`（#81）・`src/journal.ts`（#74）・`src/deps.ts`・`src/real.ts`・`src/check.ts`・`src/config.ts`——export を使うだけ
- `test/start-fakes.ts`（#81 が触りうる。import して使うだけ）
- クラウドの形（G1〜G5・C5・D1）・Linux の常駐（Q-S-007 で範囲の外）
- 仕様（`docs/v1/spec/`・`requirements/`）

仕様の振る舞い: 変えない
依存の追加・更新: なし
プロパティテスト: なし（設定の中身の XML の書き出しは固定の 4 つの値（node の場所・slackbot の場所・PATH・ログの場所）を差し込むだけで、往復・冪等・等価の性質の広い入力空間を持たない。XML の特別な文字の置き換えは例のテストで `&`・`<`・`>`・`"`・`'` を全部当てる）
差分テスト: なし（新しい入口で旧い実装が無い。既存のコマンド（init・check・start）の振る舞いは変えない——`src/cli.ts` は分岐と使い方の文を足すだけで、既存の `test/cli.test.ts`・`test/start.test.ts` がそれを見る）
生成物: なし（`dist/` はビルドの出力で commit しない）
形式検査のモデル: `docs/v1/spec/formal/` にあるが `実装の対応` の行が無い（#29・#31・#35・#36 と同じ）。PR の前に `formal-sync.py touched`・`check` を当てる。

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（配布にあたる）——この周は `slackbot service` を足す。マージは親がする。

## Issue の表と今の仕様の食い違い（今の main の `cli.md` の C3 を正とする）

- C3-1: Issue は「macOS・常駐なし」、仕様は「macOS・常駐なし・設定は正しい・同じ PC で bot が動いていない」（根拠に Q-S-064 が足された）。仕様の前提で確かめる。
- C3-10: Issue は「常駐あり」、仕様は「常駐あり・設定は正しい」。仕様の前提で確かめる。
- C3-21・C3-22・C3-23・C3-24: Issue に無く、仕様にある。仕様の行として受入基準に入れる。
- 「エラー」の節: 仕様に「既に常駐の設定があるときに作り直せない・読み込ませられなければ、前の常駐の設定を残し、動いている bot に触れない（C3-24）」が足されている。

## 設計（実装の決め）

- 常駐の設定: `~/Library/LaunchAgents/com.github.spin-dd.slackbot.plist`（ラベル `com.github.spin-dd.slackbot`。1 つのホームに 1 つ）。中身は `ProgramArguments` = [node の場所（`process.execPath`）, slackbot の場所（`process.argv[1]` の realpath）, `service`, `run`]・`RunAtLoad` 真・`KeepAlive` 偽・`ExitTimeOut` 60・`EnvironmentVariables` の `PATH`（install を打った端末の PATH——launchd の既定の PATH には `gh`・`claude` が無い）・`StandardOutPath`・`StandardErrorPath` はログのファイル（Q-D-080）。
- 起動し直すかの分け方: launchd の `KeepAlive` は終了コードで分けられない（0 か 0 以外か）ので、常駐は見張り役 `slackbot service run` を動かし、見張り役が bot（`slackbot service bot` = 異常終了を別の値にした `start`）を子として起こす。
  子が 0 で終わったら見張り役も 0 で終わる。1（設定の誤り・既に動いている・トークンを拒まれた）なら起動し直さずに 1 で終わる（C3-6・C3-12・C3-22）。それ以外（つながらない値 3・異常終了）は 10 秒待って起動し直す（C3-9・C3-11・C3-23）。
  止めるシグナル（launchd の bootout の SIGTERM）を受けたら、子に SIGTERM を送り、子が終わるのを待って 0 で終わる（起動し直さない。F7-9）。
  node は捕まえていない例外で 1 で終わるので、`service bot` は捕まえていない例外・拒否を 70 で終わらせる（設定の誤りの 1 と分ける）。
- 動いているか: 同じ設定の bot の錠（`src/lock.ts` の `lockPath`・`ownerAlive`）を読むだけ（取らない）。
- install の順: npx で取得したか（slackbot の場所に `/_npx/` がある）→ macOS か → 設定の検査（起動の検査の項目から Slack への接続を除いたもの。HTTP の口は呼ばない偽を渡し、その行を除く）→ 設定のファイルを一時のファイルから置き換える（作りかけを残さない・書けなければ前のファイルが残る）→ 動いていれば launchd に触れずに 0 → 動いていなければ、読み込まれていれば bootout してから bootstrap（RunAtLoad でその場で起動）。bootstrap か bootout が失敗したら、前の中身に戻し（前が無ければ消し）、知らせて 1。
- uninstall の順: macOS か（Q-D-081）→ 設定のファイルがあるか・launchd に読み込まれているか（`launchctl print`）→ どちらも無ければ「無い」で 0 → 読み込まれていれば見張り役の pid を読んで bootout し、pid が終わるのを待つ（60 秒まで）→ 止められなければ設定のファイルを残して 1 → 設定のファイルを消す → 消せなければ知らせて 1。
- 内部の値（実装で決める）: 起動し直すまでの待ち 10 秒・uninstall が見張り役の終わりを待つ上限 60 秒（200 ミリ秒ごとに見る）・異常終了の終了コード 70・launchd の ExitTimeOut 60 秒。

## 受入基準

`docs/v1/spec/cli.md` の C3 のテストケースの表（今の main）の全部の行と、#62 の F7-9 を、入口 `main(["service", …])` から偽の launchd・偽の Slack・偽の GitHub・偽の Claude Code で確かめるテストがあり、緑。テスト名は番号で始める。

| 番号 | 受入基準（仕様の期待結果） |
| --- | --- |
| C3-1 | macOS・常駐なし・設定は正しい・bot が動いていない → install: 常駐の設定ができ、bot が起動する |
| C3-2 | 常駐あり・別の場所に入れ直した → install: 常駐の設定が新しい場所を指す |
| C3-3 | 常駐あり → 再起動してログイン（偽の launchd が LaunchAgents の設定を読み込む）: bot が起動し、依頼が通る |
| C3-4 | 常駐あり → uninstall: 常駐が止まり、常駐の設定が消え、`.env` と `channels.yml` は残る |
| C3-5 | 常駐なし → uninstall: 無いことを知らせて 0 |
| C3-6 | 常駐あり・時間の上限が 0 → ログイン: bot は 0 以外で終わり、起動し直されない |
| C3-7 | npx で取得した slackbot → install: 知らせて 0 以外、常駐の設定はできない（`npm install -g github:spin-dd/slackbot#<タグ>` を案内） |
| C3-8 | Linux・時間の上限が 0 → install: 対応していないと知らせて 0 以外、設定の誤りは知らせない |
| C3-9 | 常駐あり → bot が異常終了: 起動し直される |
| C3-10 | 常駐あり・設定は正しい → もう一度 install: 常駐の設定は 1 つのまま、bot は 1 つだけ動く |
| C3-11 | 常駐あり・ネットワークがまだ使えない → ログイン: つながらない値で止まった後に起動し直され、使えるようになったら依頼が通る |
| C3-12 | 常駐あり・同じ設定の start を手で動かしている → ログイン: 常駐の bot は既に動いていると知らせて 0 以外、起動し直されない |
| C3-13 | 設定のファイルはあるが読み込まれていない → uninstall: 設定が消え、0 |
| C3-14 | 常駐あり・設定のファイルを消せない → uninstall: 消せないことを知らせて 0 以外、`.env` と `channels.yml` は残る |
| C3-15 | macOS・常駐なし・時間の上限が 0 → install: 時間の上限を名指して 0 以外、設定は作られず bot は起動しない |
| C3-16 | 時間の上限が 0 で channels.yml にも誤り → install: 2 つを並べて 0 以外、設定は作られない |
| C3-17 | 常駐あり・bot が動いている・設定は正しい → install: 「既に動いている」と知らせず 0、設定は 1 つ、bot は止まらず起動し直されず、対応中の依頼は続く |
| C3-18 | 常駐あり・bot が動いている・時間の上限を 0 に → install: 時間の上限を名指して 0 以外、常駐の設定と bot は変わらない |
| C3-19 | 常駐なし・手で start を動かしている・設定は正しい → install: 「既に動いている」と知らせず 0、設定が作られ、手の bot は止まらず、常駐の bot はその場では起動しない |
| C3-20 | 常駐あり・bot は設定の誤りで止まった後・誤りを直した → install: 0、設定は 1 つ、bot がその場で新しい設定で起動し、依頼が通る |
| C3-21 | 設定のファイルはあるが読み込まれていない・bot は動いていない・設定は正しい → install: 0、設定は 1 つで読み込まれ、bot がその場で起動する |
| C3-22 | 常駐なし・SLACK_BOT_TOKEN を Slack が拒む → install: 0 で設定ができ、bot はトークンの誤りで止まって起動し直されず、ログにトークンの値は出ない |
| C3-23 | 常駐なし・ネットワークが切れている → install: 0 で設定ができ、bot はつながらない値で止まった後に起動し直され、戻ったら依頼が通る |
| C3-24 | 常駐あり・bot が動いている・設定のファイルを書き換えられない → install: 作り直せないと知らせて 0 以外、前の設定は残り、bot は止まらず起動し直されない |
| F7-9 | 常駐あり・local の依頼 1 が対応中 → uninstall: bot と依頼 1 の `claude -p` が止まり、依頼 1 のスレッドと課題に「打ち切った」が 1 回ずつ |
| Q-D-080 | install の知らせと常駐の設定がログのファイル（決めた値）を指す |
| Q-D-081 | macOS 以外の uninstall は対応していないと知らせて 0 以外（決めた値） |
| R1 | 既存のコマンド（init・check・start）とテストを壊さない: `npm run verify` が緑（CI の 2 本も緑） |

### 不変条件と、それを破りうる経路

経路は入口の一覧から数える: `slackbot service install`・`slackbot service uninstall`・常駐の見張り役 `service run`（launchd が起こす: ログイン・bootstrap）・常駐の bot `service bot`・launchd の bootout の SIGTERM・bot の異常終了・手で動かす `slackbot start`（同じ錠）・`slackbot check`・`slackbot init`。

| 不変条件 | 破りうる経路 | 守り方 |
| --- | --- | --- |
| I1 確かめで誤りが出たら常駐の設定を作らず・変えず、launchd にも動いている bot にも触れない | install の順（書いてから確かめる）・npx・macOS 以外 | 確かめを全部通ってから書く。テストで設定のファイルと launchctl の呼び出しが無いことを見る |
| I2 確かめは「起動の検査」から Slack への接続を除いた項目で、Slack・GitHub に届かせない・「既に動いている」を誤りにしない | `runCheck` の startupOnly が Slack に問い合わせる | HTTP の口に呼ばれたら投げる偽を渡し、その行を除く。テストで install の HTTP の呼び出しが 0 |
| I3 同じ設定の bot が動いていれば止めず起動し直さない（install） | 動いている常駐・手の start・読み込まれている job の bootout | 錠を読んで動いていれば launchctl を呼ばない |
| I4 常駐の設定は 1 つ（作り直しで増えない・作りかけを残さない・書けなければ前が残る） | 2 回目の install・書き込みの失敗・bootstrap の失敗 | 決まった 1 つのパスに一時のファイルから rename。失敗したら前の中身に戻す |
| I5 起動し直すのは、つながらない値と異常終了だけ（設定の誤り・既に動いている・トークンの拒否では起動し直さない） | 子の終了コード（1・3・70・シグナル）・node の捕まえていない例外（1） | 見張り役が終了コードで分ける。`service bot` は捕まえていない例外を 70 にする |
| I6 uninstall で常駐が止まるとき、bot の止める処理を通る（対応中の依頼に「打ち切った」を 1 回ずつ・`claude -p` も止まる） | bootout の SIGTERM・見張り役の待ち・止まる前に設定を消す | 見張り役は SIGTERM を子に渡して子の終わりを待つ。uninstall は見張り役の pid が終わるのを待ってから消す |
| I7 uninstall は `.env` と `channels.yml` を消さない | 消す処理 | 消すのは常駐の設定のパス 1 つだけ |
| I8 uninstall が止められない・消せないときは 0 以外で、消せなかった設定は残り、もう一度走らせれば続きから | bootout の失敗・見張り役が終わらない・消す権限が無い | 止まってから消す。失敗の後の状態（読み込まれていない・ファイルあり）は C3-13 の経路で消せる |
| I9 トークンの値が install の出力・常駐のログに出ない（P-1） | install の確かめの文・bot の起動の失敗 | 確かめの文は `formatLine`（値を出さない）。bot の出力は C2 の伏せ方のまま |

### この環境では証明できないもの（未証明）

- 本物の launchd（`launchctl bootstrap`・`bootout`・`print` の振る舞い、`RunAtLoad`・`KeepAlive` 偽・`ExitTimeOut`・`StandardOutPath`、bootout が SIGTERM を送って job の終わりを待つか、ログインで LaunchAgents の設定を読み込むか）——利用者の指示で、常駐の仕組みを機械に登録・解除するコマンドは本物を走らせない。偽の launchd で、Apple の資料（`man launchctl`・`man launchd.plist`）にある形を当てるだけ。C3-1・C3-2・C3-3・C3-4・C3-6・C3-9・C3-11・C3-12・C3-13・C3-14・C3-20・C3-21・C3-22・C3-23・C3-24・F7-9 の「本物の launchd の上で」の部分が未証明。手元で読むだけの `launchctl print`（Apple の job）で `pid = ` の行の形を見た（登録はしていない）。設定の中身は `plutil -lint` で形だけ確かめる。
- PC の再起動とログイン（C3-3・C3-6・C3-11・C3-12）——テストでは偽の launchd がログインのときに設定を読み込むことで再現する。
- 本物の子のプロセス（`service run` が node の子を起こし、SIGTERM を渡し、終了コードを受ける）——本物のプロセスの口は `npm test` で作らない。手元で、誤った設定の一時のホームで `node dist/bin.js service run` を 1 回動かして、子が 1 で終わり見張り役も 1 で終わることを見る（launchd には触れない）。

## 未解決の判断・確認待ち（実装で決めた内部の値・仕様の穴）

- 仕様の穴 Q-D-080（常駐のログの置き場所）: 仕様は「止まった理由はログと `slackbot check` で分かる」（C3 入出力）と書くが、常駐の bot のログをどこに残し、利用者がどこで見るかを決めていない。
  選択肢: A `~/Library/Logs/slackbot.log`（macOS のログの置き場所。install の知らせに場所を書く）/ B 設定のフォルダ `~/.config/slackbot/slackbot.log` / C ログをファイルに残さない（launchd の既定で捨てる）。推奨 A。
- 仕様の穴 Q-D-081（macOS 以外の uninstall）: 仕様は macOS 以外の install だけを決め（Q-S-007）、uninstall を決めていない。
  選択肢: A install と同じく対応していないと知らせて 0 以外で終わり、何もしない / B 常駐が無いものとして「無い」と知らせて 0。推奨 A。
- 内部の値: 上の「設計」の内部の値。

## 関門の進捗（再開点）

- 割り目（手順 4 の完了時）: 割らない（cruise の周）。
- 実装: `d625b8e` ＋ main の取り込み `cb80bac`。`npm run verify` 緑（379 件）。陽性対照（著者）: 見張り役が子に SIGTERM を渡す行を外し、install の「動いていれば launchd に触れない」の分岐を外すと、C3-2・C3-4・C3-10・C3-14・C3-17・C3-19・F7-9 が赤。
- 手元の実物（launchd に触れない）: 生成した設定を `plutil -lint` で OK。設定の無い一時のホームで `node dist/bin.js service run` → 子（service bot）が 1 で終わり見張り役も 1（起動し直さない）。同じホームで `service install` → 設定の誤りで 1、launchctl は呼ばない。
- 形式検査: `formal-sync.py touched` → 触れたモデルは無い（対応の無いモデル: cloud-flow・decision-table・pc-flow）。

## 既知の限界・決着済みの論点

- 見張り役（`service run`）そのものが異常終了したら、launchd は起動し直さない（`KeepAlive` 偽）。決着: 見張り役は子を起こして待つだけの短い処理で、異常終了の経路を持たない。次のログインか `slackbot service install` で起動する（原則 P-5 の向き）。
- node の場所は install を打ったときの `process.execPath` を書く——Homebrew ではバージョンつきの Cellar のパスになり、`brew upgrade node` で前の場所が消えると常駐は起動できない（launchd が起こせないので、ログのファイルに何も残らないことがある——2 パス目の CR2-3 で決着の理由を直した）。決着: この周では直さず、周の途中の課題として起票した（入れ替えで消えないパスを書く）。`slackbot service install` を打ち直せば新しい場所になる。
- ログのファイルは大きくなり続ける（回さない）。決着: 範囲の外（仕様に量の決まりが無い）。PR コメントの残課題に書く。

## 関門の進捗（1 パス目）

- 1 パス目の起点（関門に渡した HEAD）: `d2935b0d24fa7867cec38c67b144db7dea471b0c`。base `cec2384815c698e83811270ec075f4365fed04c7`。
- 報告: Verifier（dev-loop:dev-loop-verifier・sonnet）`/private/tmp/claude-503/s/700913095005/scratchpad/gate-38-verifier-1-20261214T133957Z.md`・/code-review（high、汎用の体から Skill で起動）`/private/tmp/claude-503/s/700913095005/scratchpad/gate-38-code-review-1-20261214T133957Z.md`。値は `/private/tmp/claude-503/s/700913095005/scratchpad/c38-gate-values.md`。
- Verifier 1 パス目: 反証 3 件＋設計の指摘 2 件（変異 M1 赤・M2 緑・M5 緑。M3 の実行が 7 分止まり並行の周を止めたので子が kill した——M3 以降は当てられなかった）。/code-review 1 パス目: 指摘 4 件（1 回目の起動は対象を見ない空振りで数えない）。
- 手順 4 への差し戻し: あり（直す 4 件——下の表）。

### 1 パス目の採否の表

直す線: 既定（「示せる」かつ「受入基準を破る」行だけ直す）。V = Verifier・CR = /code-review。

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1・V4 install が bootout の後、見張り役の終わりを待たずに bootstrap する | 示せる（偽の launchd に「bootout が待たずに返る」形を足すと、起動し直しを待つ見張り役が残る状態の install が 37 で 1。足したテスト C3-20（待たずに返る）が直す前に赤・直した後に緑） | C3-20・C3-21（I4） | 直す（install も bootout の後に見張り役の pid が終わるのを待つ。終わらなければ戻して 1） |
| CR3・V2 uninstall の待ちのループをどのテストも判別しない（M2 緑） | 示せる（M2 緑。待たずに返る launchd では、待ちを外すと F7-9・C3-4 が赤） | F7-9・C3-4（I6） | 直す（待たずに返る launchd で F7-9・C3-4 を確かめるテストを足した。待ちを外す変異で 4 本赤） |
| V1 install の bootstrap 失敗・戻す経路が未テスト（M5 緑） | 示せる（M5 緑） | C3-24・エラー節（I4） | 直す（テスト C3-24（読み込みを拒む）を足した: 前の設定に戻る・前が無ければ作りかけを残さない） |
| V2 uninstall の bootout 失敗・止まらない経路が未テスト | 示せる（`failBootout` を使うテストが 0 本） | I8 | 直す（テスト I8 を 2 本足した） |
| CR2・V5 bootstrap 失敗で戻したとき、前の job は外れたまま（ファイルだけ戻る） | 示せない（仕様の「前の常駐の設定を残し」はファイルで満たす。外れた状態は仕様の「ファイルはあるが読み込まれていない＝常駐あり」で、次のログインか install で起動する。外す時点で bot は動いていない） | 無し | 残課題 |
| CR4 start が捕まえた想定外の例外も 1 で終わり、見張り役は起動し直さない | 示せない（その例外を起こす実物が無い。C2 の終了コードは「つながらない」と「それ以外の理由」で分ける決まりで、1 は後者） | 無し | 残課題（直すなら `src/start.ts`（#81 の範囲）で値を分ける） |
| V3 ExitTimeOut・錠を読めない分岐・PATH を落とす変異が未実行 | 示せない（未実行の疑い） | 無し | 残課題 |

- 1 パス目の指摘対応の終点: この行を入れたコミット（下の関門の記録）。陽性対照: `waitGone` を常に真にする変異で、足した F7-9（待たずに返る）・C3-4（待たずに返る）・C3-20（待たずに返る）・I8（止まらない）の 4 本が赤（381 pass・4 fail）。戻して `npm run verify` 緑（385 件）。
- 割り目（2 パス目の前）: 割らない（cruise の周）。2 パス目に残っているもの: Verifier の当て直しと /code-review 2 パス目の両方。

## 関門の進捗（2 パス目）

- 2 パス目の起点（関門に渡した HEAD）: `1fab2dd2012f40e47303a31acbd430feb01241f7`。値 `/private/tmp/claude-503/s/700913095005/scratchpad/c38-gate-values-2.md`。報告 Verifier `/private/tmp/claude-503/s/700913095005/scratchpad/gate-38-verifier-2-20261214T140545Z.md`・/code-review `/private/tmp/claude-503/s/700913095005/scratchpad/gate-38-code-review-2-20261214T140545Z.md`。
- Verifier 2 パス目（sonnet）: 受入基準を破る反証 0 件（変異 5 本: 赤 3・素通り 2——M2b install の waitGone 失敗の分岐・M5 bootout 失敗の分岐の判別が無い）。/code-review 2 パス目（high）: 指摘 4 件。

### 2 パス目の採否の表

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| V2-M2b install の「前の常駐が終わらない」分岐を判別するテストが無い | 示せる（素通り）が、振る舞いは終了コード・設定の戻しとも同じで文だけが変わる | 無し | 残課題 |
| V2-M5 bootout 失敗の分岐（install・uninstall）を判別するテストが弱い | 示せる（素通り）が、失敗は別の分岐で同じ結果になる | 無し | 残課題 |
| CR2-1 見張り役が止めるシグナルを 2 回受けると、子に SIGTERM を 2 回渡し、bot は 2 回目で打ち切りを書かずに終わる | 示せる（偽の口で job に SIGTERM を 2 回——2 回目で bot が「待たずに終わる」。本物の launchd が job のプロセスグループに送るなら、bot は launchd から直に 1 回と見張り役から 1 回を受けうる） | F7-9（I6） | 直す（子への SIGTERM は 1 回だけ） |
| CR2-2 「止まらない」で 1 の後にもう一度 uninstall すると、読み込まれていなければ待たずに消して 0 | 示せない（前提の「bootout が待たずにドメインから外す」が未証明。偽はそうしない） | 無し | 残課題 |
| CR2-3 node の場所にバージョンつきの Cellar のパスを書くので、`brew upgrade node` で常駐が起動しなくなる。既知の限界の「ログに残る」は誤り | 示せる（この PC の `process.execPath` は `/opt/homebrew/Cellar/node/26.8.2/bin/node`） | 無し（受入基準の前提に node の入れ替えは無い） | 残課題・既知の限界の理由を直した。周の途中の課題の振り分けで「利用者に見える誤り」として直すに入れ、起票した（下） |
| CR2-4 launchctl を起こせない（spawn が reject）と restore を通らない | 示せない（コードを読んだだけ。macOS の `/bin/launchctl` は常にあり、PATH は launchctl を探すのに使う） | 無し | 残課題 |

- 2 パス目の指摘対応（狭いパス）の起点: この行を入れたコミット（下の関門の記録の値）。
- 2 パス目の指摘対応の終点: `0d76d868aff171fa368a51352e603d34a79198e2`（コミットの直後に書いた）。陽性対照: 「2 回目は何もしない」の分岐を外すと、足した F7-9（2 回受けても）が赤。`npm run verify` 緑（386 件）。
- 狭いパス（Verifier・sonnet）: 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-38-narrow-1-20261214T141634Z.md`。反証 0 件（変異 3 本: 赤 3・素通り 0。4 本目は等価変異で当てていない）。
- 外部レビュー: 該当なし（`.claude/dev-loop.md` に `外部レビュー:` の宣言が無い——PR を作った後に `external-reviews.py` で確かめる）。

- マージの直前の取り込み（親の依頼 2026-12-14T14:25:05Z）: `9580f2c`（main `d47ce76`（#81）を merge）。衝突は `docs/v1/shared/qa.csv` の末尾の追記どうしだけで、両方を残して解いた。同じ名前のぶつかり: 無し——qa.csv の番号 Q-D-080・081（この周）と Q-D-090（#81）は別、main の新しいファイル（`test/lock.test.ts`・`.claude/plans/issue-81.md`）と export は重ならない。錠の形（`lockPath`・`ownerAlive`・`LockOwner`）は変わっていない。取り込みの後の merge-base は `d47ce766a7acd9f291d8c177fc6c8148036206d7`。`npm run verify` 緑（398 件）。当て直し（Verifier・sonnet）: 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-38-redo-1-20261214T143300Z.md`、反証 0 件（変異 2 本とも赤）。

## 関門の記録

`受入基準: … 満たす` は、偽の launchd の上でのテストで確かめたこと。本物の launchd の上での部分は上の「この環境では証明できないもの（未証明）」のとおりで、PR コメントで人間のレビューに回す。

```dev-loop-gates
周の base: cec2384815c698e83811270ec075f4365fed04c7
関門: Verifier 1 d2935b0d24fa7867cec38c67b144db7dea471b0c 反証=3
関門: /code-review 1 d2935b0d24fa7867cec38c67b144db7dea471b0c 指摘=4
関門: Verifier 2 1fab2dd2012f40e47303a31acbd430feb01241f7 反証=0
関門: /code-review 2 1fab2dd2012f40e47303a31acbd430feb01241f7 指摘=4
関門: 狭いパス 8ddfc4b0d788157ee48fe94d03222887c0c4a38a 0d76d868aff171fa368a51352e603d34a79198e2 反証=0
関門: 当て直し 3f7bc08a9e385d7fad7e02c43a69e605b5c1218e 9580f2c15c7f472fcdb03a3a727909963192cb0a 反証=0
受入基準: C3-1 満たす
受入基準: C3-2 満たす
受入基準: C3-3 満たす
受入基準: C3-4 満たす
受入基準: C3-5 満たす
受入基準: C3-6 満たす
受入基準: C3-7 満たす
受入基準: C3-8 満たす
受入基準: C3-9 満たす
受入基準: C3-10 満たす
受入基準: C3-11 満たす
受入基準: C3-12 満たす
受入基準: C3-13 満たす
受入基準: C3-14 満たす
受入基準: C3-15 満たす
受入基準: C3-16 満たす
受入基準: C3-17 満たす
受入基準: C3-18 満たす
受入基準: C3-19 満たす
受入基準: C3-20 満たす
受入基準: C3-21 満たす
受入基準: C3-22 満たす
受入基準: C3-23 満たす
受入基準: C3-24 満たす
受入基準: F7-9 満たす
受入基準: Q-D-080 満たす
受入基準: Q-D-081 満たす
受入基準: R1 満たす
マージの反映: なし
```

## 手順 8（経験の還元）

- 切り分けの層: C3 は launchd という本物を走らせられない外の仕組みに寄りかかる機能で、関門の指摘の多く（1 パス目 CR1・CR3・V2、2 パス目 CR2-2・CR2-4）は「本物の launchctl の bootout が待つか」という未証明の 1 点から出た。偽の launchd に両方の形（待つ・待たない）を最初から持たせていれば 1 パス分減った。戻し先: このリポジトリの「テストの決まり」（偽の口は、資料で決まっていない振る舞いの両方の形を持つ）——この周では直さず、PR コメントに書く。
- 失敗の教訓: Verifier の変異の実行が `--timeout` を 1 本ずつに掛けず、待ちを壊した変異で 7 分止まり、並行の周の順番待ちを止めた。2 パス目からの委譲文に「変異は 1 本ずつ `--timeout 180`・本数の上限・`&` で背景にしない」を書いたら起きなかった。焼き戻し先は dev-loop の委譲文（このリポジトリの外）——PR コメントに書く。
- 交絡: 実験の結果から述べた主張は変異の赤・緑だけで、どれも同じ観測点で陽性対照（赤）を取った。
- 効いた行: V-06（Verifier 1 パス目の反証 1・2——変異の素通り M2・M5）
- 効いた行: R-05（/code-review 1 パス目の CR3——待ちのループの変異が素通り）
- 効いた行: R-11（/code-review 1 パス目の CR1・CR2・CR4、2 パス目の CR2-1〜CR2-4）
- 効いた行: V-06（Verifier 2 パス目の素通り M2b・M5）
- この周の起票: 3 件（#83 確認の Issue Q-D-080・#84 確認の Issue Q-D-081・#87 周の途中の課題 src/service.ts の node の場所）

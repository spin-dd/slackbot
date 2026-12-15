# Issue #108 v1 C5 spin-slackbot cloud deploy

- 出所: cruise #110 の周の子（`/dev-loop:cruise 110 --absent` の起動・2026-12-15T01:34Z）。不在の周。
- 台帳の確かめた線（出所: 利用者の確認・起動時 2026-12-15T01:34:49Z）: 直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ（マージは親）, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 直す線: 既定（出所: cruise の台帳の確かめた線）
- 仕様の振る舞い: 変えない
- 依存の追加・更新: あり
- （依存のファイル package.json の `files` だけを変える。包の追加・更新は 0 件で、package-lock.json は変えない。check-deps-declared.py が package.json を依存のファイルに数えるので `あり` と宣言し、Verifier に包ごとの表（0 件なら 0 件と）を求める）
- プロパティテスト: なし（入力の空間が広い往復・冪等の不変条件は無い。2 回走らせて同じ物を載せる（境界値）は、同じ設定の 2 回の deploy の中身の一致を例のテストで見る）
- 差分テスト: なし（新しいコマンドを足す周で、振る舞いを変えない受入基準は無い）
- 生成物: なし（`dist/` はビルドの出力で main に入れない。`npm run verify` の smoke:git が src のビルドと同じかを見る。ほかに生成物の手順は無い）

## 変更範囲

触る:
- `src/cloud-deploy.ts` — C5 の本体（新規）
- `src/cli.ts` — `cloud deploy` の入口・使い方の文
- `test/cloud-deploy.test.ts` — C5-1〜C5-11 のテスト（新規）
- `worker/wrangler.json` — 受付の wrangler の設定の元（新規。秘密を書かない）
- `package.json` — `files` に `worker/src` と `worker/wrangler.json` を足す（依存は足さない）
- `scripts/pack-smoke.mjs` — tarball に受付のソースと設定の元が入ることを見る
- `.gitignore` — `.dev.vars`（wrangler の手元の秘密のファイル）を足す（前の周の記録だけの課題 CR2-5。C5-3 の「リポジトリに秘密が無い」の経路）
- `CLAUDE.md` — 受付の節（配る物に入れた・deploy の流れ・wrangler の版）
- `.claude/plans/issue-108.md` — この計画

触らない:
- `worker/src/`（#103 G1 が入口 `index.ts` を作る。C5 は既存の env.ts・deps.ts を変えない）
- `test/worker/`（#103 が触る）
- 仕様（`docs/`）。仕様の穴が出たら `docs/v1/shared/qa.csv` に起票する（そのときは範囲を足す）
- `src/check.ts`（起動の検査は `runCheck("cloud", …, { startupOnly: true })` をそのまま使う）

## 周の在り処

- ブランチ: `issue/108-cloud-deploy`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-108`
- 起点: `a288419`（origin/main）
- 周の base: `origin/main` → `a288419da296bbb24d309e33a978fab66e90fe56`

## デプロイ経路

- 無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたる（マージは親）。

## 設計（並行の周 #103 と合わせた名前。親から取り次ぎ）

- 入口 `worker/src/index.ts`（#103 が作る）・Durable Object `Reception`（binding `RECEPTION`）・Cron は 10 分以内（`*/5 * * * *`）。
- チャンネルの設定と許可リストは、Worker の平文の変数 `SLACKBOT_SETTINGS` に JSON `{"allowed_users":[…],"channels":[{"id","repo"}]}` で載せる。
- 振り分けは見出し（#103）なので、Slack と GitHub に登録する URL は deploy した受付の URL（workers.dev）1 つ。
- 秘密 4 つ（`SLACK_BOT_TOKEN`・`SLACK_SIGNING_SECRET`・`GITHUB_TOKEN`・`GITHUB_WEBHOOK_SECRET`）は、一時のフォルダ（OS の一時の場所。権限 0600）の JSON に書いて
  `wrangler deploy --config <一時>/wrangler.json --secrets-file <一時>/secrets.json` の 1 回で、コード・変数（`SLACKBOT_SETTINGS`）と一緒に載せる。一時のフォルダは成否に依らず消す。
  `--secrets-file` は wrangler 4.74.0 から（npm の wrangler の版ごとの cli.js を読んで確かめた。4.73.0 に無く 4.74.0 にある）。`whoami --json`（ログインしていなければ 0 以外）は 4.65.0 から。素の `wrangler whoami` はログインしていなくても 0 で終わる（4.173.1 の cli.js）。
- wrangler は依存に足さず、利用者の PATH の `wrangler` を使う（仕様が「`wrangler` が無い」を誤りに挙げる＝利用者が入れる前提。足すと `npm install -g` が重くなる）。4.74.0 より古ければ知らせて止まる。
- 順: 起動の検査（`runCheck` cloud・startupOnly）→ 設定を読み直す → 受付のソース（入口・設定の元）がある → `wrangler --version` → `wrangler whoami --json` → 一時のフォルダに書く → `wrangler deploy` → URL を出す。

## 受入基準

不変条件 × 経路。テストの名前は `C5-n:` で始める。

| # | 受入基準（不変条件） | 破りうる経路 | 証明手段 |
| --- | --- | --- | --- |
| C5-1 | 設定が正しければ deploy し、登録する URL を表示し 0 で終わる | CLI の入口 `cloud deploy` → 起動の検査 → wrangler の 3 呼び出し | 偽の wrangler（ProcessRunner）と偽の HTTP でテスト |
| C5-2 | `channels.yml` に mode/workdir があれば、そのチャンネルを名指し、wrangler を 1 度も呼ばない | 起動の検査の「実行の方法と作業フォルダ」 | テスト（wrangler の呼び出し 0 件） |
| C5-3 | 秘密の値が受付のコード・wrangler の設定（載せた物と一時の物）・コマンドの引数・リポジトリのどこにも無い。秘密のファイルは 0600 で、deploy の成否に依らず消える | 一時の wrangler.json・secrets.json・引数・出力・`worker/`・リポジトリの wrangler の設定・`.dev.vars` | テスト（載せた物の中身・引数・出力・ファイルの権限・消えたこと）＋ `test/worker/secrets.test.ts`（`worker/wrangler.json` を見る） |
| C5-4 | wrangler にログインしていなければ知らせて 0 以外、deploy しない | `whoami --json` が 0 以外 | テスト |
| C5-5 | 許可リストに人を足して deploy すると、載った `SLACKBOT_SETTINGS` にその人が入り、受付が反応する | deploy が載せる変数 | 偽の Cloudflare（載った版を持つ）でテスト。受付の振り分け（G1 の処理）は #103 の範囲——C5 は #103 と合わせた形で載ることを見る |
| C5-6 | deploy が途中で失敗したら、前の版（前のコード・秘密・許可リスト）のまま | 秘密を別の呼び出し（`wrangler secret put`）で先に載せる形・変数を別に載せる形 | テスト（wrangler の呼び出しが deploy 1 回だけで、失敗させた偽の Cloudflare の版が前のまま）。Cloudflare 側の原子性は未証明 |
| C5-7 | webhook の鍵が空なら名指して止まり、何も載せない | 起動の検査 | テスト |
| C5-8 | Slack に発言せず、GitHub に課題・コメント・webhook を作らず、設定のファイルを変えない | 起動の検査の HTTP・deploy の書き込み | テスト（HTTP の呼び出しの種類・設定のファイルの前後の一致） |
| C5-9 | GitHub に届かなければ GitHub のトークンを誤りとして名指し、何も載せず 0 以外 | 起動の検査の「届かなかった」 | テスト |
| C5-10 | Slack に届かなければ Slack への接続を誤りとして名指し、何も載せず 0 以外 | 同上 | テスト |
| C5-11 | `cloud/` に設定のファイルが無ければ `spin-slackbot init --cloud` を案内し 0 以外、何も載せない | 起動の検査の「設定のファイル」 | テスト |

付随（仕様の「エラー」「境界値」「呼ぶ側の分岐」から。受入基準の表の外だが同じテストで見る）:
- wrangler が無い・古い・deploy に失敗した → 知らせて 0 以外。
- 同じ設定で 2 回走らせると、同じ物を載せる。
- 配る物（npm pack）に `worker/src` と `worker/wrangler.json` が入り、入れた先から受付のソースの場所が分かる（pack-smoke）。

依存:
- Verifier が、追加・更新した包ごとの表を返す（`prompts/verifier.md` の差し込み 9。この周は 0 件のはず——package.json の差分が `files` だけで lockfile が変わらないことを確かめて 0 件と返す）。

未証明（この環境では証明できない。PR で人間に回す）:
- 本物の wrangler・Cloudflare で deploy が通ること（本物に繋がない決まり）。コードと秘密と変数が Cloudflare の側で 1 つの版として切り替わること（wrangler の cli.js では 1 回のアップロードの bindings に秘密が入る——読んだだけ）。
- 入口 `worker/src/index.ts` は #103 が作るので、この周の時点では本物の bundle は通らない（入口が無ければ C5 は知らせて止まる）。
- wrangler deploy が 0 以外で終わったときに受付が本当に前の版のままか（CR3・CR2-5）——wrangler 4.173.1 の cli.js は版の upload の後に Cron（`triggersDeploy`）を別に呼ぶので、その後で落ちた・止めたなら新しい版が動いていうる。知らせの文は「前のまま」と言い切る。

## 関門の進捗（再開点）

- 割り目（手順 4）: 割らない（cruise の周）
- 1 パス目の指摘対応の起点（1 パス目の関門に渡した時点の HEAD）: `9dd238ec4ade0496dd95c5af5b1b60f624e3865e`
- 1 パス目: Verifier（dev-loop:dev-loop-verifier・sonnet）報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-108-verifier-1-20261215T022947Z.md`／`/code-review` 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-108-code-review-1-20261215T022947Z.md`——通した: Verifier 反証 2 件・/code-review 指摘 9 件（採否は下の表。直す 1 件＝V1・CR1）
- 1 パス目の指摘対応: `0593b3e`（差分 0 行でない → 2 パス目を回す）。割り目（手順 6）: 割らない（cruise の周）
- 2 パス目: Verifier 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-108-verifier-2-20261215T023859Z.md`／`/code-review` 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-108-code-review-2-20261215T023859Z.md`
- 狭いパスの起点（2 パス目の指摘対応を始める直前の HEAD）: `0593b3eb19dd18856ba280c8354b48a755f5418f`
- 2 パス目: 通した——Verifier 反証 2 件・/code-review 指摘 6 件（採否は下の表。直す 1 件＝CR2-2。報告のファイルは返事の後に 6 件目を足した形に書き直された——両方を表に載せた）
- 狭いパスの終点（2 パス目の指摘対応の最後のコミット）: `e7126554d7096107d3d7511af04fada6a89b8c39`
- 狭いパス: Verifier（dev-loop:dev-loop-verifier・sonnet）報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-108-narrow-1-20261215T024451Z.md`——通した: 反証 0 件（自分で設計した変異 5 本が全部赤。素通り 0）
- PR: #112（https://github.com/spin-dd/slackbot/pull/112）。CI（verify・Node.js 22 と lts/*）は a312cd1 で緑。外部レビュー: 該当なし（宣言が無い）。マージは親（手順 7 は子がしない）
- 交絡を潰した手順: 実験は陽性対照の demo（V1・CR1: 直す前に 130 で残る／直した後に消える。CR2-2: 直す前に 0／直した後に 1）。同じ入力・同じ偽物で前後を比べ、違いは直した差分だけ。本物の Cloudflare・wrangler には繋いでいない（未証明に分けた）
- 形式検査: `formal-sync.py touched` は「触れたモデルは無い」（cloud-flow・decision-table・pc-flow は対応の無いモデル。C5 はどのモデルの行為も実装しない）

## 既知の限界・決着済みの論点

### 1 パス目の採否（Verifier 反証 2 件・/code-review 指摘 8 件。直す線: 既定）

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- |
| V1・CR1 | wrangler deploy の最中に Ctrl-C（SIGINT・SIGTERM）で止めると、秘密を書いた一時のフォルダが残る（try/finally だけで、node は既定でシグナルを受けるとすぐ終わる） | 示せる——scratchpad の `c108-sig/demo.mjs`（`.build/` の runCloudDeploy に、deploy の最中に自分へ SIGINT を送る偽の wrangler を渡す）で、終了 130・`<tmpRoot>/spin-slackbot-deploy-hb784M` が残った | C5-3（秘密のファイルは deploy の成否に依らず消える） | 直す |
| V2・CR5 | 出力の redact を外しても緑（偽物がどれも秘密を出さないので、出力に秘密が無いことの確かめが判別していない） | 示せない——いまの出力に秘密は出ていない（漏れる実物が無い。変異が素通りする検査の弱さ） | 無し | 残課題 |
| CR2 | npm -g の入れた先（node_modules の中）では esbuild が `./deps.js` を `deps.ts` に読み替えず、bundle が落ちる（記憶による） | 示せない——esbuild の resolver.go（`gh api repos/evanw/esbuild/contents/internal/resolver/resolver.go`）の loadAsFile は `.js`→`.ts` の読み替えに node_modules の条件を置いていない。本物の bundle は回せない（未証明に書いた） | 無し | 残課題 |
| CR3 | wrangler deploy が 0 以外でも、版の切り替えの後（Cron の更新など）で落ちたなら新しい版が動いているのに「前のまま」と言い切る | 示せない——wrangler 4.173.1 の cli.js で、版の upload の後に `triggersDeploy` を別に呼ぶのは読んだが、本物で走らせていない | 無し（C5-6 の Cloudflare 側の原子性は未証明に分けてある） | 残課題（未証明に足す） |
| CR4 | deploy は成功したが一時のフォルダを消せなかったとき、終了コードが 0 | 示せない（removeDir が投げる実物の場面を作っていない） | 無し | 残課題 |
| CR6 | `wrangler --version` の stdout が空で stderr に別の版が先に出ると、それを wrangler の版と読む | 示せない（そう出す wrangler の実物が無い） | 無し | 残課題 |
| CR7 | pack-smoke は入れた先の worker/src を見ていない（CLAUDE.md の追記より狭い） | 示せる（scripts/pack-smoke.mjs は入れた先で wrangler.json だけを見る） | 無し（付随で受入基準の表の外） | 残課題 |
| CR9 | チャンネルの設定と許可リストを平文の変数 1 つに詰めると、Cloudflare の変数の上限（1 つ 5 KB。developers.cloudflare.com/workers/platform/limits/）を超えたチャンネル・人の数で deploy が拒まれる（仕様の「チャンネルの数に上限を置かない」と合わない） | 示せない——上限は資料で読んだが、本物の Cloudflare で拒まれるのを走らせていない（約 90 チャンネル・数百人で超える計算） | 無し（C5-1〜C5-11 の外。仕様の呼ぶ側の分岐「量が上限を超える: 該当なし」との食い違い） | 残課題 |
| CR8 | 付随のテスト 9 本の名前が「C5:」で、テストケースの番号で始まっていない（CLAUDE.md「テストの決まり」） | 示せる（test/cloud-deploy.test.ts の名前） | 無し | 残課題 |

- 直した V1・CR1: deploy の間だけ止める口（`StopSignals`。本物は real.ts の createRealStopSignals）で SIGINT・SIGTERM・SIGHUP を受け、node の既定の止め方をさせず、wrangler が終わってから一時のフォルダを消して 0 以外で終わる。
  陽性対照: 直す前は demo.mjs で終了 130・一時のフォルダが残った（赤）。直した後は同じ demo.mjs に本物の止める口を渡して、戻り値 1・`tmpRoot の中身 = []`（緑）。
  （訂正: 「0 以外で終わる」は wrangler も止まった（Ctrl-C は前面の wrangler にも届く）ときだけ。node にだけ届いた SIGTERM で wrangler が 0 で終われば 0 で終わる——2 パス目の CR2-1。守ったのは C5-3 の「一時のフォルダが消える」）テスト `C5-3: deploy の最中に止める知らせ（SIGINT・SIGTERM）…` を足した。
### 2 パス目の採否（Verifier 反証 2 件・/code-review 指摘 6 件。直す線: 既定）

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- |
| CR2-2 | 一時のフォルダを消せないと、秘密の secrets.json が残ったまま deploy の成功として 0 で終わる（1 パス目の CR4 を「示せない」とした理由が誤り——DeployFs を差し替えれば示せる） | 示せる——/code-review の `c108-cr2/rm-fail.mjs`（removeDir が EBUSY を投げる）で戻り値 0・tmpRoot に `spin-slackbot-deploy-whfd9c` が残った | C5-3（秘密のファイルは成否に依らず消える。消せないなら、それを成功として返さない） | 直す |
| V2-2・CR2-1 | 止める知らせを受けても、node にだけ届いた SIGTERM で wrangler が 0 で終わると「止まった」と「deploy した」を両方出して 0 で終わる。書き込み中の数 ms に届いた知らせの後も deploy を始める | 示せる（`c108-cr2/term-ok.mjs`・Verifier の demo2） | 無し（一時のフォルダは消える。C5-3 は保たれる） | 残課題 |
| CR2-3 | deploy の間は Ctrl-C を何度押しても終わらず、wrangler が止まらなければ SIGKILL しか無い（SIGKILL では消えない） | 示せない（止まらない wrangler の実物が無い） | 無し | 残課題 |
| V2-1・CR2-4 | CLI の本物の配線 `signals: c.signals ?? createRealStopSignals()` をテストが踏まない（何もしない口に替えても 460 件緑） | 示せる（変異が緑・Verifier の demo3 が陽性対照） | 無し（いまの配線は正しい。テストの弱さ） | 残課題 |
| CR2-6 | `.gitignore` は `.dev.vars` だけで、wrangler 4 が `.dev.vars` の無いときに読む設定の隣の `.env`・`.env.local` を無視していない（開発者が worker/.env に秘密を書くと git に入りうる） | 示せない（秘密が入った実物は無い。開発者がそう置く手順も無い） | 無し | 残課題 |
| CR2-5 | deploy の途中の Ctrl-C でも「前のまま動いている」と言い切る（CR3 の言い切りが新しい経路から届く） | 示せない（版の upload の後の Ctrl-C を本物で走らせていない） | 無し | 残課題（CR3 と一緒に未証明に足す） |

- 直した CR2-2: deploy が通っても、一時のフォルダを消せなかったら 0 以外で終わる（成功の文と、手で消す場所は出す）。テスト `C5-3: deploy は通ったが秘密を書いた一時のフォルダを消せなければ…` を足した。
  陽性対照: 直す前は rm-fail.mjs で戻り値 0（赤。/code-review の実行）。直した後は同じ rm-fail.mjs で戻り値 1（緑）。
- 低い観察（Verifier。反証に数えない）: `loggedIn = true` に固定する変異が緑（偽物の未ログインは常に code 1）・版の比較の `>`→`>=` は等価変異。

```dev-loop-gates
周の base: a288419da296bbb24d309e33a978fab66e90fe56
関門: Verifier 1 9dd238ec4ade0496dd95c5af5b1b60f624e3865e 反証=2
関門: /code-review 1 9dd238ec4ade0496dd95c5af5b1b60f624e3865e 指摘=9
関門: Verifier 2 0593b3eb19dd18856ba280c8354b48a755f5418f 反証=2
関門: /code-review 2 0593b3eb19dd18856ba280c8354b48a755f5418f 指摘=6
関門: 狭いパス 0593b3eb19dd18856ba280c8354b48a755f5418f e7126554d7096107d3d7511af04fada6a89b8c39 反証=0
受入基準: C5-1 満たす
受入基準: C5-2 満たす
受入基準: C5-3 満たす
受入基準: C5-4 満たす
受入基準: C5-5 満たす
受入基準: C5-6 未証明
受入基準: C5-7 満たす
受入基準: C5-8 満たす
受入基準: C5-9 満たす
受入基準: C5-10 満たす
受入基準: C5-11 満たす
マージの反映: なし
```

## 手順 8

- 受入基準の判定: C5-1〜C5-5・C5-7〜C5-11 は差し替えの口のテストで満たす（Issue の「テスト」の節のとおり）。C5-6 は C5 の側（コード・秘密・設定を wrangler deploy の 1 回で載せ、別に載せない）をテストで確かめたが、
  Cloudflare の側で 1 つの版として切り替わるか（wrangler は版の upload の後に Cron を別に呼ぶ——CR3・CR2-5）は本物で走らせていないので未証明（PR で人間に回す）。
- 切り分けの層: 戻す学びなし——C5 は親 Issue の 1 行どおりで、#103 との名前の合わせは親の取り次ぎで済んだ。
- 焼き戻す学び: CLAUDE.md の受付の節に、配り方・deploy の流れ・wrangler の版の下限・`whoami --json` を書いた（この PR に入れた）。ほかに焼き戻す学びなし。
- 振り分け（found-lines。直す線: 既定。周の途中の課題 = 台帳に足して直す）: 残課題・狭いパスの指摘は全部「記録だけ」——どれも (a) 実物で失敗を示せないか、示せても実際の利用でまず起きない形（node にだけ SIGTERM を送る・removeDir 以外・90 チャンネル超・開発者が worker/.env に秘密を書く）か、利用者に見える誤りでない（テストの弱さ・テストの名前）。直すの行は 0 件。捨てた行は CR2（esbuild の resolver.go で成り立たないと確かめた——ただし本物の bundle は未証明なので「記録だけ」に置く）。
- この周の起票: 0 件
- 効いた行: V-03（V1: 秘密の一時のフォルダの「消える」を事実として確かめ、Ctrl-C で残ると示した）
- 効いた行: V-06（V2: redact を外す変異が素通りすると陽性対照つきで示した）
- 効いた行: R-06（CR2: 未証明の分類に bundle の理由が足りないと挙げた）
- 効いた行: R-02（CR3・CR7・CR2-5・CR2-6: 記述・知らせの文が事実と違いうると挙げた）
- 効いた行: V-01（V2-1: 本物の止める口の配線をどのテストも判別していないと示した）
- 効いた行: R-01（CR2-1・CR2-3: 止める知らせのテストが「0 以外で終わる」を判別していないと示した）
- 効いた行: R-04（CR2-2: 決着の理由「示せない」を、差し替えの口で当てて覆した）
- 効いた行: R-05（CR2-4: 本物の配線の変異が緑のままと示した）


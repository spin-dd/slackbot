# Issue #28 の計画: 土台（TypeScript の npm パッケージ・テストの差し替えの口・verify の手順）

## 周の在り処

- ブランチ: `issue/28-foundation`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-28`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット・周の base: `ee01786e026c6b4f432b2b86d80639c3127a3c48`
- cruise の周（親 #39）。不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。台帳は親だけが書く。
- 版: このリポジトリに PR ごとに版を上げる決まりは無い（`package.json` の `version` は `0.1.0` で始め、周ごとには上げない）。

## 使った線と出所

出所: cruise の確かめた線（台帳 `issue-39`。利用者の確認（起動時・2026-12-14T07:28:01Z）、`周の途中の課題` は利用者の確認（再開時・2026-12-14T07:30:42Z））

- 直す線: 既定
- 仕様の穴: 推奨で決めて起票（起票先は Issue 本文のとおり `docs/v1/shared/qa.csv`・起票元 `開発`）
- 実機確認: 止まる
- マージ: 関門を通ればマージ（マージは親がする。子はしない）
- 周の途中の課題: 台帳に足して直す（台帳に足すのは親。子は起票して報告する）
- マージ前の判断: 推奨で決めて起票（古い値）
- 割り目: 割らない（cruise の周）

## 変更範囲

触る:

- `package.json` — bin・scripts・devDependencies
- `package-lock.json` — 依存の固定
- `tsconfig.json` — 型の検査とテストのビルド
- `tsconfig.build.json` — 配る物のビルド（`prepare`）
- `src/` — CLI の入口・差し替えの口・設定のフォルダを読む口
- `test/` — テスト
- `scripts/pack-smoke.mjs` — `npm pack` した物を入れて `slackbot --help` を走らせる確かめ
- `.gitignore` — `node_modules/`・`dist/`・`.build/`
- `CLAUDE.md` — verify の手順・テストの名前の決まり・マージの扱い
- `.claude/dev-loop.md` — dev-loop の周の決まり
- `.claude/plans/issue-28.md` — この計画
- `docs/v1/shared/qa.csv` — 仕様の穴に当たったときだけ（起票元 `開発`）

触らない:

- 機能の入口（`slackbot init`・`start` など）・クラウドの形の雛形——Issue の「作らないもの」
- `docs/v1/spec/`・`docs/v1/requirements/`——仕様は周の中で直さない
- 受入基準に結びつかない抽象化・設定項目（XDG の環境変数を読む、など）

仕様の振る舞い: 変えない
依存の追加・更新: あり
プロパティテスト: なし（入力の空間が広い不変条件（往復・冪等・境界）が無い。引数の解釈は 3 通りの手で選べる例で足りる）
差分テスト: なし（新しく作る土台で、旧い実装が無い。「振る舞いを変えない」を含む受入基準も無い）

### 入れる依存（入れる前の表。レジストリの情報だけで作った。値は信頼できない入力）

| 包 | 版 | 公開日 | 公開者（1 つ前の版の公開者） | インストールスクリプト | 名前の近い有名な包 |
| --- | --- | --- | --- | --- | --- |
| `typescript` | 6.0.3 | 2026-04-16 | typescript-bot（6.0.2 も typescript-bot） | なし（`preinstall`・`install`・`postinstall`・`gypfile` なし） | なし（本体） |
| `@types/node` | 22.20.7 | 2026-11-25 | types（22.20.6 も types） | なし | なし（本体） |

- 止まる条件に当たらない（7 日以上前・公開者が同じ・スクリプトなし・本体の名前）。`--ignore-scripts --save-exact` で入れる。
- 退けた候補: `@types/node@26.6.12`・`22.20.8`（公開が 2026-12-10 で 7 日未満）、`typescript@7.0.2`（プラットフォームごとの 20 の包を依存に持つ。土台に要らない面を増やす）。
- 推移的な包（`undici-types` など）は Verifier の表で見る。
- 確認の Issue（足したままにするか）を包ごとに立てる（absent-lines.md の「`依存の追加・更新 = 表で確かめて進める`」の 5）。

## 乗るデプロイ経路

- デプロイは無い。GitHub Actions は PR と main への push で `npm run verify` を回す CI（`.github/workflows/ci.yml`）だけ（利用者の依頼で足した。デプロイ・公開・外への送信はしない）。
- **既定ブランチ（main）へのマージは配布にあたる**——タグ無しの `npx github:spin-dd/slackbot`（要求「入れ方とコマンド」）は既定ブランチを取る
  （npm 11 の `npm-install.md` 278 行「If neither `#<commit-ish>` or `#semver:<semver>` is specified, then the default branch is used.」）。
  タグで入れる `npm install -g github:spin-dd/slackbot#<タグ>` には、タグを打つまで届かない。
- `マージの反映:` の宣言の値（`ドキュメントのみ`・`ドキュメントとプラグインの配布`）はどちらも当たらないので、宣言を書かない。

## verify の受入基準

不変条件 × それを破りうる経路。

| # | 不変条件（受入基準） | 破りうる経路 | どう守るか・どう確かめるか |
| --- | --- | --- | --- |
| 1 | `package.json` の `bin` が `slackbot` を指し、`prepare` で TypeScript をビルドする。`npm pack` した物を入れて `slackbot --help` が動く | (a) `npm pack`（`prepare` が走る）→ tarball を `--prefix` に入れる (b) git から入れる（`npm install -g github:…#<タグ>`・`npx github:…`。devDependencies を入れて `prepare`）——ここでは `git+file://` の手元の clone で代える (c) `dist/` が古いまま pack される (d) shebang・実行の権限が抜ける | `scripts/pack-smoke.mjs` が (a) を毎回回す（`npm run verify` に入る）。(b) は Verifier と手で `npm install --prefix <tmp> git+file://<worktree>` を 1 回回す。(c) `prepare` が毎回ビルドする。(d) 入れた `bin/slackbot` を走らせる |
| 2 | テストを全部回す 1 本のコマンド（`npm test`）と型の検査（`npm run typecheck` = `tsc --noEmit`）が通る | テストのファイルが拾われない（glob 漏れ）・型の検査がテストを含まない | `npm test` の件数を見る。`tsconfig.json` が `src`・`test` を含む |
| 3 | Slack・GitHub（`gh`）・Claude Code（`claude -p`）・時計・プロセスの呼び出しを、テストで差し替えられる口がある。テストが本物に繋がらない | (a) 機能のコードが `child_process`・`Date`・`setTimeout`・`fetch` を直に呼ぶ (b) テストが本物の実装を作る（`createRealDeps`） (c) `gh`・`claude` が本物のプロセス呼び出しを通る | 口は `src/deps.ts` の `Deps`（`clock`・`proc`・`slack`・`github`・`claude`）。`github`・`claude` は `proc` の上に作り、テストは偽の `proc` を渡して呼んだ引数を見る。本物の実装は環境変数 `SLACKBOT_NO_REAL=1` のとき作ると投げ、`npm test` はそれを付けて回す（陽性対照のテストあり） |
| 4 | 設定と秘密を、入れた先のフォルダに置かない（`~/.config/slackbot/` を読む口だけ作る） | (a) 入れた先（`dist/` の隣）からの相対パスで読む (b) cwd からの相対で読む (c) HOME が無い | `configDir(home)` は HOME から `~/.config/slackbot` を作る。テストで、入れた先の下にならないこと・偽の HOME の下のファイルを読むこと・無いファイルは `undefined` を見る |
| 5 | verify の手順（テスト・型の検査・ビルドを全部回すコマンド）を `CLAUDE.md` に書き、`.claude/dev-loop.md` に周の決まり（verify・deploy は無し・マージの扱い）を書く | 書いたコマンドが実在しない・全部を回さない | `npm run verify` を `CLAUDE.md` の手順どおりに走らせて緑を見る。`.claude/dev-loop.md` の記述が事実（npx の既定ブランチ）と合うか |
| 6 | 機能の Issue のテストの名前に、仕様のテストケースの番号を入れる決まり（`test("F1-3: …")`）を `CLAUDE.md` に書く | 書いた例が仕様の番号の形と食い違う | `docs/v1/spec/*.md` のテストケースの番号の形と照らす |
| 7 | Verifier が、追加した包ごとの表（名前・版・公開日・公開者・インストールスクリプト・名前の近い有名な包）を返す（dependencies.md） | 推移的な包の見落とし | lockfile の全部の包を表に載せる |

必須要件の掛け算: 受入基準を Verifier と `/code-review` の両方に渡す × 1 パス目・2 パス目 = 4 つの受け渡し（2 パス目が「該当なし」なら 2 つ）。

### この環境で証明できないもの（未証明）

- 1 (b) の GitHub からの取得（`github:spin-dd/slackbot#<タグ>`）そのもの——タグも push 済みの main も無い。`git+file://` の手元の clone で同じ仕組み（git の依存で devDependencies を入れて `prepare`）を確かめるが、GitHub の取得の経路は確かめられない。

### 生成物

- `package-lock.json`（npm が作る。鮮度: `npm ci --ignore-scripts` が通り、`npm install --package-lock-only --ignore-scripts` で差分が出ない）
- `dist/`・`.build/` はビルドの出力で、コミットしない（`.gitignore`）。`prepare` が毎回作る。

## 未解決の判断・確認待ち

- 最低の Node.js の版（`engines`）は仕様に無い。利用者の業務に関わらない内部の値なので穴ではない——`>=22`（今の LTS。`node --test` の glob を使う）に決めた。
- 使い方の誤り（引数なし・知らないサブコマンド・知らない指定）の終了コードの値は実装で決める（cli.md「共通」Q-S-059）——`2` に決めた。

## 実機確認（手順 5。著者が回したもの）

- `npm run verify`（run-serial 越し）: 緑。テスト 16 件（2 パス目の直しの後は 17 件）・失敗 0、pack-smoke 緑（tarball の files 8 件、`dist/` と `package.json`・`README.md`・`LICENSE` だけ）。
- 生成物の鮮度: `npm install --package-lock-only --ignore-scripts` で `package-lock.json` の `bin` が `dist/cli.js` のまま古かった（`bin` を `dist/bin.js` に直した後に入れ直していなかった）——直してコミットした。直した後は差分なし。
- 1 (b) git から入れる経路（手元の clone の `git+file://…#<SHA>` で代えた）:
  - `npm install --prefix <tmp> git+file://…`（global でない）: 緑。devDependencies を入れて `prepare` がビルドし、`node_modules/.bin/slackbot --help` が 0。
  - `npx --yes git+file://… --help`: 緑。
  - **`npm install -g --prefix <tmp> git+file://…#8957240`: 赤**——`git dep preparation failed`・`sh: tsc: command not found`（npm 11.19.1・node 26.8.2）。
    pacote が prepare の前に走らせる `npm install --include=dev …` に、外の `npm install -g` の `npm_config_global=true` が環境変数で引き継がれ、clone の中に devDependencies が入らない（ログの `placeDep ROOT slackbot` が global の置き場所に入れている）。
  - 交絡の候補「`--prefix` を付けたせいで起きた」を潰す: `npm run e --global`（prefix を渡さない）でも子の環境に `npm_config_global=true` が出る（陽性対照: `--global` を外すと出ない）。prefix の有無に依らず同じ環境変数が引き継がれる。
    **既定の prefix での `npm install -g github:…` そのものは走らせていない**（利用者の機械の global に入れることになる）——未証明として PR コメントに書く。
  - `prepare` を「typescript が無ければ `npm ci --global=false` で入れてからビルドする」スクリプトにする直しを試したが、`-g --prefix` の結果が `package.json` も `dist/` も無い壊れた置き場所になり（npm 11.19.1 の allowScripts の警告も出た）、直らなかった——コミット e47ac5c を捨てた（push していない）。
  - **受入基準 1 の文面（`bin`・`prepare` でビルド・`npm pack` した物で `--help`）は満たす。** 要求「入れ方とコマンド」の `npm install -g github:…#<タグ>` が今の npm で落ちることは、この周の受入基準の外の課題として振り分ける（直す・利用者の判断。手順 8）。
- 形式検査のモデル: `formal-sync.py touched` は「触れたモデルは無い」（3 つとも `実装の対応` が無い。この周はモデルの行為を実装していない）。

## 関門の進捗（再開点）

- 割り目（手順 4・手順 6）: 割らない（cruise の周）
- 1 パス目: Verifier（sonnet）反証 2 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-28-verifier-1-20261214T073950Z.md`／/code-review（medium）指摘 4 件・報告は完了の通知の本文（報告のファイルは書かれなかった）。差し戻し: 手順 4 へ 1 回（P1-1・P1-2・P1-4・P1-5 を直した。d447c72）
- 1 パス目の指摘対応の差分: 0 行でない（6 ファイル）→ 2 パス目を回す。残っているのは Verifier 2 と /code-review 2 の両方
- 2 パス目: Verifier（sonnet）反証 2 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-28-verifier-2-20261214T074500Z.md`／/code-review（medium）指摘 5 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-28-code-review-2-20261214T074500Z.md`
- 2 パス目の指摘対応: P2-1〜P2-4 を直した。狭いパスの起点 `5ba514f1de67bdb506559f6408a07d925a26db19`・終点 `22ef4c814009db5a03cbfbeb63dee6e17a298a72`。著者の陽性対照: 直した後に `*.spec.ts` を足す → rc=1、テストを全部 skip にする → rc=1「通ったテストが 0 件」、既定の HOME を `process.cwd()` にする → fail 1（直す前は P2-3 が pass 17・P2-1 と P2-2 は関門が緑を示した）
- 狭いパス: 反証 2 件（R1 拾われないテストの名前・R2 失敗の経路で一時フォルダが残る）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-28-narrow-1-20261214T074841Z.md`。R1 は受入基準 2 を破るので、マージ前の判断「直してからマージする」で直した（起点 6f0a9ea・終点 66656b7。直す前は 4 つの名前が rc=0、直した後は rc=1）
- 当て直し（1 回）: 反証 3 件（N1 動的な require は拾わない・N2 src/ の *.test.ts は拾わない・N3 シグナルで止めると一時フォルダが残る）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-28-narrow-2-20261214T075137Z.md`。直さずに PR コメントで人間に渡す
- 受入基準 1 は未証明: GitHub からの取得そのものは確かめられない。手元の git の global の形は落ちる（#40）
- CI の追加（利用者の依頼・2026-12-14T08:11:30Z）: `.github/workflows/ci.yml`（Node.js 22 と LTS で `npm ci --ignore-scripts` → `npm run verify`。Actions は SHA で固定: actions/checkout v7.0.1 `3d3c42e5…`・actions/setup-node v7.2.0 `8fccf151…`）。当て直し 1 回: 反証 0・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-28-reverify-ci-20261214T081144Z.md`。PR の CI は fa04cbe で 2 本とも緑（Node 22 でも 17 件通った）。所見: setup-node v7.2.0 の公開者が前の版から替わった（actions 組織の中・verified の commit）
- この周の起票: 4 件（#40・#41 は周の途中の課題、#42・#43 は依存の確認）
- 効いた行: Verifier の外の写しでの変異（P1-1・P2-1・R1 をそれぞれ赤で示した）／/code-review の「とくに見てほしいこと」（P2-2・P2-3）
- 2 パス目で再導出した経路: `scripts/run-tests.mjs` が受入基準 2 の新しい入口（`npm test` の本体）。`config.read` が中のフォルダを受けるようになり、受入基準 4 の経路に「`..` を含む名前・絶対パスの名前で外に出る」が増えた。新しい未証明・生成物は無い
- 実験: 上の「実機確認」の global の git の経路（交絡の候補と潰した手順はそこ）

```dev-loop-gates
周の base: ee01786e026c6b4f432b2b86d80639c3127a3c48
関門: Verifier 1 99baf3cbf8081d373f1d2c1b3359ec96b50a1459 反証=2
関門: /code-review 1 99baf3cbf8081d373f1d2c1b3359ec96b50a1459 指摘=4
関門: Verifier 2 5ba514f1de67bdb506559f6408a07d925a26db19 反証=2
関門: /code-review 2 5ba514f1de67bdb506559f6408a07d925a26db19 指摘=5
関門: 狭いパス 5ba514f1de67bdb506559f6408a07d925a26db19 22ef4c814009db5a03cbfbeb63dee6e17a298a72 反証=2
関門: 当て直し 6f0a9ea10830153bd9cbad261e4d82d3055e0c34 66656b7b979a90a21b432ea49f480dd75bd0f282 反証=3
関門: 当て直し 6b4238f038be49f8d5b9ca501de02dcf32e06592 fa04cbe8f8f2c724903bab10a2c05e66b4cbbb96 反証=0
受入基準: 1 未証明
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
| 最低の Node.js の版 | `engines` を `>=22` にした（採った） | 仕様に無い内部の値（利用者の業務に関わらない）。`node --test` の glob を使う。手元は 26.8.2 で確かめた |
| 使い方の誤りの終了コード | `2`（採った） | cli.md「共通」が値を実装に任せている（Q-S-059） |
| `claude -p` に依頼の文を渡す形 | 標準入力で渡す（採った） | 口の形だけを決めた。本物の `claude` を走らせるのは機能の Issue で、この周では本物に繋がない（受入基準 3） |
| 本物の Slack の口 | 送ると「まだ無い」と投げる（採った） | 接続（Socket Mode）は C2 の Issue が足す。この周は口の型と差し替えだけ（Issue の「作らないもの」） |
| `typescript@7.0.2` | 採らなかった | プラットフォームごとの 20 の包を依存に持ち、土台に要らない面を増やす。6.0.3 は依存なし |
| `npm install -g github:…`（global）が `prepare` で落ちる | この周では直さない（受入基準 1 の文面の外）。手順 8 で振り分ける | 上の「実機確認」。受入基準 1 の文面は `npm pack` した物で確かめるもので、それは緑。直し方（タグに `dist/` を含める・配り方を変える）は既にした回答（Q-F-004「prepare でビルド」）か要求を変える |
| 設定のフォルダに XDG（`XDG_CONFIG_HOME`）を使うか | 使わない（採らなかった） | 要求が `~/.config/slackbot/` と書いている |

（関門の指摘と採否は、この下に 1 件 1 行で足す）

### 1 パス目の採否の表

関門 1 パス目の起点（先に渡した関門の時点の HEAD）: `99baf3cbf8081d373f1d2c1b3359ec96b50a1459`

| # | 指摘 | 出所 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- | --- |
| P1-1 | テストが 0 件でも `npm test`・`npm run verify` が緑（`tsconfig.json` の `include` から `test` を外す変異で pass 0・rc=0） | Verifier 1 | 示せる（Verifier の変異。陽性対照: 戻すと pass 16） | 2（経路「glob 漏れ」） | 直す |
| P1-2 | `CLAUDE.md`・`.claude/dev-loop.md` が `npm install -g github:…#<タグ>` を、今の npm で落ちることを書かずに入れ方として案内している | Verifier 1 | 示せる（`npm install -g --prefix <tmp> git+file://…` が rc=127・`tsc: command not found`） | 5（書いたことが事実と合う） | 直す（文書に今の npm で落ちることと起票した Issue を書く。落ちることそのものは受入基準 1 の文面の外——手順 8 で振り分ける） |
| P1-3 | 本物のプロセスの口が、子が標準入力を読まずに終わると EPIPE の未処理の `error` で落ちる | /code-review 1 | 示せる（`dist/real.js` で `true` に 20MB を渡すと `Unhandled 'error' event`・rc=1） | 無し（受入基準 3 は口と差し替えで、本物の口の頑丈さは含まない） | 残課題（手順 8 で振り分け） |
| P1-4 | `configDir` が相対の HOME を受け、設定のフォルダが cwd からの相対になる | /code-review 1 | 示せる（`configDir(".")` → `.config/slackbot`） | 4（経路 (b) cwd からの相対で読む） | 直す |
| P1-5 | 設定の口が `cloud/.env` のような設定のフォルダの中の下位のフォルダを読めない（cli.md はクラウドの形の設定を `~/.config/slackbot/cloud/` に置く） | /code-review 1 | 示せる（`store.read("cloud/.env")` が投げる） | 4（`~/.config/slackbot/` を読む口が、そのフォルダの中の仕様にある置き場所を読めない） | 直す |
| P1-6 | `ProcessRunner` に止める口（AbortSignal・時間の上限）が無く、シグナルで終わった回を `code: 1` にする | /code-review 1 | 示せない（F5 の機能がまだ無い。口の形の将来の不足） | 無し | 残課題 |

- /code-review 1 パス目は、渡した文面のファイル（`cr1-handoff.md`）を起動の後に書いたため、体が読めなかった（「ファイルが無い」と返した）。体は計画ファイルの受入基準と既知の限界を読んでレビューした。報告のファイルは書かれず、報告は完了の通知の本文で届いた（欠票ではない）。2 パス目は文面のファイルを先に書いてから起こす。

### 2 パス目の採否の表

狭いパスの起点（2 パス目の指摘対応を始める直前の HEAD）: `5ba514f1de67bdb506559f6408a07d925a26db19`

| # | 指摘 | 出所 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- | --- |
| P2-1 | `test/` の `*.spec.ts` は `npm test` に拾われず、落ちるテストを足しても緑（`.test.ts` の決まりも書いていない） | Verifier 2（R2） | 示せる（Verifier の変異 M3。陽性対照: 単独の `node --test` では落ちる） | 2（経路「テストが拾われない」） | 直す |
| P2-2 | テストのファイルはあるが、テストが 0 件（全部消えた・全部 skip）でも緑。`CLAUDE.md`・`run-tests.mjs` の「0 件なら落ちる」は誤り | /code-review 2 | 示せる（/code-review が外の写しで当てた: テストの無いファイルと skip だけで pass 1 相当・rc=0） | 2・5（書いたことが事実と合う） | 直す |
| P2-3 | 既定の HOME の枝（`options.home ?? homedir()`）を `process.cwd()` に変えてもテストが緑 | /code-review 2 | 示せる（著者が外の写しで当てた: `options.home ?? process.cwd()` で pass 17・fail 0） | 4（経路 (b) cwd からの相対で読む） | 直す |
| P2-4 | `CLAUDE.md`・`.claude/dev-loop.md` に起票した Issue の番号が無く、原因を事実として書いている（既定の prefix は走らせていない） | /code-review 2 | 示せる（番号の無い文面。P1-2 で「起票した Issue を書く」と決めた直しが入っていない） | 5 | 直す（#40 を書き、原因は「推定」と書く） |
| P2-5 | `config.read("..env")` が中のファイルなのに投げる（`startsWith("..")` が名前の先頭と親への移動を分けない） | Verifier 2（R1）・/code-review 2 | 示せる（`"..env" THROW`） | 無し（仕様にある設定のファイルは `.env`・`channels.yml`・`cloud/` で、`..` で始まる名前は無い） | 残課題 |
| P2-6 | 機能のコードが `child_process`・`fetch`・`Date` を直に呼ぶことを止める検査が無い（`CLAUDE.md` の決まりだけ） | /code-review 2 | 示せない（いまの `src/` に直の呼び出しは `real.ts` のほかに無い。将来の形） | 無し | 残課題 |

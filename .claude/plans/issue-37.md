# Issue #37 の計画: C4 slackbot check

## 周の在り処

- ブランチ: `issue/37-slackbot-check`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-37`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`。#40 の PR #50 のマージ後）
- 起点コミット: `c050bf0`
- 周の base: `c050bf06891aaf90d28cbfae31bb0b73f0146d60`（`prepare-worktree.sh` の出力のまま）

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 39 --absent` の起動・2026-12-14T07:29Z）。cruise #39 の子として回す（台帳は親だけが書く・マージは親がする）。
- 台帳の確かめた線（出所: 利用者の確認——起動時 2026-12-14T07:28:01Z ＋ 再開時 07:30:42Z ＋ 再開時 08:00:20Z。マージ前の判断は 2026-12-14T08:17Z の利用者の指示で新しい値へ）:
  直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。
- 親の判断（2026-12-14T09:06:17Z の親の依頼。親は利用者の指示「判断が必要な物は推奨値で進めて、要確認課題をつくってください」で推奨を採った）:
  YAML を読む部品を dependencies に 1 つ足す（下の「依存」）。C4-7 の確かめ方は仕様の穴として推奨で決めて起票する（下の「仕様の穴」）。
  `src/deps.ts`・`test/fakes.ts` は並行の周 #31 が触るので触らず、check が使う口は `src/check.ts` に閉じ、本物は `src/real.ts` の末尾に別の塊で足す。

## 変更範囲

触る:
- `src/check.ts` — C4 の本体（設定を読む・項目ごとに確かめる・1 行ずつ出す）。`.env`・`channels.yml` の読み方と、check が使う口（HTTP・git・realpath）の型もここに閉じる（#31 と同じものを作りうるので共有のモジュールを新しく作らない。後で寄せる）
- `src/cli.ts` — `check`・`check --cloud` の入口と使い方。check は非同期なので `main` は `number | Promise<number>` を返す
- `src/bin.ts` — `main` の Promise を待って終了コードにする
- `src/real.ts` — 末尾に本物の HTTP の口（`fetch`）を別の塊で足す
- `test/check.test.ts` — C4-1〜C4-19 のテスト
- `package.json`・`package-lock.json` — dependencies に `yaml`（下の「依存」）
- `docs/v1/shared/qa.csv` — 仕様の穴の行 Q-D-002 を足す（起票元 開発）
- `.claude/plans/issue-37.md` — この計画

触らない:
- `src/deps.ts`・`test/fakes.ts`（並行の周 #31 が触る）・`src/config.ts`（読む口 `createConfigStore` はそのまま使う）・`src/init.ts`
- `docs/` の仕様の本文（qa.csv に 1 行足すほかは触らない）
- C2（`start`）の起動の検査——同じ項目を使うが、C2 の周が `check.ts` の関数を使うか寄せるかを決める
- README（D1 の範囲。check の説明は D1 の周）

仕様の振る舞い: 変えない
依存の追加・更新: あり
プロパティテスト: なし（境界のある入力は時間の上限の 1 つだけで、仕様が値を名指し（C2-9）しているので例で全部選べる。ほかの項目は有る無し・形の組で例で選べる）
差分テスト: なし（新しく作る機能で、旧い実装が無い。「振る舞いを変えない」を含む受入基準も無い）

### 依存（包ごとの表。入れる前にレジストリの情報だけで作った。`npm view yaml@2.9.1 --json`・`npm view yaml@2.9.0 --json`）

| 名前 | 版 | 公開日 | 公開者 | 1 つ前の版の公開者 | インストールスクリプト | 名前の近い有名な包 |
| --- | --- | --- | --- | --- | --- | --- |
| yaml | 2.9.1（固定） | 2026-09-11T20:30:10Z（7 日より前） | eemeli | eemeli（2.9.0・2026-05-11） | 無い（preinstall・install・postinstall・gypfile なし。dependencies も無い） | `yaml` 自体がその名前の有名な包（`js-yaml`・`yamljs`・`yml` は別の包で、名前を取り違えて入れたものではない） |

- 止まる条件（`absent-lines.md` の「依存の追加・更新 = 表で確かめて進める」の 2）のどれにも当たらない。入れ方は `npm install --ignore-scripts --save-exact yaml@2.9.1`。
- 確認の Issue を 1 件立てる（足したままにする【推奨】／戻す）。

### 実装で決めたこと（仕様が実装に任せたもの）

- 知らせる文の文言（Q-S-028）。1 行の形は `[通った] 項目` ／ `[誤り] 項目: 何が誤りか。直し方: …（説明: 用語の説明。Slack の画面: どこで値を取るか）` ／ `[届かなかった] 項目: …`。止まったときの終了コードは 1（`EXIT_FAILURE`。Q-S-059）。
- 確かめなかった項目（無いファイル・読めないファイルに依る項目）は 1 行も出さない（名指さない）。
- `.env` の読み方: 空行と `#` で始まる行を飛ばし、最初の `=` の前を名前・後を値とし、前後の空白を除く。同じ名前は後の行が勝つ（C2-24）。値の前後を同じ引用符（`"` か `'`）が囲めば外す。`=` の無い行は行の番号だけを名指す（値を出さない。P-1）。
- 空白は Unicode の White_Space（request.md の「空白」。U+200B・U+FEFF を含まない）。
- `channels.yml` の一番上が対応表でない（並び・文字列など）ときは「読めない」と同じに扱い、`channels.yml` に依る項目を確かめない。数値の値は文字列にして読む。
- Slack への接続: PC の形は `auth.test`（bot のトークン）と `apps.connections.open`（アプリのトークン。接続の URL を受け取るだけでつながない）、クラウドの形は `auth.test`。`ok:false` で `invalid_auth`・`not_authed`・`token_revoked`・`token_expired`・`account_inactive`・`not_allowed_token_type` は「拒んだ」（誤り）。そのほかの `ok:false`（`missing_scope` など）も「誤り」（設定の誤りで、走らせ直しても直らない。P2-C6 で計画をコードに合わせた）。通信の失敗・5xx・429 は「届かなかった」。
- チャンネルへの参加: `conversations.info` の `channel.is_member`。`channel_not_found` は誤り（加わっていないか ID の誤り）。bot のトークンが無い・空・拒まれたときは確かめない（トークンの項目が名指す）。`auth.test` が届かなければ、チャンネルごとに届かなかったと出す。
- GitHub のログイン（PC）: `gh auth status --active --hostname github.com`（使っているアカウントだけ。別のアカウントのトークンが切れていても誤らない。P2-C8）が 0 なら通る。続けてチャンネルの作業のリポジトリ（形の正しいものだけ）ごとに `gh repo view <owner/name> --json name`。ログインしていなければリポジトリは確かめない。標準エラーが通信の失敗の形なら届かなかった。
- Claude Code のログイン: `claude auth status --json` の `loggedIn`。ログインの種類は、実行の方法が `cloud` のチャンネルがあって `loggedIn` のときだけ `authMethod === "claude.ai"` を見る（cloud のチャンネルが無ければ通る）。
- 作業フォルダ（PC）: 絶対パスであること・`git -C <フォルダ> rev-parse --show-toplevel` の値（realpath）がフォルダの realpath と同じ・`git -C <フォルダ> remote get-url origin` のホストが `github.com` で `owner/name` が作業のリポジトリと大文字小文字を区別せずに同じ（末尾の `.git`・`/` を除く）。remote の URL は出さない（資格が入りうる）。
- 同じ作業フォルダ: realpath（解けなければ絶対パスにして末尾の `/` を除いたもの）で比べる。
- クラウドの形の「実行の方法と作業フォルダ」: `mode` か `workdir` に値があれば誤り（欄だけで値が空なら書いていないとみなす）。

### 仕様の穴

- 穴: C4-7（クラウドの形・GitHub のトークンが課題を書けない）を確かめるには書けるかを見る必要があるが、Q-R-024 の fine-grained のトークンが課題を書けるかは、読むだけの API では分からない。仕様は「確かめは読むだけで行い…GitHub に課題・コメントを作らず…（確かめ方は実装で決める）」。
- 選択肢: A: 課題を作る API に中身の無い本文（題が無い）を送り、422（権限があり中身が足りない）なら書ける、401・403・404・410 なら書けないと判定する（課題は作られない。読むだけではない） / B: 読むだけで確かめ、読めるかだけを見る（書けないトークンを見逃し、C4-7 を満たさない） / C: 本当に課題を作って閉じる（課題が増え、C4-13 を破る）
- 決めた値: A（推奨）。理由: 課題もコメントも増えず（C4-13）、書けないトークンを依頼の前に見つけられる（C4-7）。B は依頼のときまで気づけず、C は仕様が禁じる。
- 線と出所: 仕様の穴 = 推奨で決めて起票（cruise の台帳の確かめた線）・親の判断（2026-12-14T09:06:17Z）。qa.csv に Q-D-002 で起票し、確認の Issue を立てる。
- 実機の GitHub が本当に 422 を返すかはこの環境では確かめられない（未証明。下の節）。

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。main へのマージは、タグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（配布にあたる）。マージは親がする。
- マージの反映の宣言は `.claude/dev-loop.md` に無い（記録は `なし`）。

## verify の受入基準

Issue #37 の受入基準（仕様 `docs/v1/spec/cli.md` の C4 のテストケース 19 件。基準コミット `ee01786` と今の main（c050bf0）で C4 と「共通」の原文は同じ——差分は C3 の節だけ）。
**全部の行をテストで確かめること**が受入基準。入口は `slackbot` のコマンド（`dist/bin.js` → `main`）だけで、経路は「直に `node dist/bin.js`」「`npm install -g` で入れた `slackbot`」「`npx`」の 3 つ（どれも同じ `main` に入る）。
`runCheck` を呼ぶのは `main` の `check` だけ。外へ出る経路は Slack の HTTP（auth.test・apps.connections.open・conversations.info）・GitHub の HTTP（クラウドの形のトークン）・`gh`・`claude`・`git`・設定のファイルを読むこと。

| # | 不変条件（ケース） | 破りうる経路 | 守り方と確かめ方 |
| --- | --- | --- | --- |
| 1 | C4-1: 設定が正しければ全項目が通り、0 で終わる | 項目のどれかの誤判定 | テスト C4-1（偽の口で全部通る設定） |
| 2 | C4-2: bot が加わっていないチャンネルを名指し、招く手順を添えて 0 以外 | conversations.info の is_member false・channel_not_found | テスト C4-2 |
| 3 | C4-3: 実行の方法を書いていないチャンネルを名指す（C2-2 と同じ） | mode が無い・空 | テスト C4-3 |
| 4 | C4-4: Slack に届かなければ Slack の項目は届かなかったと出し、ほかは確かめ、0 以外 | fetch が投げる・5xx | テスト C4-4 |
| 5 | C4-5: 設定のファイルが無ければ `slackbot init` を案内 | 2 つとも無い・片方 | テスト C4-5 |
| 6 | C4-19: `check --cloud` で cloud/ のファイルが無ければ `slackbot init --cloud` を案内し、`slackbot init` と案内しない | クラウドの形 | テスト C4-19 |
| 7 | C4-17: `.env` 無し・repo の形が誤り・gh 未ログインで、3 つを名指し、Slack のトークン・チャンネルへの参加は名指さず 0 以外 | ファイルに依る項目の飛ばし | テスト C4-17 |
| 8 | C4-18: `channels.yml` 無し・`.env` 正・claude 未ログインで、2 つを名指し、チャンネルへの参加・ログインの種類は名指さず 0 以外 | 同上 | テスト C4-18 |
| 9 | C4-6: gh 未ログインで GitHub のログインが誤り・`gh auth login` を添える | gh auth status が 0 以外 | テスト C4-6 |
| 10 | C4-7: クラウドの形・トークンが課題を書けなければ GitHub のトークンが誤り | POST が 403/404 | テスト C4-7（仕様の穴の決めた値 A） |
| 11 | C4-8: check の前後で設定のファイルが変わらない | どこかで書く | テスト C4-8（本物のファイルで前後を比べる） |
| 12 | C4-9: チャンネルが 1 つも無ければチャンネルの数が誤り・0 以外 | `channels:` が空・`[]` | テスト C4-9 |
| 13 | C4-10: クラウドの形・署名の鍵が空なら誤り・0 以外 | 欄が無い・空 | テスト C4-10 |
| 14 | C4-11: claude 未ログインで Claude Code のログインが誤り・0 以外 | loggedIn false・claude が無い | テスト C4-11 |
| 15 | C4-12: 作業のリポジトリを gh で読めなければ、そのチャンネルの作業のリポジトリを名指して GitHub のログインが誤り | gh repo view が 0 以外 | テスト C4-12 |
| 16 | C4-13: 設定が正しい（PC・クラウド）とき、Slack に発言が無く、課題もコメントも増えない | Slack の書く API・GitHub の書く API | テスト C4-13（偽の Slack・GitHub が書く呼び出しを数える。課題を作る API は題が無ければ 422 で作らない偽物） |
| 17 | C4-14: cloud のチャンネルがあり API キーのログインなら、ログインの種類が誤り・`claude auth login` を添え・0 以外 | authMethod が claude.ai でない | テスト C4-14 |
| 18 | C4-15: local だけなら API キーでもログインの種類は通る | cloud の判定（大文字小文字） | テスト C4-15 |
| 19 | C4-16: cloud のチャンネルがあり authMethod が oauth_token なら誤り・0 以外 | claude.ai 以外の値 | テスト C4-16 |
| 20 | どの出力にもトークン・鍵の値が出ない（原則 P-1。C4 エラー） | 誤りの文・`.env` の `=` の無い行・remote の URL | 各テストで出力に偽のトークンの値が無いことを見る |
| 21 | Verifier が追加した包（`yaml` と lockfile に新しく現れた推移的な包）ごとの表を返す | 依存の追加 | Verifier の 1・2 パス目に差し込みを入れる（`references/dependencies.md`） |
| 22 | テストの名前はケースの番号で始まり、1 つのテストに 1 つの番号（CLAUDE.md） | テストの名前 | テストの一覧を読む |

- 必須要件の掛け算: 受入基準を 2 つの関門（Verifier・/code-review）× 2 パス（1 パス目・2 パス目）に渡す＝4 つの受け渡し（2 パス目が該当なしなら 2 つ）。依存の表は Verifier の 1・2 パス目の両方に求める。

### この環境で証明できないもの（未証明）

- 本物の Slack（auth.test・apps.connections.open・conversations.info）が、この実装が読む形で応えるか——テストは偽の HTTP の口で確かめる。Slack の資料（refs）も手元に無い。
- 本物の GitHub が、題の無い課題の作成に 422 を返し、書けないトークンに 403/404 を返すか（仕様の穴 Q-D-002 の決めた値 A の前提）。
- 本物の `gh auth status`・`gh repo view`・`claude auth status --json` の出力の形（`claude auth status --json` の `loggedIn`・`authMethod` は手元で 1 度見た。ログインしていない形と API キーの形は見ていない）。
- 通信の失敗を `gh` の標準エラーの文から見分ける形（文言は gh の版で変わりうる）。
- 使っていない別のアカウントのトークンが切れているとき、本物の `gh auth status --active` が 0 で終わるか（`gh auth status --help` の文面だけが根拠。手元の gh 2.100.0 で、ふつうのログインの `--active` が 0 で終わることは見た）。`--active` を知らない古い gh（2.40 より前と推定）では「gh にログインしていない」と誤りうる。

### 生成物

- コミットする生成物は無い（`dist/`・`.build/` はコミットしない）。`package-lock.json` は `npm install` が書く（lockfile と package.json の食い違いは `npm ci` が CI で落とす）。

## 未解決の判断・確認待ち

- 仕様の穴 Q-D-002（上）と依存 `yaml`——どちらも推奨で決めて確認の Issue に渡す。

## 実機確認（手順 5。著者が回したもの）

- `npm ci --ignore-scripts`・`npm install --ignore-scripts --save-exact yaml@2.9.1`（run-serial 越し）: 入った。lockfile に増えた包は `yaml` だけ。
- `npm run verify`（run-serial 越し）: 緑。テスト 57 件（C4-1〜C4-19 の 18 本と cli の 1 本を含む）・pack-smoke・git-install-smoke も緑（0943e45）。
- 手で: 一時の HOME に設定を置き、`dist/cli.js` の `main` を本物の口で `check`・`check --cloud` を走らせた。偽のトークンは本物の Slack が `invalid_auth` で拒み（Slack への接続が誤り）、偽の GitHub のトークンは本物の GitHub が 401 で拒んだ（GitHub のトークンが誤り）。本物の gh（ログイン済み・spin-dd/slackbot を読める）・claude（claude.ai）・git（この worktree を作業フォルダにし、origin が github.com の spin-dd/slackbot）では通った。どちらも 1 で終わった。
- 形式検査のモデル: 3 つとも `実装の対応` が無い（`formal-sync.py touched` は下で当てる）。
- 実験なし（交絡を潰す実験はしていない）。

## 関門の進捗（再開点）

- 割り目（手順 4）: 割らない（cruise の周）。
- 1 パス目の起点（指摘対応の 0 行の判定に使う。関門に渡した時点の HEAD）: `c360de80e01de3769c76702493dd627db924ed9b`
- 1 パス目: Verifier（sonnet・`dev-loop:dev-loop-verifier`）反証 2 件＋未テスト経路 2 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-37-verifier-1-20261214T091812Z.md`／/code-review（medium）指摘 9 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-37-code-review-1-20261214T091812Z.md`
- 1 パス目の指摘対応: 手順 4 へ 1 回差し戻し（P1-V1・P1-C1・P1-C4 を直した。`1ba1b84c70094b0e375889598a28a7ab636805cb`）。陽性対照（リポジトリの外の写し `/private/tmp/claude-503/s/700913095005/scratchpad/pc37`）: c360de8 の `src/check.ts` に戻すと「C4-1: 行頭の export…」「C4-4: 届かなかったときの文にも…」が赤、直した `src/check.ts` で緑（写しの C1-7 の赤は README を写していないため。関係しない）。直した後は verify 緑（62 件）
- 1 パス目の指摘対応の差分: 0 行でない（`src/check.ts`・`test/check.test.ts`）→ 2 パス目を回す。残っているのは Verifier 2 と /code-review 2 の両方
- 割り目（手順 6・2 パス目の前）: 割らない（cruise の周）
- 2 パス目の起点: `23815bc80e1ebc5c0f42738741c1131aebf535f1`
- 2 パス目: Verifier（sonnet）反証 1 件＋素通り 2 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-37-verifier-2-20261214T092332Z.md`／/code-review 指摘 8 件・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-37-code-review-2-20261214T092332Z.md`
- 2 パス目の指摘対応: P2-V1（＝P2-C2）を直した（`3a972aae110c4976753a9b978f2eed10b3fc4533`。テストだけ）。陽性対照（写し `/private/tmp/claude-503/s/700913095005/scratchpad/pc37`）: GitHub の 2 つの catch を `errorText(error)` に戻すと新しい「C4-4: クラウドの形で GitHub に届かなかったときの文にも…」が赤、直したもので緑。verify 緑（63 件）
- 狭いパス: 2 パス目で直した差分 `23815bc..3a972aa` に Verifier（sonnet）を 1 回当てる
- 狭いパス: Verifier（sonnet）反証 1 件（N-1）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-37-narrow-1-20261214T092935Z.md`
- 狭いパスの指摘と 2 パス目の遅れて届いた指摘の扱い（マージ前の判断の線「推奨で決めて起票（後退・未達を含む）」と子の決まり「未達の受入基準は先に直し、直す前の赤と直した後の緑を示し、直した差分を異なる tier の Verifier で 1 回だけ再確認する」による）: N-1（受入基準 20）と P2-C8（受入基準 1。/code-review 2 の完了の通知で届いた。報告のファイルの 8 件には無い）を直した（`3624f9be78edae0c0df85e74f3349b2308ee4c71`）。赤→緑（写し `/private/tmp/claude-503/s/700913095005/scratchpad/pc37`）: `--active` を外し POST の catch だけを戻すと「C4-1: gh に、使っていない別のアカウント…」と「C4-4: …（POST で届かない）」が赤、直したもので緑。verify 緑（65 件）
- 当て直し（再確認）: Verifier（sonnet）3a972aa..3624f9b 反証 0 件（注記 3 件）・報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-37-recheck-1-20261214T093157Z.md`

## 既知の限界・決着済みの論点

- 確かめなかった項目（無いファイル・読めないファイル・並びでない channels に依る項目、bot のトークンが無いか拒まれたときのチャンネルへの参加、gh にログインしていないときのリポジトリの読み、claude にログインしていないときのログインの種類）は 1 行も出さない。決着: 採った。理由: 仕様は「確かめず、重ねて名指さない」で、C4-17・C4-18 は名指さないことを求める。
- クラウドの形の「GitHub のトークン」の書けるかは、題の無い本文の POST で見る（422 なら書ける）。決着: 仕様の穴 Q-D-002 として推奨 A で決めた（確認の Issue で利用者が確かめる）。課題は作られない。本物の GitHub の応えは未証明。
- `apps.connections.open` はアプリのトークンを確かめるために呼ぶ。接続の URL を受け取るだけで WebSocket にはつながず、Slack に発言しない。決着: 採った（Slack への接続の項目は「トークンを Slack が拒む」で、アプリのトークンも拒まれうる）。
- `.env` の値を囲む同じ引用符は外す。決着: 採った（仕様は引用符を決めていない。雛形は引用符を使わない。外さないとトークンを Slack が拒み、利用者に原因が見えない）。
- `main` は check のときだけ Promise を返し、`check.ts`（と `yaml`）は check のときだけ読み込む。決着: 採った（入れた物に依存が無くても `init`・`--help` が動く。test/init.test.ts の C1-4 は `dist/` だけを置いて走らせる）。
- `src/deps.ts` の `Deps` に Slack の読む口・HTTP の口を足さず、`check.ts` の `CheckDeps` に閉じた。決着: 採った（並行の周 #31 が `deps.ts`・`fakes.ts` を触る。後で寄せる。CLAUDE.md の「外の世界は deps.ts の口を通す」からの外れは PR に書く）。
- C2（`start`）の起動の検査は、この周では作らない（Issue #37 の範囲の外）。
- 本物の Slack・GitHub・gh・claude の応えの形は、テストでは偽物で確かめる（未証明の節）。実機確認で、偽のトークンで本物の Slack（invalid_auth）・GitHub（401）・本物の gh・claude・git に当てた結果は「実機確認」の節。

### 1 パス目の採否の表

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- |
| P1-V1 | （Verifier 反証 1）`.env` の行頭の `export ` を無視しない（cli.md 88 行目の読み方） | 示せる（関門の probe で正しい設定が「Slack のトークン」の誤り・code=1。著者の陽性対照: c360de8 で新しい C4-1 が赤） | 1（正しい設定が通らない） | 直す（1ba1b84） |
| P1-V2 | （Verifier 反証 2・/code-review 7）確かめる repo が 0 件でも「GitHub のトークン」を通ったと出す | 示せる（関門の probe） | 無し（全体は別の誤りで 0 以外） | 残課題 |
| P1-V3 | （Verifier M5）Slack がトークンを拒む分岐を見るテストが無い | 示せる（変異で緑） | 無し（C4 のケースに無い。テストの穴） | 残課題 |
| P1-V4 | （Verifier M6・M7）作業フォルダの git の根・ホストの検査を外す変異が素通り | 示せる（変異と陽性対照） | 無し（C4 のケースに無い。C2-3・C2-26 の範囲。テストの穴） | 残課題 |
| P1-C1 | （/code-review 1）ヘッダに置けない文字のトークンで fetch が値を含む文を投げ、「届かなかった」の詳細に出る | 示せる（関門の node -e。著者の陽性対照: c360de8 で新しい C4-4 が赤） | 20（P-1） | 直す（1ba1b84） |
| P1-C2 | （/code-review 2）origin の URL の壊れた % で check 全体が止まる | 示せる（decodeURIComponent が投げる） | 無し（ふつうの remote の URL で起きない） | 残課題 |
| P1-C3 | （/code-review 3）小文字のチャンネルの ID を conversations.info にそのまま送り、本物の Slack が見つけられなければ「加わっていない」と誤る | 示せない（本物の Slack が小文字を受けるかを確かめていない） | 無し | 残課題 |
| P1-C4 | （/code-review 4）経路の表に挙げた channel_not_found・5xx・欄が無い・= の無い行と origin の URL の秘密がテストで通っていない | 示せる（分岐を消しても赤にならない） | 2・4・13・20（表の「確かめ方」がテストで判別していない） | 直す（1ba1b84。テストを足した） |
| P1-C5 | （/code-review 5）gh・claude・git の呼び出しに時間の上限が無い | 示せない | 無し | 残課題 |
| P1-C6 | （/code-review 6）クラウドの形の mode・workdir の型の誤りを 2 つの項目で名指す・空の値を書いてあると数える | 示せる（合成の形） | 無し | 残課題 |
| P1-C8 | （/code-review 8）test/cli.test.ts の check の使い方のテストが番号で始まらない | 示せる | 無し（C4 のケースではない使い方の誤りのテストで、cli.test.ts の既存のテストと同じく番号を持たない。#30 の P2-6 で同じ扱いにした） | 捨てる |
| P1-C9 | （/code-review 9）設定のファイルが無いときも末尾の行が「もう一度 slackbot check」を案内する（共通「知らせる文」は代わりに init を案内） | 示せる | 無し（C4-5・C4-19 の init の案内は出る） | 残課題 |

| P1-C10 | （/code-review 10）先頭に BOM の付いた `.env` で 1 行目の欄を「無いか空」と誤る | 示せる（合成の形。仕様の読み方は BOM を決めていない） | 無し | 残課題 |
| P1-C11 | （/code-review 11）GitHub の使用量の上限の 403 を「読めない／書けない」に数え、トークンの作り直しを案内する | 示せない（上限に当てていない） | 無し | 残課題 |
| P1-C12 | （/code-review 12）課題を切ったリポジトリの GET の 410 で「読めない（HTTP 410）」と出し、「課題が切ってある」の案内に届かない | 示せない（本物の GitHub の GET の 410 は資料の読みだけ） | 無し（誤りとして名指す点は正しい。直し方の文だけ） | 残課題 |

### 2 パス目の採否の表

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- | --- |
| P2-V1 | （Verifier 反証 1・/code-review 2）P1-C1 の GitHub の 2 つの catch を確かめるテストが無い（戻しても緑） | 示せる（変異で緑、陽性対照で値が出る） | 20（確かめ方がテストで判別していない） | 直す（3a972aa） |
| P2-V2 | （Verifier 変異 D・/code-review 4）channel_not_found の分岐を消しても新しい C4-2 は緑（errs の経路で同じ項目・ID・/invite が出る） | 示せる（変異） | 無し（出る項目・名指し・直し方は同じ。文だけ） | 残課題 |
| P2-V3 | （Verifier 変異 E）`export` の後の空白を 0 個でも通す変異が素通り | 示せる（変異） | 無し（`exportA=1` のような行の試料の穴） | 残課題 |
| P2-C1 | （/code-review 1）ヘッダに置けない文字（U+200B など）のトークンを「届かなかった」と出し、トークンの誤りと名指さない | 示せる（127.0.0.1 に向けた本物の fetch が TypeError を投げる） | 無し（C4 のケースに無い。値は出ない） | 残課題 |
| P2-C3 | （/code-review 3）5xx のテストは本文が JSON でないので 5xx の分岐を判別しない | 示せる（変異） | 無し（出る項目と状態は同じ） | 残課題 |
| P2-C4 | （/code-review 5）C4-13 の偽物はコメントの POST を数えない | 示せる（偽物の読み） | 無し（実装はコメントを作る呼び出しを持たない。試料の穴） | 残課題 |
| P2-C5 | （/code-review 6）`dist/bin.js` から check を走らせるテストが無い（bin.ts の await が落ちても緑） | 示せない（当てていない） | 無し | 残課題 |
| P2-C6 | （/code-review 7）計画の「そのほかの ok:false は届かなかった」とコードの「誤り」が違う | 示せる（読み） | 無し | 残課題（計画の記述の誤り。コードの「誤り」のほうが missing_scope に合う） |
| P2-C7 | （/code-review 8）conversations.info の channel_not_found 以外の ok:false（missing_scope）でも直し方が /invite だけ | 示せない（本物の Slack で当てていない） | 無し | 残課題 |
| P2-C8 | （/code-review 2・完了の通知）gh に複数のアカウントでログインし、使っていない方のトークンが切れていると、`gh auth status --hostname` が 1 で終わり「GitHub のログイン」が誤りになる | 示せる（`gh auth status --help` の「If an account on any host … has authentication issues, the command will exit with 1」。偽の gh で赤） | 1（C4-1。正しい設定が通らない） | 直す（3624f9b。`--active`） |

### 狭いパスの指摘

| # | 指摘 | 実物で失敗を示せるか | 破る受入基準 | 扱い |
| --- | --- | --- | --- | --- |
| N-1 | 足した C4-4 の GitHub のテストは GET で先に投げて終わるので、POST の catch だけを戻す変異が素通りする | 示せる（変異と陽性対照） | 20（確かめ方がテストで判別していない） | 直す（3624f9b。GET・POST の 2 本に分け、その方法まで届いたことを見る） |

### 当て直しの注記

| # | 注記 | 実物で失敗を示せるか | 破る受入基準 | 扱い |
| --- | --- | --- | --- | --- |
| R-1 | 本物の gh で、使っていないアカウントが切れているときに `--active` が 0 で終わるかは未確認 | 示せない | 無し | 記録だけ（未証明の節に足した） |
| R-2 | `--active` を知らない古い gh では「ログインしていない」と誤りうる | 示せない（古い gh が無い） | 無し | 記録だけ |
| R-3 | 計画の「実装で決めたこと」が `--active` 無しのまま | 示せる | 無し | 直した（計画だけ） |
| R-4 | 偽の gh が `--hostname` を見ないので、外す変異が素通り | 示せる（変異のみ） | 無し（前からの引数。試料の穴） | 記録だけ |

```dev-loop-gates
周の base: c050bf06891aaf90d28cbfae31bb0b73f0146d60
関門: Verifier 1 c360de80e01de3769c76702493dd627db924ed9b 反証=2
関門: /code-review 1 c360de80e01de3769c76702493dd627db924ed9b 指摘=12
関門: Verifier 2 23815bc80e1ebc5c0f42738741c1131aebf535f1 反証=1
関門: /code-review 2 23815bc80e1ebc5c0f42738741c1131aebf535f1 指摘=8
関門: 狭いパス 23815bc80e1ebc5c0f42738741c1131aebf535f1 3a972aae110c4976753a9b978f2eed10b3fc4533 反証=1
関門: 当て直し 3a972aae110c4976753a9b978f2eed10b3fc4533 3624f9be78edae0c0df85e74f3349b2308ee4c71 反証=0
受入基準: 1 満たす
受入基準: 2 満たす
受入基準: 3 満たす
受入基準: 4 満たす
受入基準: 5 満たす
受入基準: 6 満たす
受入基準: 7 満たす
受入基準: 8 満たす
受入基準: 9 満たす
受入基準: 10 満たす
受入基準: 11 満たす
受入基準: 12 満たす
受入基準: 13 満たす
受入基準: 14 満たす
受入基準: 15 満たす
受入基準: 16 満たす
受入基準: 17 満たす
受入基準: 18 満たす
受入基準: 19 満たす
受入基準: 20 満たす
受入基準: 21 満たす
受入基準: 22 満たす
マージの反映: なし
```

### 周の途中で見つかった課題の振り分け（found-lines）

| 行 | 出所 | 実物で失敗を示せるか | 振り分け |
| --- | --- | --- | --- |
| P1-V2 repo 0 件で GitHub のトークンが通った | #37 Verifier・/code-review 1 パス目 | 示せる | 記録だけ（全体は 0 以外） |
| P1-V3・P1-V4 拒む分岐・作業フォルダの検査のテストの穴 | #37 Verifier 1 パス目 | 示せる（変異のみ） | 記録だけ |
| P1-C2 壊れた % の origin で止まる | #37 /code-review 1 パス目 | 示せる（手で作った形） | 記録だけ |
| P1-C3 小文字のチャンネルの ID | #37 /code-review 1 パス目 | 示せない | 記録だけ |
| P1-C5 子のプロセスの時間の上限 | #37 /code-review 1 パス目 | 示せない | 記録だけ |
| P1-C6 mode・workdir の型の誤りの重ねた名指し | #37 /code-review 1 パス目 | 示せる（手で作った形） | 記録だけ |
| P1-C9 末尾の案内が check のまま | #37 /code-review 1 パス目 | 示せる | 記録だけ（文言） |
| P1-C10 BOM | #37 /code-review 1 パス目 | 示せる（まれな書き方） | 記録だけ |
| P1-C11・P1-C12 GitHub の 403 の上限・GET の 410 | #37 /code-review 1 パス目 | 示せない | 記録だけ |
| P2-V2・P2-V3・P2-C3・P2-C4 テストの穴 | #37 Verifier・/code-review 2 パス目 | 示せる（変異のみ） | 記録だけ |
| P2-C1 見えない文字のトークンを届かなかったと出す | #37 /code-review 2 パス目 | 示せる | 記録だけ（値は出ない。まれ） |
| P2-C5・P2-C7 bin.js のテスト・missing_scope の直し方 | #37 /code-review 2 パス目 | 示せない | 記録だけ |
| R-1・R-2・R-4 | #37 当て直し | 示せない・変異のみ | 記録だけ |
| P1-C8・P2-C6・R-3 | #37 /code-review・当て直し | — | 捨てる（番号の要らないテスト・計画を直した） |

- PR #57・CI 緑（verify の 2 つ）・外部レビュー: 該当なし（宣言が無い）
- この周の起票: 2 件（確認の Issue #55 依存 yaml・#56 仕様の穴 Q-D-002。直すの行は無い）
- 効いた行: V-03（P1-V1。仕様の `.env` の読み方の `export ` を実装が落としていると、記述と事実を突き合わせて示した）
- 効いた行: V-01（P2-V1。足したテストが GitHub の catch を判別していないと示した）
- 効いた行: V-06（N-1。POST の catch だけを戻す変異と陽性対照で、テストの穴を示した）
- 効いた行: R-02（P1-C1・P2-C8。本物の fetch の誤りの文にトークンが入ること・`gh auth status` が別のアカウントで 1 になることを、資料と node で事実として確かめた）
- 効いた行: R-01（P1-C4。経路の表の確かめ方を、テストが判別していないと示した）
- マージ: 子はしない（親が決める）

# Issue #261 の計画: C6 の update を仕様 v1 に合わせる（C6-1〜C6-13）

## 周の在り処

- ブランチ: `issue/261-c6-update-v1`
- worktree: `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-261`
- 切った元の参照: `origin/main`（`refs/remotes/origin/HEAD`）
- 起点コミット: `40ae114`（`prepare-worktree.sh` の出力）
- 周の base: `40ae114e109d428c9423f104b75017c0b8b31da9`（`prepare-worktree.sh` の出力。関門にはこれを渡す）

## 使った線と出所

- 不在の周（出所: `/dev-loop:cruise 263 --absent` の起動・2026-12-21。cruise #263 の子として回す。台帳は親だけが書く・マージは親（利用者）がする）。
- 台帳の線（親の委譲文）: 直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ（ただしこの周の子はマージしない）, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票。
- 直す線: 既定（cruise の台帳の確かめた線）
- 割り目: 割らない（cruise の周）——手順 4・手順 6 の割り目で利用者に訊かない。
- 依頼の印: `2026-12-21T05:40:00Z 先端 なし`

## 変更範囲

触る:
- `src/cli.ts` — `update` の止める知らせ（C6-13）・`installedNpmPrefix` の見分け（Windows。C6-9）・`CliEnv.update` の口
- `src/real.ts` — Windows で npm を起こす扱い（`resolveWindowsCommand`。C6-8）
- `test/cli.test.ts` — C6-1〜C6-13 のテスト（今の update の 2 本を付け替え）
- `test/real.test.ts` — Windows の npm の起こし方のテスト（C6-8）
- `.claude/plans/issue-261.md` — この計画

触らない:
- `docs/v1/spec/`・`requirements/`・`docs/v1/shared/`（仕様は変えない。仕様のとおりに実装を直す周）
- `package.json`・`package-lock.json`（依存を足さない）
- `src/bin.ts`・`src/deps.ts`・`test/fakes.ts`（口の形は変えない）
- `cloud deploy` が起こす `wrangler`（Windows では同じ形で起こせない見込みだが C5 の周の範囲。PR コメントに残課題として書く）
- README（更新の手順は仕様と矛盾していない）

仕様の振る舞い: 変えない
依存の追加・更新: なし
プロパティテスト: なし（タグの形は仕様の表の 5 例で尽くせる境界で、入力の空間が広い往復・冪等・等価・数値の境界には当たらない）
差分テスト: なし（旧い実装を正解にする「振る舞いを変えない」を含む受入基準は無い。Ctrl-C と Windows は振る舞いを仕様に合わせて変える周）
生成物: なし（`dist/` は commit しない。生成して commit するファイルは無い）
形式検査のモデル: `docs/v1/spec/formal/` の `実装の対応` に `src/cli.ts`・`src/real.ts` を挙げたモデルは無い（`formal-sync.py` で確かめる）。
実験: なし（交絡を潰す対象の実験はしていない）。

## 乗るデプロイ経路

- デプロイは無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（配布）。マージは親（利用者）がする。
- マージの反映の宣言は `.claude/dev-loop.md` に無い（記録は `なし`）。

## 受入基準

Issue #261 の表（原文は Issue 本文と `docs/v1/spec/cli.md` の C6 の表）。

| 番号 | 判定の対象（要点） | 証明手段 |
| --- | --- | --- |
| C6-1 | 入れ直して再起動で新しい版と知らせ 0 | テスト `C6-1:` |
| C6-2 | 成功しても設定のフォルダの中身と常駐の設定（LaunchAgents の plist）が変わらない | テスト `C6-2:`（ホームの木と中身の比較） |
| C6-3 | `0.2.0` は npm を動かさず使い方・0 以外 | テスト `C6-3:` |
| C6-4 | `v0.2.0-rc.1` は同上 | テスト `C6-4:` |
| C6-5 | タグなしは同上 | テスト `C6-5:` |
| C6-7 | npm が 0 以外 → 知らせて 0 以外・設定は変わらない | テスト `C6-7:` |
| C6-8 | npm が無い → npm を確かめるよう知らせて 0 以外（Windows は npm.cmd を起こせない問題を含む） | テスト `C6-8:`（POSIX の本物と `resolveWindowsCommand`）。Windows の実機は確かめない |
| C6-9 | npx で動かしているとき npm を動かさず知らせる（Windows は npx のキャッシュと見分ける） | テスト `C6-9:`。Windows の実機は確かめない |
| C6-10 | `v10.20.30` が通り npm を動かす | テスト `C6-10:` |
| C6-11 | 成功しても動いている bot は止めない | テスト `C6-11:` |
| C6-12 | 同じタグで 2 回走らせても同じ・設定は変わらない | テスト `C6-12:` |
| C6-13 | npm の終わる前の止める知らせ → 入れ直せたか分からない・もう一度の知らせ・0 以外・設定は変わらない | テスト `C6-13:`（偽の止める知らせの口） |
| チェック1 | 各ケースに `C6-n:` のテストがあり `npm run verify` が緑 | `npm run verify` |
| チェック2 | C6-8・C6-9 を Windows の実機で確かめた | BLOCKED（無いのは環境。Windows の機械か CI の windows ランナー）。Issue の基準が「実機で確かめられなければ、確かめていないと PR に書く」と定めており、親の委譲文（2026-12-21T05:40Z）も同じ指示（出所: 利用者の指示）。PR コメントに別見出しで書く |

### 不変条件と、それを破りうる経路

アプリの入口: `spin-slackbot update <引数>`（`main` → `update`）。ほかに update へ入る経路は無い（`service`・`cloud`・`start` は update を呼ばない）。

- **I1（タグの形）**: `^v\d+\.\d+\.\d+$` に当たる 1 引数だけが npm に届く。経路: 引数なし・2 つ以上・`0.2.0`・`v0.2.0-rc.1`・`v1.2`・前後の空白・改行つき（`$` が末尾の改行に当たらないか）。いずれも npm を起こさず使い方・0 以外。
- **I2（置き場所の見分け）**: npm のグローバルの置き場所に入っているときだけ、その置き場所に入れ直す。別の置き場所には入れない。経路: POSIX の global（`<prefix>/lib/node_modules/slackbot/dist/`）・POSIX の npx キャッシュ・Windows の global（`<prefix>\node_modules\slackbot\dist\` と `<prefix>\spin-slackbot.cmd`）・Windows の npx キャッシュ・プロジェクトの `node_modules`・ソースの作業フォルダ（`dist/` の外）。
- **I3（終わり方）**: 成功は npm が 0 で終わり、かつ止める知らせを受けていないときだけ 0。それ以外は 0 以外で、成功の文を出さない。経路: npm が 0 以外・起動できない（ENOENT）・止める知らせ（SIGINT・SIGTERM・SIGHUP）が npm の終わる前に来る・npm の終わりと同時に来る・止める口の取り付けに失敗する。
- **I4（設定と動いている bot に触れない）**: update は `~/.config/slackbot/` を読みも書きもせず、動いている bot を止めない。経路: 成功・失敗・止める知らせの全部。
- **I5（止める知らせの受け手の後始末）**: 受け手は終わるとき必ず外す（残すと後の処理が node の既定で止まらない）。経路: 成功・失敗・例外・止める知らせ。
- **I6（Windows の npm の起こし方）**: Windows でも npm を shell なしで起こせる形（node で npm-cli.js）にするか、起こせなければ ENOENT として C6-8 の知らせに倒す。npm 以外のコマンドの起こし方（gh・claude・git）は変えない。経路: `createRealProcessRunner` を使う全部の呼び出し（update・check・start・service・cloud deploy・F 系）。

### この環境では証明できないもの（未証明）

- なし。端末の本物の Ctrl-C が npm の子に届くことは、狭いパスの Verifier が pty で確かめた（偽の npm が INT を受け、update は 0 以外・「入れ直せたか分かりません」。テストには入れていない）。本物の止める口と偽の npm のシグナルの経路は 1 パス目の Verifier が確かめた。

### BLOCKED

- **チェック 2（Windows の実機での C6-8・C6-9）**: 無いのは環境（Windows の機械）。手段は Windows の実機か CI の windows ランナー。テストは `platform`・`exists` を差し替えた見分けと純粋な `resolveWindowsCommand` まで。`npm_execpath`・node.exe の隣の npm-cli.js の見つけ方と、`spin-slackbot.cmd` が global の置き場所の直下にあることは未確認。判断の出所: 利用者の指示（2026-12-21。Issue #261 の基準 2・親の委譲文）。

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| 止める知らせを受けたとき npm を止めるか | 止める（`AbortSignal` で `stopOnAbort` の SIGTERM→5 秒後 SIGKILL） | 仕様「npm を止めるかは実装で決める」。端末の Ctrl-C は前面のプロセスグループの全部に届くので npm の子も同時に SIGINT を受ける。受け手を置いたので node は既定で落ちず、npm の終わりを待って 0 以外で返す。 |
| 同じ版が入っているとき npm を動かすか | 動かす（今までどおり） | 仕様「実装で決める」。C6-12 は npm を動かして成功する形で確かめる。 |
| タグの後の余分な引数 | 使い方・0 以外（今までどおり） | 仕様「実装で決める」。 |
| Windows で見つからない npm | ENOENT として C6-8 の知らせ | `npm.cmd` は Node 22 の `shell: false` で起こせない（EINVAL）ので、起こせる形を試して無ければ確かめるよう知らせる。 |
| `wrangler`（cloud deploy）は Windows で同じ理由で起こせない見込み | この周では直さない（範囲外） | C5 の周の範囲。PR コメントの残課題に書く。 |

## 関門の進捗（再開点）

- 実装のコミット: `e9175645cc332bb5cd534250bf41804b1fb6d2bb`。`npm run verify`（run-serial.py 越し）緑。
- 周の在り処・base は上のとおり。割り目: 割らない（cruise の周）。
- 1 パス目（HEAD `11950e27b8efa2e47f686e42115a116bc555f15e` を両方に渡した）:
  - Verifier 1: 反証 3 件。報告 `/tmp/261/gate-261-verifier-1-20261221T070200Z.md`。
  - /code-review 1: 指摘 6 件（すべて nit）。報告 `/tmp/261/gate-261-code-review-1-20261221T070300Z.md`。
- 1 パス目の指摘対応の起点 SHA: `11950e27b8efa2e47f686e42115a116bc555f15e`
- 2 パス目（HEAD `ecc1492d9a2d73598599068f66ece484f54bb549` を両方に渡した）:
  - Verifier 2: 反証 4 件（F1〜F4）。報告 `/tmp/261/gate-261-verifier-2-20261221T072000Z.md`。
  - /code-review 2: 指摘 4 件（すべて nit）。報告 `/tmp/261/gate-261-code-review-2-20261221T072100Z.md`。
- 2 パス目の指摘対応の起点 SHA（狭いパスの起点）: `ecc1492d9a2d73598599068f66ece484f54bb549`。終点: `eb11f36dae971c1a3baf3ea8a4b914f55ce4cd8f`（指摘対応の最後のコミット）。
- 狭いパス: Verifier 1 回（起点 `ecc1492…`・終点 `eb11f36…`）。反証 1 件（pty で確かめられるのに未証明にしていた → 上のとおり未証明から外した記録）。素通りした変異は 0 件（変異 10 本全部赤）。報告 `/tmp/261/gate-261-narrow-1-20261221T074000Z.md`。
- 狭いパスの指摘は直さず人間に渡す（PR コメント）: 上の反証 1（計画の記述の訂正）と、観察 1 件（新しい C6-1・C6-7・C6-8 のテスト名の番号が、確かめる I5 と仕様の番号の内容に対応しない nit。振り分け: 記録だけ。後退を示さない・受入基準を破らない）。
- 外部レビュー: 該当なし（宣言なし）
- 交絡を潰した手順: 実験なし
- 反証・差し戻し: 反証 3 件のうち 2 件を直した（下の採否の表）。手順 4 への差し戻しは無し。

### 採否の表（1 パス目）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| V1 C6-2・C6-12 が常駐の設定の不変を判別しない | 示せる（変異 m16: plist を書いても pass 31 fail 0・陽性対照あり） | C6-2・C6-12 | 直す（ホーム全体の木を比べる） |
| V2 止める知らせの後に npm が投げる経路にテストが無い | 示せる（変異 m12 緑・陽性対照あり） | C6-13 | 直す（テストを足す） |
| V3a 本物の止める口を確かめられるのに未証明にした | 示せる（Verifier が本物の口で SIGINT/SIGHUP を送り確認） | C6-13 | 直す（`createRealStopSignals` を使うテストを足し、未証明から外す） |
| V3b Windows は BLOCKED にあたる | 分類の誤り | チェック2 | 直す（BLOCKED に分類し直す。計画と PR コメント） |
| R1/O4 設定・bot の不変のテストが空振りしうる（C6-11 の terminate は届かない口） | 示せる（C6-11 の terminate は update から届かない）。C6-2 系は V1 で直した | 無し（C6-11 は proc の呼び出しで判別している） | 残課題 |
| R2/O3 `npm_execpath` が `.js` なら yarn.js も採る | 示せない（実行していない） | 無し | 残課題 |
| R3 real.test の C6-8 が ENOENT になる理由は POSIX で win32 のパスを引くから | 示せる（読解） | 無し（探し方は純粋なテストが縛る） | 残課題 |
| R4/O1 止める口の取り付けの例外も「npm を実行できません」に倒す | 示せる（NO_REAL のときだけ） | 無し | 残課題 |
| R5/O2 SIGTERM で npm の子（孫）が残りうる・終わりが延びる | 示せる（Verifier の実験 20 秒） | 無し（仕様は止め方を実装に任せる） | 残課題 |
| R6 `update は追加引数…` のテストが `C6-n:` で始まらない | 示せる | 無し（仕様のケースに無い行） | 残課題 |

### 採否の表（2 パス目）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| F1 受け手を外す後始末が成功・失敗・例外でテストされない | 示せる（変異 m7・m10 が緑・陽性対照あり） | I5 | 直す（3 経路で unsubscribe を数えるテスト） |
| F2/R2-3 本物の口のテストが SIGINT しか数えない | 示せる（m8 が緑） | I5 | 直す（3 つのシグナルを数える） |
| F3/R2-3 abort 待ちの C6-13 が退行で無限に待つ | 示せる（m4・m9 が timeout なしで止まらない） | C6-13 | 直す（`timeout: 5000`） |
| F4/R2-1 `process.emit("SIGINT")` が isolation=none で runner の受け手も呼ぶ | 示せる（isolation=none でのみ） | 無し（verify・CI は既定）。ただし F2 と同じ箇所なので足す | 直す（自分が足した受け手だけを呼ぶ） |
| R2-2 偽の plist の名前が実物と違う | 示せる（読解） | C6-2 | 直す（`SERVICE_LABEL` から作る） |
| R2-4 update は env.home を読まず homedir() 経由の書き込みは捉えない | 示せない（実行していない） | 無し | 残課題 |
| 未証明の Ctrl-C は pty で確かめられる見込み（Verifier の観察） | 示せない（走らせていない） | 無し | 残課題 |

```dev-loop-gates
周の base: 40ae114e109d428c9423f104b75017c0b8b31da9
関門: Verifier 1 11950e27b8efa2e47f686e42115a116bc555f15e 反証=3
関門: /code-review 1 11950e27b8efa2e47f686e42115a116bc555f15e 指摘=6
関門: Verifier 2 ecc1492d9a2d73598599068f66ece484f54bb549 反証=4
関門: /code-review 2 ecc1492d9a2d73598599068f66ece484f54bb549 指摘=4
関門: 狭いパス ecc1492d9a2d73598599068f66ece484f54bb549 eb11f36dae971c1a3baf3ea8a4b914f55ce4cd8f 反証=1
受入基準: C6-1 満たす
受入基準: C6-2 満たす
受入基準: C6-3 満たす
受入基準: C6-4 満たす
受入基準: C6-5 満たす
受入基準: C6-7 満たす
受入基準: C6-8 満たす
受入基準: C6-9 満たす
受入基準: C6-10 満たす
受入基準: C6-11 満たす
受入基準: C6-12 満たす
受入基準: C6-13 満たす
受入基準: チェック1 満たす
受入基準: チェック2 BLOCKED 判断=利用者の指示（2026-12-21）
マージの反映: なし
```

- この周の起票: 0 件（決定は PR コメントの残課題に書く。起票は親が振り分けで直すとした行だけ）

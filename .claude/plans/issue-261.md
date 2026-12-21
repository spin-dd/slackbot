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
| C6-2 | 成功しても設定のフォルダの中身が変わらない | テスト `C6-2:`（フォルダの木と中身の比較） |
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
| チェック 1 | 各ケースに `C6-n:` のテストがあり `npm run verify` が緑 | `npm run verify` |
| チェック 2 | C6-8・C6-9 を Windows の実機で確かめた | BLOCKED ではなく「確かめていない」と PR に書く（Issue の基準が「実機で確かめられなければ、確かめていないと PR に書く」と定めている）。分類: 環境（Windows 機）が無い |

### 不変条件と、それを破りうる経路

アプリの入口: `spin-slackbot update <引数>`（`main` → `update`）。ほかに update へ入る経路は無い（`service`・`cloud`・`start` は update を呼ばない）。

- **I1（タグの形）**: `^v\d+\.\d+\.\d+$` に当たる 1 引数だけが npm に届く。経路: 引数なし・2 つ以上・`0.2.0`・`v0.2.0-rc.1`・`v1.2`・前後の空白・改行つき（`$` が末尾の改行に当たらないか）。いずれも npm を起こさず使い方・0 以外。
- **I2（置き場所の見分け）**: npm のグローバルの置き場所に入っているときだけ、その置き場所に入れ直す。別の置き場所には入れない。経路: POSIX の global（`<prefix>/lib/node_modules/slackbot/dist/`）・POSIX の npx キャッシュ・Windows の global（`<prefix>\node_modules\slackbot\dist\` と `<prefix>\spin-slackbot.cmd`）・Windows の npx キャッシュ・プロジェクトの `node_modules`・ソースの作業フォルダ（`dist/` の外）。
- **I3（終わり方）**: 成功は npm が 0 で終わり、かつ止める知らせを受けていないときだけ 0。それ以外は 0 以外で、成功の文を出さない。経路: npm が 0 以外・起動できない（ENOENT）・止める知らせ（SIGINT・SIGTERM・SIGHUP）が npm の終わる前に来る・npm の終わりと同時に来る・止める口の取り付けに失敗する。
- **I4（設定と動いている bot に触れない）**: update は `~/.config/slackbot/` を読みも書きもせず、動いている bot を止めない。経路: 成功・失敗・止める知らせの全部。
- **I5（止める知らせの受け手の後始末）**: 受け手は終わるとき必ず外す（残すと後の処理が node の既定で止まらない）。経路: 成功・失敗・例外・止める知らせ。
- **I6（Windows の npm の起こし方）**: Windows でも npm を shell なしで起こせる形（node で npm-cli.js）にするか、起こせなければ ENOENT として C6-8 の知らせに倒す。npm 以外のコマンドの起こし方（gh・claude・git）は変えない。経路: `createRealProcessRunner` を使う全部の呼び出し（update・check・start・service・cloud deploy・F 系）。

### この環境では証明できないもの（未証明）

- **Windows の実機での C6-8・C6-9**: 実機が無い。テストは `platform` と `exists` を差し替えた見分けと、`resolveWindowsCommand` の純粋なテストまで。npm-cli.js の場所の見つけ方（`npm_execpath`・node.exe の隣）が実際の Windows の npm の配置に当たるか、`spin-slackbot.cmd` が npm の global の置き場所の直下に置かれるかは、実機でないと確かめられない。PR コメントに「確かめていない」と書き、コードレビューでの確認をお願いする。
- **本物の Ctrl-C と本物の npm**: 偽の止める知らせの口でテストする。本物の端末で Ctrl-C を受けて npm の子が止まるか（`stopOnAbort` の SIGTERM）は、実機の端末が無いので確かめていない（本物の口 `createRealStopSignals` は C2 が使っている既存の口）。

### BLOCKED

- なし（上の未証明は、手段を用意すれば消える欠落ではなく、この PC に Windows が無いという環境の限界で、Issue の基準が「確かめていないと書く」を許している）。

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| 止める知らせを受けたとき npm を止めるか | 止める（`AbortSignal` で `stopOnAbort` の SIGTERM→5 秒後 SIGKILL） | 仕様「npm を止めるかは実装で決める」。端末の Ctrl-C は前面のプロセスグループの全部に届くので npm の子も同時に SIGINT を受ける。受け手を置いたので node は既定で落ちず、npm の終わりを待って 0 以外で返す。 |
| 同じ版が入っているとき npm を動かすか | 動かす（今までどおり） | 仕様「実装で決める」。C6-12 は npm を動かして成功する形で確かめる。 |
| タグの後の余分な引数 | 使い方・0 以外（今までどおり） | 仕様「実装で決める」。 |
| Windows で見つからない npm | ENOENT として C6-8 の知らせ | `npm.cmd` は Node 22 の `shell: false` で起こせない（EINVAL）ので、起こせる形を試して無ければ確かめるよう知らせる。 |
| `wrangler`（cloud deploy）は Windows で同じ理由で起こせない見込み | この周では直さない（範囲外） | C5 の周の範囲。PR コメントの残課題に書く。 |

## 関門の進捗（再開点）

- 実装のコミット: `e9175645cc332bb5cd534250bf41804b1fb6d2bb`。`npm run verify`（run-serial.py 越し）緑・837 件中 pass 833・fail 0（skipped は既存の分）。
- 周の在り処・base は上のとおり。
- 割り目: 割らない（cruise の周）。
- Verifier 1 パス目: 未
- /code-review 1 パス目: 未
- 1 パス目の指摘対応の起点 SHA: 未
- 2 パス目・狭いパス: 未
- 外部レビュー: 未
- 交絡を潰した手順: 実験なし
- 反証・差し戻し: 未

```dev-loop-gates
周の base: 40ae114e109d428c9423f104b75017c0b8b31da9
```

- この周の起票: 0 件（決定は PR コメントの残課題に書く。起票は親が振り分けで直すとした行だけ）

# 引き継ぎ（v1 の仕様レビュー・2026-12-12）

`build/` の下のファイル（判定役の報告・形式検査のモデル・判定役の費用）は Git の対象外で、このファイルを書いたマシンにだけある。

## 利用者の指示（このセッションで受けたもの）

- 収束するまで、Q&A の回答は推奨で暫定に採って進める。
  - 判定役が出す `判断が要る` の質問も、推奨で暫定に採る（推奨が `なし` の行は止まる）。
- Issue #2（クラウドの形: Cloudflare Workers で受け付け、GitHub Actions の claude-code-action で実行）の機能も v1 に含める。
- 講座（セミナー）の事情は判断に使わない。Issue #2 の「第 4 回の講座」「#homepage」「ai-seminar-coo」の記述は、要求の材料にしない。
- 正本は公開リポジトリなので、個人名を書かない。
- 仕様レビューの判定役は、連携の照合先を用意してから走らせる（spec-review の手順 3 で「用意してから呼び直す」を選んだ）。

## 今の状態

**要求（PR #8 でマージ済み）**

- Issue #2 のクラウドの形を `requirements/requirements.md` の「クラウドの形」の節に足した。
- 決まっていない 10 点を Q-R-018〜027 で起票し、推奨で暫定に採った（`暫定反映`）。
- 決定表に `bot の形` の列とクラウドの形の行を、用語集に PC の形・クラウドの形・確認事項を、目的の表に K-002 を足した。

**仕様（PR #9 でマージ済み。spec-review の手順 2 まで）**

- `spec/cloud.md` を足した（G1〜G5: 受付・作業を頼む・結果を返す・続きの依頼と順番待ち・打ち切り）。
- 前の回の判定役の報告（`build/spec-review/v1-round1/`）の指摘を、`request.md`・`cli.md`・`scope.md`・決定表に反映した。
  - 依頼ごとの結果のコメントの印・順番待ちの追い越しの禁止・止まったときの依頼の扱い・返す文の表・経過時間の終点。
  - 設定の検査の項目の表・終了コード・C5 `slackbot cloud deploy`・D1 配るもの。
  - 決定表に `出来事`・`スレッドの中の発言` の列を足し、7 行目の矛盾と 6 行目の追い越しを直した（総当たり 64 通りで抜け 0・矛盾 0）。
- 利用者が決めることは Q-S-010〜018 で起票し、推奨で暫定に採った。
- Q&A 表は 45 行で、暫定の行が 28 件（Q-R-018〜027・Q-S-001〜018）。回答待ちの行は 0 件。
- 条件 1（`check-spec-exit.py`）は満たす。テストケースは 133 件。

**仕様レビューの記録**

- 判定役はまだ走らせていない。`spec-review/v1.csv` は無く、実行は 0 回（上限 3 まであと 3 回）。
- `build/spec-review/v1-round1/` の報告は前の仕様に対するもので、記録には入れず、仕様を直す材料にだけ使った。
- 前の回の Formal Checker のモデルが `/var/folders/m0/27vm0kbd5ys1_rs1l54zmwq00000gq/T/formal-botflow-JtxjfV` に残っている。もう使わないので、`formal-baseline.py cleanup` で消してよい。
- `build/spec-review/v1-judges-pending.csv` は前の回のもので、次の回の手順 3 で消される。

## 次にすること（順に）

1. 4 つの連携先の資料を手元に置き、正本の `CLAUDE.md` に 1 行ずつ書く（書き方は spec-loop の `references/tree.md` の「連携の契約」）。
   ```
   連携の照合先: Slack <手元のパス>
   連携の照合先: GitHub <手元のパス>
   連携の照合先: Claude Code <手元のパス>
   連携の照合先: Cloudflare <手元のパス>
   ```
   - 公式の資料のリポジトリの clone でよい（例: `slackapi/bolt-js`・`github/docs`・`anthropics/claude-code-action`・`cloudflare/cloudflare-docs`）。
2. `/spec-loop:spec-review` を呼び直す。
   - 手順 2 の仕様は書いてあるので、手順 3 で 3 体の判定役を走らせるところから始まる。
   - 判定役の `判断が要る` は、推奨で暫定に採る。
3. その後は `/spec-loop:autopilot 1` を対話で起動して線を決め（上限は `周 <N> まで続ける`、判断が要るは `推奨を暫定で採る`）、`claude -p` の外側のループで回す（下の通しの手順）。
4. 止まったら `/spec-loop:req-loop` で暫定の行をまとめて確かめる。暫定の行が残るうちは、サインオフも scaffold も止まる。

## 別のターミナルから長期トークンで回す（通しの手順）

`<名前>` は別のアカウントに付ける名前（例 `sub`）。改善の課題: hdknr/claude-code-setup#1944。

### 0. 新しいターミナルを開く

Claude Code の外の、ふつうのターミナルで始める。トークンの登録は、Claude Code のセッションの中では止まるため。

```bash
cd ~/Projects/spin/slackbot
git switch main && git pull

# プラグインの場所（最新の版）
DL=$(ls -d ~/.claude/plugins/cache/claude-code-setup/dev-loop/*/ | sort -V | tail -1)skills/dev-loop/scripts
SL=$(ls -d ~/.claude/plugins/cache/claude-code-setup/spec-loop/*/ | sort -V | tail -1)scripts
echo $DL; echo $SL
```

### 1. 別のアカウントの長期トークンを登録する

1. ブラウザで claude.ai に別のアカウントでログインしておく。
2. 別のタブで `claude setup-token` を打つ。ブラウザで認証すると、トークンが表示される。
3. 元のタブで登録し、登録できたかを確かめる。

```bash
bash $DL/launch-with-long-token.sh --account <名前> --store-token   # 求められたらトークンを貼る
bash $DL/launch-with-long-token.sh --account <名前> --status        # 入っているか確かめる
```

トークンは macOS のキーチェーンに入る。`.zshrc` やリポジトリには書かない。

### 2. `claude -p` に渡す権限の settings を作る

```bash
mkdir -p build/autopilot
sed "s|@SPEC_LOOP_ROOT@|${SL%/scripts}|g" tools/autopilot/settings.template.json > build/autopilot/settings.json
```

spec-loop を更新したら、場所が変わるのでこの行を打ち直す。

### 3. 対話で、要求と仕様の続きを進める

autopilot に渡す前に、上の「次にすること」の 1・2 は対話で行う。照合先の用意は利用者の仕事で、autopilot には入っていないため。

```bash
bash $DL/launch-with-long-token.sh --account <名前> --settings build/autopilot/settings.json
```

1. 起動したら `/status` で、別のアカウントで動いていることを確かめる。
2. 「次にすること」の 1 の照合先の行を `CLAUDE.md` に書いてから、`/spec-loop:spec-review` を呼ぶ（「次にすること」の 2）。
   - 手順 3 で 3 体の判定役が走り、指摘の振り分けまで進む。
3. PR を作るところまでは頼める。マージはこのセッションの権限設定で拒否されるので、`! gh pr merge <番号> --merge --delete-branch && git switch main && git pull` を自分で打つ。

### 4. 同じセッションで、autopilot の線を決める

```
/spec-loop:autopilot 1
```

線を訊かれる。決めておいた案は次のとおり。

| 線 | 選ぶ値 |
| --- | --- |
| 上限 | `周 3 まで続ける` |
| 判断が要る | `推奨を暫定で採る` |
| commit | `PR で止まる` |
| 止まる地点 | `spec-review を抜けたら` |

- この起動では、線を台帳（`.claude/plans/spec-autopilot-v1.json`）に書き、権限を点検するだけで、仕様の作業は進めない。
- 手順 3 で `--settings build/autopilot/settings.json` を付けて起動したので、点検はループと同じ権限で行われる。
- 点検で「要対処」が出たら、その許可を `tools/autopilot/settings.template.json` に足し、手順 2 で作り直してから、もう一度点検してもらう。
- 選んだ線それぞれの意味（とくに「PR で止まる」が周ごとに止まるのか）は、ここで autopilot の説明を読んで確かめる。

確かめたら、セッションを `/exit` で終える。

### 5. 外側のループで回す

```bash
caffeinate -i python3 $SL/autopilot-loop.py 1 \
  --claude "bash $DL/launch-with-long-token.sh --account <名前>" \
  --max-total-usd 50 \
  -- --settings build/autopilot/settings.json
```

- `caffeinate -i` は、回している間に Mac がスリープしないようにする。
- ループは、台帳の状態が `running` の間だけ `claude -p` で autopilot を 1 段ずつ進める。
- 使用量の上限に当たったら、解除の時刻まで待ってから続ける。週の上限のように長く待つことになる場合は、待たずに止まる。
- 次のときに止まり、macOS の通知を出す。
  - 前に進まなくなったとき。
  - 起動の回数の上限に達したとき。
  - `--max-total-usd` に達したとき（金額は目安なので、変えてよい）。
- ターミナルを閉じても回し続けたいなら、`tmux` の中で起動する。

### 6. 止まったら

```bash
python3 $SL/autopilot-ledger.py status 1    # 止まった理由と、次にすること（next）が出る
ls .claude/plans/spec-autopilot-v1-loop/    # 起動ごとのログ
```

- 台帳が `stopped`: `next` に書かれたことを済ませる（推奨の無い質問に答える、届いた PR をマージする、など）。済んだら、もう一度回す。
  ```bash
  python3 $SL/autopilot-ledger.py set 1 status=running
  # 手順 5 のコマンドをもう一度
  ```
- 台帳が `done`: 仕様レビューを抜けている。手順 7 へ進む。
- 前に進まずに止まった: ログの最後を見る。権限で拒まれたなら、手順 4 の点検と同じように許可を足し、settings を作り直す。

### 7. 終わったら（人が確かめる）

1. 対話のセッションで `/spec-loop:req-loop` を呼び、暫定で採った回答をレビュー会の資料（PPTX）にまとめる。
2. 暫定の行を確かめ、推奨のままでよいか、別の選択肢にするかを答える。
3. 違う答えにした行があれば、その分を `/spec-loop:spec-review` でもう一度通す。
4. 暫定の行が無くなったら、要求確定のサインオフ、scaffold、開発（dev-loop）へと進める。

| 場面 | 使うもの |
| --- | --- |
| 手順 3・4（対話） | `launch-with-long-token.sh --account <名前> --settings …` |
| 手順 5（自律） | `autopilot-loop.py … --claude "… launch-with-long-token.sh --account <名前>"` |

どちらも別のアカウントのトークンで動くので、今のアカウントの週の上限には掛からない。

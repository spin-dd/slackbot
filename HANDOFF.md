# 引き継ぎ（v1 の仕様レビュー 1 回目の実行の後・2026-12-12）

`build/` の下のファイル（判定役の報告・振り分けの下書き・差分）は Git の対象外で、このファイルを書いたマシンにだけある。

## 利用者の指示（受けたもの）

- 収束するまで、Q&A の回答は推奨で暫定に採って進める。
  - 判定役が出す `判断が要る` の質問も、推奨で暫定に採る（推奨が `なし` の行は止まる）。
- Issue #2（クラウドの形）の機能も v1 に含める。
- 講座（セミナー）の事情は判断に使わない。
- 正本は公開リポジトリなので、個人名を書かない。
- マージは利用者が打つ（auto モードではマージが拒まれる）。PR まで作り、`! gh pr merge <番号> --merge --delete-branch && git pull` を示す。

## 今の状態

**仕様レビュー（spec-review）v1 の実行 1 回目: 抜けていない**

- 判定役 3 体で、1 回目のレビュー・2 回目のレビュー・狭いパスを回した。
  - Red Team は Sonnet、Domain Checker は Fable、Formal Checker は Sonnet で呼んだ。費用は `spec-review/v1-judges.csv` にある。
- 記録は `spec-review/v1.csv`（実行の行）・`spec-review/v1-findings.csv`（指摘 101 件）・`spec-review/v1-judges.csv`（判定役 9 起動）。
- 条件 1 は満たす（`check-spec-exit.py`）。
- 条件 2〜4 は満たさない。狭いパスで、効く重さ（`結果が割れる`）の指摘が 7 件出た。狭いパスの指摘は決まりどおりその回では直していない。
  - F3: 要約の目印（Q-S-031）と、直していない F3-7・F3-11 が矛盾する。目印の文字列・2 回出るとき・後に 0 行のときが決まらない。
  - G2: `cloud.md` の「共通」が「結果のコメントの先頭に 3 行の要約を書く」のままで、目印の形と 2 通りある。
  - C2: Slack につながらないときの終了コードが「1 でない」で、値が決まらない。
  - F1: 起動した時刻の定義と、比べる精度が決まらない。
  - F5・G4: 範囲の外に足した 2 行（クラウドで応答の後の処理が止まる・結果を返した後に実行が止まらない）は、失敗が見えず戻らないので線に当たらない。Formal Checker の `cloud_o_stuck` も同じ場面で行き止まりを出した。範囲の線を動かす判断なので、次の回は共有の Q&A 表への起票を検討する。
- 条件 5（内部の行の確かめ）は満たす。D-S-001（保存場所は Durable Objects）は「利用者に見える結果は変わらない」と確かめた。
- 実行の上限（3）まで、あと 2 回。
- 直さずに残した `補い` は、指摘の表の `結果` が `次の回` の行である（2 回目と狭いパスのもの）。

**Q&A 表**

- 共有の表は 60 行。暫定の行が 43 件（Q-R-018〜027・Q-S-001〜033）、回答待ちは 0 件。
- この実行で Q-S-019〜033 を起票し、推奨で暫定に採った。範囲を決め直す質問は Q-S-025〜027・030・032・033。
- 内部の表 `docs/v1/spec/qa-dev.csv` に D-S-001 を足した。

**仕様の規模**: テストケース 173 件（実行の前は 133 件）・仕様 1499 行・要求 295 行・決定表 14 行。

**形式検査のモデル**: `docs/v1/spec/formal/pc-flow/` と `docs/v1/spec/formal/cloud-flow/`（README に記録。状態遷移図は pc-flow だけ——cloud-flow は図を作る走らせ方が 600 秒で終わらなかった）。走らせ直しは 2 つとも「満たす」。

**照合先で確かめられなかった事実**（Domain Checker）

- `workflow_run` で、上限で止まった作業が `cancelled` か `timed_out` か。起動の条件に当たらなかった実行が `skipped` か `success` か。直した仕様では、どちらでも結果は同じ。
- GitHub の課題の題・本文・コメントの長さの上限。
- スレッドの中の `app_mention` に `thread_ts` が入るか。
- CLI の `claude --cloud` で作ったセッションの許可のモードと、端末の無い子プロセスでの振る舞い。作業フォルダに remote が 2 つ以上あるとき、どれを対象にするか。
- Durable Objects の無料の枠の数（料金のページの部品が sparse checkout に無い）。
- Claude の利用規約・月額契約の利用の条件。
- どれも要求「試作で確かめること」で確かめるか、照合先を足す。

**手で消すもの**: `/tmp/fc-dump.0oDf7K`（Formal Checker の図の作業ディレクトリ。`formal-baseline.py cleanup` は `/tmp` の下を消さない）。

## 次にすること（順に）

1. この PR をマージする。
2. autopilot の線を決める（対話。下の「autopilot で回す」の 1〜2）。
3. 外側のループを回す（同じく 3）。spec-review の 2 回目の実行が、上の 7 件を直すところから始まる。
4. 止まったら `/spec-loop:req-loop` で暫定の行をまとめて確かめる。暫定の行が残るうちは、サインオフも scaffold も止まる。

## autopilot で回す

`tools/autopilot/run.sh` が手順をまとめている。長期トークンのアカウントは `alt`、版は 1、費用の上限は 50 ドル（どれも既定値）。

1. 長期トークンで対話の claude を起動する（Claude Code の外のターミナルで）。
   ```bash
   cd ~/Projects/spin/slackbot && git switch main && git pull
   tools/autopilot/run.sh chat
   ```
2. 起動したら `/status` で `alt` のアカウントで動いていることを確かめ、`/spec-loop:autopilot 1` を打って線を決める。決めておいた案は次のとおり。

   | 線 | 選ぶ値 |
   | --- | --- |
   | 上限 | `周 3 まで続ける` |
   | 判断が要る | `推奨を暫定で採る` |
   | commit | `PR で止まる` |
   | 止まる地点 | `spec-review を抜けたら` |

   - この起動は、線を台帳（`.claude/plans/spec-autopilot-v1.json`）に書き、権限を点検するだけで、仕様の作業は進めない。
   - 点検で「要対処」が出たら、その許可を `tools/autopilot/settings.template.json` に足してから、もう一度点検してもらう（`run.sh` は起動のたびに settings を作り直す）。
   - 確かめたら `/exit` で終える。
3. 外側のループを回す。
   ```bash
   tools/autopilot/run.sh loop
   ```
   - 台帳が `running` の間だけ、`claude -p` で autopilot を 1 段ずつ進める。
   - 前に進まない・起動の回数の上限・費用の上限で止まり、macOS の通知を出す。
   - ターミナルを閉じても回し続けたいなら、`tmux` の中で起動する。
4. 止まったら `tools/autopilot/run.sh status` で、止まった理由と次にすること（next）を見る。
   - `stopped`: next を済ませてから `tools/autopilot/run.sh resume`。
   - `done`: 仕様レビューを抜けている。対話で `/spec-loop:req-loop` を呼び、暫定の行を確かめる。

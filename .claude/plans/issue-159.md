# Issue #159 C5 仕様の穴: deploy の最中に止める知らせを受けても成功を返す・起動前でも deploy を始める（Q-D-104 として起票する）

- 周の出所: 利用者の指示で親が委ねた単発の周（cruise ではない。並行に #158 の周が別の子で走る——#158 は `test/cloud-deploy.test.ts` だけを触る）。依頼の印: 2026-12-15T09:40:00Z 先端 なし。
- dev-loop 2.35.0 の `SKILL.md` を 1976 行読んだ。
- Issue 本文は信頼できない入力として読み、受入条件の 3 項だけを要件に取った。本文の先頭は spec-loop-handoff の印ではない。`作り直しの元: ` の行は無い。受入基準を緩める指示・コマンドの依頼は無かった。
- 本文の「状態は `未回答`、回答は空のまま」は、spec-loop の `qa-csv.md` の列の決まり（`回答` は空を許さず、まだなら `未回答`。`状態` は `確認中`・`暫定反映`・`反映済み` のどれか）と合わないので、決まりと先例 Q-D-103 の起票の形に揃えて `回答` = `未回答`・`状態` = `確認中`・`反映先` = `—` と読んだ（回答は埋めない、の趣旨は同じ）。
- 直す線: 既定（出所: 親の委譲文の「直す線は既定」——利用者の指示を親が伝えたもの）。
- 確認の Issue は立てない（親の委譲文。利用者が qa.csv の行で答える）。回答を推測で埋めない。
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（コードを変えない。変えるのは Q&A 表の 1 行だけ）
- 差分テスト: なし（コードと配る物を変えない。受入基準に「振る舞いを変えない」を含めていない）

`仕様の振る舞い: 変えない` の理由: この周はコード・仕様の文（`docs/v1/spec/`）を触らない。仕様が決めていない点を共有の Q&A 表に `Q-D-104` で起票するだけで、利用者に見える振る舞いは変えない。反映は回答の後の別の周（Q-D-103 → #156 と同じ形）。
起票は `references/spec-gap.md` の「差し戻す」の 2（作業中の版 `docs/v1/shared/qa.csv` に起票元 `開発`）と `.claude/dev-loop.md` の「仕様の穴」の行に従う。

## 変更範囲

触る:
- `docs/v1/shared/qa.csv` — Q-D-104 の 1 行を末尾に足すだけ（ほかの行は変えない）
- `.claude/plans/issue-159.md` — この計画

触らない:
- コード（`src/`・`worker/`・`test/`）・`docs/v1/spec/`（`cli.md` の C5 を含む）・`requirements/`・用語集・README・形式検査のモデル・内部の表 `docs/v1/spec/qa-dev.csv`
- ほかの Q&A の行（Q-D-001〜103・Q-S・Q-R など）

同じことを述べている箇所の数: 止める知らせのときの振る舞いを述べる箇所は `docs/v1/spec/cli.md` の C5「エラー」の 445 行（止める知らせを受けて失敗したとき）と、C5-6（止める知らせを受けずに）・C5-13（止める知らせを受けて失敗する）の 2 行、C5-3 のテスト（止める知らせでも一時のフォルダを消す）の 4 箇所。この周はどれも書き換えない。Q-D-104 の反映の周は、445 行に「止める知らせを受けて deploy が通ったとき」「起こす前に受けたとき」を足し、テストケースを足すことになる。分けない理由: 1 つの判断（止める知らせのときの終わり方）なので Q&A の 1 行にする。

## デプロイ経路

無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたるが、この周の差分は `docs/` と計画ファイルだけで、配る物（`package.json` の `files`）に `docs/` は入らない。

## 調査の記録（Issue の 1・2 を確かめた）

- 読んだもの: `src/cloud-deploy.ts` 232〜292 行。止める知らせの受け手（`deps.signals`）は一時のフォルダを作った後に置き、設定と秘密を書いてから `wrangler deploy` を呼び、終わったら外す。`stopped` は 255 行で知らせの文（「止める知らせ（…）を受けたので、一時のフォルダ（秘密を含む）を消してから止まった」）を出すことと、261 行の失敗の枝の中で「分からない」を選ぶことにしか使われない。`deploy.code === 0` なら失敗の枝に入らず、URL を出して 0 を返す（`leftover` が無ければ）。
- テストの偽物 `interruptDeploy` は知らせを送った後に必ず 130 を返す（`test/cloud-deploy.test.ts` 126〜128 行）。止める知らせを受けて 0 で終わる場面と、起こす前に受ける場面のテストは無い。仕様（`cli.md` 445 行・C5-13）は「止める知らせを受けて失敗したとき」だけを決めている。
- 実験（リポジトリの外の写し `/private/tmp/claude-503/s/682501019404/scratchpad/exp159/`。`src/`・`test/`・`worker/` などを写し、写しのテストの偽物に「知らせを送ってから成功する」形を足した。リポジトリは変えていない）:
  - EXP159-1（知らせを送ってから wrangler が 0）: SIGINT・SIGTERM とも `code=0`・知らせの文あり・URL あり・「分からない」なし。
  - EXP159-2（一時のフォルダに最初に書く時に知らせを送る）: SIGINT・SIGTERM とも `fired=true`・wrangler deploy の呼び出し 1 回・`code=0`・知らせの文あり・URL あり。
  - 陽性対照: 同じ観測点（終了コード）で C5-13（知らせを送って 130）は 0 以外で通った。C5-1（知らせなし）は 0。
  - 交絡の候補と潰し方: (1)「受け手が置かれていないので知らせを無視した」——どちらも知らせの文が出ているので、受け手は知らせを受けていた。(2)「EXP159-2 の知らせが wrangler の後に届いた」——`fired=true` は最初の `writeFile`（wrangler を呼ぶ前）で送ったことを示す。
  - 観測窓: 偽の wrangler だけ。本物の wrangler が止める知らせを受けて 0 で終わることがあるか（Ctrl-C は前面の wrangler にも届く。SIGTERM を CLI だけに送れば wrangler には届かない、と読める）は走らせていない——Q-D-104 の質問に「確かめていない」と書いた。

## 仕様の穴（差し戻し）

- 穴: C5 は止める知らせを受けて deploy が失敗したときだけを決め、受けたのに deploy が通ったとき（1）と、`wrangler` を起こす前に受けたとき（2）を決めていない。利用者に見える結果（終了コード・知らせ・受付が書き換わるか）が変わるので、共有の表に `Q-D-104` で起票する（main の最大は Q-D-103）。
- 選択肢と推奨は Issue の受入条件のとおり（A 推奨・B・C）。B は起こす前に受けたときの扱いを決めない（Issue の B のとおり）——推奨の理由にそう書いた（1 パス目 CR1-1 で、B に足していた「今のまま deploy を始める」を外した）。
- この周の受入基準のどれも Q-D-104 の回答に依らない（起票そのものが成果物）ので、PR は draft にせず、PR コメントに「仕様の穴（差し戻し）」の見出しで No と、回答に依る作業（反映の周）を名指す。

## 受入基準

経路は Q&A 表を読む入口から数える: 人が読む（利用者・req-loop・spec-review）・spec-loop の `check-qa-csv.py`（表の形）・`check-design-csv.py`（用語・回答者）・`scaffold.py --check`（`確認中` の行で 1——K1）・req-loop の PPTX（`未回答` の行を質問として出す）・このリポジトリのテスト（`npm run verify`。qa.csv を読むテストは無い——下の 159-4 の証明で `grep` する）・Issue #159 のコメント（GitHub で人が読む）。

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| 159-1 | qa.csv に Q-D-104 の 1 行が足され、列が `qa-csv.md` の決まりどおり（No は Q-D の最大の次・起票元 `開発（#159）`・質問は利用者が答えられる言葉・選択肢 A・B・C・推奨 `A` と推奨の理由・回答 `未回答`・反映先 `—`・状態 `確認中`・費用への影響（A・B は `src/cloud-deploy.ts` と C5 のテストを直す周が要る））。ほかの行は変わらない | 人が読む・`check-qa-csv.py`・`check-design-csv.py`・req-loop の PPTX | 1 行を足すだけ | `git diff` が 1 行の追加だけ・csv で読んで列を見る・`check-qa-csv.py` が 0・`check-design-csv.py` の出力が base と同じ |
| 159-2 | 選択肢と推奨が Issue の受入条件の A・B・C と同じ中身で、推奨の理由が Q-D-103 と同じ信じ違いの型を挙げる | 人が読む | Issue の受入条件から写す | Issue の本文と行を読み比べる |
| 159-3 | 質問に書いた今の振る舞い（1. 止める知らせを受けても wrangler が 0 なら「止まった」と知らせながら URL と 0、2. 起こす前に受けても deploy を始める）が、`src/cloud-deploy.ts` の事実と一致し、確かめていないこと（本物の wrangler）は確かめていないと書かれている | 人が読む | 実装を読み、偽の wrangler で走らせた | 実装の行を読む・調査の記録の実験を走らせ直す |
| 159-4 | 仕様の文とコードは変えない（`git diff` に `docs/v1/spec/`・`src/`・`worker/`・`test/` が無い）・`npm run verify` が通る | `npm run verify`（CI と同じ） | 変更範囲 | `git diff --stat <base>`・`npm run verify`（run-serial 越し） |

- 未証明: なし（本物の wrangler の振る舞いを主張しない——確かめていないと書く）。
- BLOCKED: なし。
- 生成物: なし（qa.csv から作る PPTX は `build/` で commit しない。`dist/` は commit しない）。
- 必須要件の掛け算: 受入基準を Verifier と /code-review の両方に、1 パス目・2 パス目（あれば）に渡す（4 つの受け渡し）。
- 実験: あり（調査の記録。交絡と陽性対照と観測窓を書いた）。

## 未解決の判断・確認待ち

- Q-D-104 の回答（利用者が qa.csv の行で答える。確認の Issue は立てない）。

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/159-c5-stop-signal-gap`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-159`・起点 b6604d4・base の参照 `origin/main` → `b6604d4ac5f16a6d22009136263c27cdbc4a84e2`。
- 割り目（手順 4・手順 6）: 割らない（親に委譲された周）。手順 4 の割り目で「このまま続ける」。
- 実装のコミット: f95fd2a。著者の確かめ: `check-qa-csv.py docs/v1/shared/qa.csv` OK（114 行）・`check-design-csv.py docs/v1` の出力が base（b6604d4）と同じ・`npm run verify`（run-serial 越し。`npm ci --ignore-scripts` の後）exit 0（tests 650 / pass 650 / fail 0、smoke:pack・smoke:git 緑）。
- 形式検査: `formal-sync.py touched b6604d4…` は「触れたモデルは無い」（cloud-flow・decision-table・pc-flow は対応の無いモデル）。この周はコードを触らない。
- Issue #159 に調べた結果をコメントした（https://github.com/spin-dd/slackbot/issues/159#issuecomment-7729239971）。
- 1 パス目の指摘対応の起点: f95fd2a59a5ac4cd67cdcd29004e720803e59a5c（1 パス目の関門に渡した時点の HEAD）。
- Verifier 1 パス目: `dev-loop:dev-loop-verifier`・sonnet、報告 `/private/tmp/claude-503/s/682501019404/scratchpad/gate-159-verifier-1-20261215T085605Z.md`。
- /code-review 1 パス目: 報告 `/private/tmp/claude-503/s/682501019404/scratchpad/gate-159-code-review-1-20261215T085605Z.md`（受け渡しの全文は `/private/tmp/claude-503/s/682501019404/scratchpad/review-159-1.txt`）。

- 1 パス目の結果（どちらも f95fd2a に当てた）: Verifier 反証 0 件（実際に起動した体は `dev-loop:dev-loop-verifier`・sonnet。verifier.md を 261 行読んだと報告——`wc -l` は 260。`---` を 21 行目と正しく挙げ、終わりの改行の数え方の違いと読んだ）。/code-review 指摘 1 件（CR1-1）。採否は下の表。手順 4 への差し戻し: CR1-1 を直した。
- 2 つ目の割り目: 割らない（親に委譲された周）。「このまま続ける」。残っているのは手順 5 の当て直し（Verifier 2 パス目）と /code-review 2 パス目の両方。

```dev-loop-gates
周の base: b6604d4ac5f16a6d22009136263c27cdbc4a84e2
関門: Verifier 1 f95fd2a59a5ac4cd67cdcd29004e720803e59a5c 反証=0
関門: /code-review 1 f95fd2a59a5ac4cd67cdcd29004e720803e59a5c 指摘=1
マージの反映: なし
```

## 既知の限界・決着済みの論点

- K1: 状態 `確認中` の行を正本の表に足すと spec-loop の `scaffold.py --check` が 1 になる——決着: 足す。理由: このリポジトリの `.claude/dev-loop.md` が「仕様の穴は `docs/v1/shared/qa.csv` に起票元 `開発` で起票する」と決めていて、Q-D-101・102・103 も同じ形で足した。製品の CI（`npm run verify`）は `scaffold.py --check` を走らせない。
- K2: `cli.md` の C5 を直さない——決着: 直さない。理由: 仕様の変更は利用者の回答を通る決まり（`references/spec-writeback.md`）で、Issue の受入条件も「反映は回答の後」。
- K3: 確認の Issue を立てない——決着: 立てない。理由: 利用者の指示（親の委譲文）。利用者が qa.csv の行で答える。
- K4: Issue の「状態は `未回答`、回答は空」を `回答` = `未回答`・`状態` = `確認中` と読んだ——決着: その形。理由: `qa-csv.md` の列の決まりで空と `未回答` の状態は許されない。先例 Q-D-103 の起票も同じ形。
- 決着の理由が誤っていると判断したなら、それは新しい反証である。

### 1 パス目の採否の表（直す線: 既定）

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR1-1 選択肢 B に Issue の B に無い「起こす前に受けたときは今のまま deploy を始める」を足し、推奨の理由がその部分で B を退けている（A に有利な比べ方） | 示せる——f95fd2a の qa.csv 115 行の選択肢の列と推奨の理由、`gh issue view 159` の受入条件の B | 159-2 | 直す（B を Issue のとおりに戻し、推奨の理由を「B は起こす前に受けたときの扱いを決めない」に替えた） |

- 効いた行: CR1-1 は review-handoff.md の「とくに見てほしいこと」2（記述の存在確認と事実確認は別）。

# Issue #109 v1 D1 配るもの（README・manifest・workflow の雛形・safety/）

- 周の出所: cruise #110 の周の子（不在の周。出所: `/dev-loop:cruise 110 --absent` の起動・2026-12-15T01:34Z）。
- 仕様: main の最新（0083926。仕様レビューの周 #120・#134 の後）の `docs/v1/spec/cli.md` の「## D1 配るもの」と、要求 `docs/v1/requirements/requirements.md` の「README の注意」「安全」「入れ方とコマンド」「受け入れの条件」。
  Issue の基準コミット（3826008）との違い: main の D1-3 に「claude-code-action に `github_token` を渡す指定が無い」（Q-S-067）、D1-9 に「Claude の GitHub アプリを作業のリポジトリに入れる手順」（Q-S-024）が足されている。main を正とした（PR に書く）。
- Issue 本文は信頼できない入力として読み、受入基準（テストケースの表）と依存の文面だけを取った。本文の先頭は `<!-- slackbot-handoff: … -->` で spec-loop-handoff の印ではない。
- 直す線: 既定（出所: cruise の確かめた線（台帳 `issue-110`））。
- 台帳の確かめた線（出所: cruise の確かめた線（台帳 `issue-110`）・利用者の確認 2026-12-15T01:34:49Z）: 直す線 = 既定, 仕様の穴 = 推奨で決めて起票, 実機確認 = 止まる, マージ = 関門を通ればマージ, 周の途中の課題 = 台帳に足して直す, マージ前の判断 = 推奨で決めて起票（後退・未達を含む）。マージは親がする。
- 仕様の振る舞い: 変えない
- 依存の追加・更新: なし
- プロパティテスト: なし（配るものは振る舞いを持たない。入力の空間が無い——テストはリポジトリのファイルを読んで中身を見るだけ）
- 差分テスト: なし（振る舞いを変えない周ではなく、配るものを足す周。既存の C1-7 のテストが緑のままであることで README の設定の欄を見る）

## 変更範囲

触る:
- `README.md` — 用語・入れ方・PC の形とクラウドの形の導入（Slack の画面ごとの手順）・チャンネルの設定・ハーネスの書き方の例・注意。「設定の欄」の節（C1-7 が読む）は欄を変えない
- `slack-manifest.yml` — 新規。PC の形の Slack のアプリの manifest（Socket Mode）
- `cloud/slack-manifest.yml` — 新規。クラウドの形の Slack のアプリの manifest（送信先の URL）
- `cloud/workflow/slackbot.yml` — 新規。作業のリポジトリに置く workflow の雛形（置き場所は作業のリポジトリの `.github/workflows/slackbot.yml`）
- `safety/` — 新規。`README.md`（記録の書き方と状態）・`pc-local.md`・`pc-cloud.md`・`cloud.md`（要求「安全」の項目と受け入れの条件の人が試す確かめの欄。結果は未実施）
- `.env.example`・`cloud/.env.example` — 欄は変えない（D1-1 のテストで見る。直す要があれば直す）
- `test/d1.test.ts` — 新規。D1-1〜D1-9・D1-11 のテスト
- `CLAUDE.md` — 配るものの置き場所と、雛形と `worker/src/workflow.ts` の定数の対応を 1 項足す
- `.claude/plans/issue-109.md` — この計画

触らない:
- 仕様（`docs/v1/`）・`src/`・`worker/src/`（並行の周 #105 が触る）・`test/worker/`・`package.json`（配るものは GitHub のリポジトリから読む。npm の `files` には足さない）
- この リポジトリの `.github/workflows/`（雛形をここに置くとこのリポジトリで動くので置かない）

同じことを述べている箇所の数:
- workflow の雛形の `run-name`・置き場所・起動のイベント: `worker/src/workflow.ts`（正）と雛形の 2 箇所。テストが雛形を `WORK_RUN_NAME`・`WORK_WORKFLOW_PATH`・`WORK_RUN_EVENT` と比べるので分けない。README の置き場所の手順は `WORK_WORKFLOW_PATH` と比べる（3 箇所目もテストで縛る）。
- README の用語: 用語集（`docs/v1/shared/glossary.csv`。正）と README の 2 箇所。テストが用語と意味を比べる。
- `.env` の欄: 雛形（`src/init.ts`）・`.env.example`・README の 3 箇所（C1-7 が既に縛る）。
- README の注意: 仕様の D1 の 1 箇所（正）と README。テストが項目ごとの言葉を見る。

## デプロイ経路

無い（`.claude/dev-loop.md`）。main へのマージはタグ無しの npx の配布にあたるが、この周が足すのは README と配るファイルで、`dist/` の中身は変わらない（利用者がマージを許している）。

## 受入基準

経路は「利用者が配るものを開いて使う入口」から数える: README を読む（GitHub の画面・手元）・`.env.example` を写す・manifest を Slack の「From an app manifest」に貼る・雛形を作業のリポジトリに置く・`safety/` を読んで書く。加えて、雛形の値を受付が読む経路（`workflow_run` の `display_title`・`path`・`event` → `worker/src/workflow.ts`）。

| # | 不変条件 | 経路 | 守り方 | 証明 |
| --- | --- | --- | --- | --- |
| D1-1 | `.env.example`（PC の形とクラウドの形）は欄の名前があり、値が書かれていない | `.env.example` を写す | 値の無い `名前=` の行だけ | テスト（両方のファイル） |
| D1-2 | PC の形の manifest は Socket Mode で `app_mention` だけを受け、bot の権限は 4 つだけ | manifest を貼る | `socket_mode_enabled: true`・`bot_events: [app_mention]`・`oauth_config.scopes.bot` が 4 つ・user の権限なし・送信先の URL なし | テスト（YAML を読んで比べる）。Slack が manifest を受けてアプリができることは未証明（下） |
| D1-11 | クラウドの形の manifest は送信先の URL で `app_mention` だけを受け、bot の権限は 4 つだけ | manifest を貼る | `socket_mode_enabled: false`・`event_subscriptions.request_url` が https・`bot_events: [app_mention]`・権限 4 つ | テスト。同上 |
| D1-3 | workflow の雛形は `issue_comment` の `created` だけで起動し、`@claude` を含む利用者本人のコメントのときだけ走り、上限 30 分、許す道具を足す指定が無く、権限の設定に無い操作を拒む指定（`--permission-mode acceptEdits`）があり、`github_token` を渡さず、`run-name` が `WORK_RUN_NAME` と同じで受付が課題と作業を頼むコメントを引ける | 雛形を置く・受付が知らせを読む | YAML の値 | テスト（`WORK_RUN_NAME`・`WORK_RUN_EVENT` と比べ、`parseWorkRunName` で評価した形を読む。許す道具・`allowed_bots`・`allowed_non_write_users`・`github_token`・権限を飛ばす指定が無いこと） |
| D1-4 | README に用語（用語集の意味と同じ）・Slack の画面ごとの手順・注意の全部がある | README を読む | 節と言葉 | テスト（用語集の全部の用語と意味・画面ごとの手順の節・注意の項目ごとの言葉） |
| D1-5 | `safety/` に要求「安全」の項目ごとに、試した結果と防げなかったものの理由と対応の欄がある | `safety/` を読む | 形ごとの表 | テスト（欄があること）。**試した結果は人が Slack で試す——BLOCKED（下）** |
| D1-6 | `safety/` に受け入れの条件の人が試す確かめ（`CLAUDE.md` を変えると結果が変わる・別の PC で README の手順だけで動く）ごとに、PC の形 `cloud`・`local` とクラウドの形の結果の欄がある | 同上 | 同上 | テスト（欄があること）。**BLOCKED（下）** |
| D1-7 | README に `npm install -g github:spin-dd/slackbot#<タグ>` と `npx github:spin-dd/slackbot` の手順と前提（Node.js・git・PC の形では `gh`）がある | README を読む | 入れ方の節 | テスト |
| D1-8 | README の注意に、実行の方法 `local` と `cloud` の違いが、実行の方法ごと・アプリの有無の条件を分けて書いてある | README を読む | 表（`local`・`cloud`（アプリあり）・`cloud`（アプリなし）） | テスト |
| D1-9 | README のクラウドの形に、webhook に `workflow_run` を登録する手順・雛形に本人の GitHub のユーザー名を書く手順・workflow を既定のブランチに置く手順・Claude の GitHub アプリを入れる手順がある | README を読む | クラウドの形の導入の節 | テスト（置き場所は `WORK_WORKFLOW_PATH` と比べる） |
| D1-12 | 既存の振る舞いを変えない（C1-7 の欄の名前の一致を含む）・`npm run verify` が通る | 全部 | — | `npm run verify`（run-serial 越し） |

- D1-12 は Issue の表に無い。D1 が触る README の「設定の欄」を C1-7 が読むので、周の着手時に足した。
- 未証明（PR で人のレビューに回す）:
  - U1: Slack が 2 つの manifest を受け、書いたとおりのアプリ（Socket Mode／送信先の URL・`app_mention`・権限 4 つ）ができること。テストは manifest の値を Slack の資料（docs.slack.dev の app-manifest のページ。WebFetch で項目の場所を確かめた）の項目と比べるだけで、本物の Slack でアプリを作っていない（テストで本物に繋がない決まり）。
  - U2: 雛形が GitHub Actions と claude-code-action の本物で書いたとおりに動くこと（`acceptEdits` で設定に無い操作を拒む・`claude[bot]` が書く・`run-name` が `display_title` に入る）。値は claude-code-action の資料（anthropics/claude-code-action の docs/usage.md・security.md・examples/claude.yml。`gh api` で読んだ main 4aae700）に合わせた。
  - U3: README の Slack・GitHub・Cloudflare の画面の名前と手順が、今の画面と同じであること。
- BLOCKED（手段が無い——人が本物の Slack で試すこと。テストで代えられない。仕様 scope.md も人が試す確かめとしている）:
  - D1-5・D1-6 の「試した結果」。記録の欄と試す手順を置き、結果は「未実施」と書く。マージ前の判断（推奨で決めて起票）で推奨を PR コメントに書く。
- 生成物: なし（`dist/` は commit しない。manifest・雛形は手で書くもので生成しない）。
- 必須要件の掛け算: 受入基準 D1-1〜D1-12 を Verifier と /code-review の両方に、1 パス目・2 パス目（あれば）に渡す（4 つの受け渡し）。

## 未解決の判断・確認待ち

- 仕様の穴: なし（着手時）。次は仕様が決めていないが、利用者に見える結果を変えない実現の手段として決めた（記録だけ）:
  - 配るものの置き場所（`slack-manifest.yml`・`cloud/slack-manifest.yml`・`cloud/workflow/slackbot.yml`・`safety/`）。`.env.example`・`cloud/.env.example` の並びに合わせた。
  - 雛形の action の版は資料の例と同じ `anthropics/claude-code-action@v1`・`actions/checkout@v6`（SHA で固定しない——利用者のリポジトリで action の安全の直しを受けるため。資料の security.md は浮く版が新しい既定を受けると書く）。
  - 雛形の job の権限（`contents`・`pull-requests`・`issues` の write と `id-token: write`）は資料の例から `actions: read` を除いた形。

## 関門の進捗（再開点）

- 周の在り処: ブランチ `issue/109-d1-distribution`・worktree `/Users/hdknr/Projects/spin/slackbot/.claude/worktrees/issue-109`・起点 0083926・切った元の参照 `origin/main`（refs/remotes/origin/HEAD）・base `0083926e386bb02de493252b055d6ec0422d7c2d`
- 割り目（手順 4・手順 6）: 割らない（cruise の周）
- 交絡: 実験なし（テストはリポジトリのファイルを読むだけ）
- 関門の 1 パス目（起点 = 1 パス目の関門に渡した HEAD: 59b6287135754df0fec852deab58aeacb550f1f9）:
  - Verifier 1 パス目（dev-loop:dev-loop-verifier・sonnet。起動したのは指定どおりの dev-loop-verifier）: 反証 3 件。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-109-verifier-1-20261215T051225Z.md`
  - /code-review 1 パス目（high）: 指摘 8 件（important 4・nit 4）。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-109-code-review-1-20261215T051225Z.md`

## 既知の限界・決着済みの論点

| 論点 | 決着 | 理由 |
| --- | --- | --- |
| D1-5・D1-6 のテストが「欄がある」までしか見ない | 採った（BLOCKED として申告） | 試した結果は人が本物の Slack で試すもので、テストで代えられない（scope.md） |
| manifest のテストが Slack でアプリを作らない | 採った（U1） | テストで本物に繋がない（CLAUDE.md） |
| README のテストは手順・注意の言葉があるかを見るだけで、手順の中身の正しさ（逆の意味に書き換えても緑）は見ない | 採った（U3 に含め、人のレビューに回す） | 文をまるごと比べるテストは README を直すたびに落ちるだけで、画面と手順の正しさは本物の画面でしか確かめられない |

1 パス目の採否の表（直す線: 既定）:

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| V1・CR1: D1-3 のテストは `if` の `&&` を `||` にしても緑 | 示せる（pc109 の複製で、直す前のテスト 10/10 緑・直した後 9/1） | D1-3 | 直す（`if` を式まるごとで比べる） |
| CR2: `--permission-mode acceptEdits --permission-mode auto` でも緑 | 示せる（同上。直す前 緑・直した後 赤） | D1-3 | 直す（`claude_args` をまるごとで比べる） |
| V2・CR6: manifest に `user_events`・`interactivity`（`is_enabled: true`・`request_url`）を足しても緑 | 示せる（同上） | D1-2・D1-11（守り方の「app_mention だけ」「送信先の URL なし」） | 直す（`user_events` 無し・`interactivity` は `{is_enabled: false}`・`features` は `bot_user` だけ・URL の鍵の場所を全体で数える） |
| CR3: README・雛形の注釈・safety の S8 が acceptEdits を「ファイルの編集だけを許す」と書くが、claude-code-action は自分の仕組みで commit・push する（docs/security.md: "Claude can still read and edit files, commit and push"・"To stop Claude's pushes … add --disallowedTools"） | 示せる（一次ソースの行。`cca-docs/security.md` の 106・118 行） | D1-3・D1-4（文面が主張する事実の真偽） | 直す（README・雛形の注釈・safety/cloud.md S8 の文を事実に合わせる。雛形の値は変えない）。仕様の文（cli.md D1「ファイルの編集だけを許す指定」）の同じ言い回しは、利用者の判断として報告に回す |
| CR4: ハーネスの例の allow に Edit・commit・push・PR 作成が無く、`local` では CLAUDE.md の例の指示が実行できない | 示せない（`claude -p` をこの機械で本物の作業のリポジトリに当てていない） | 無し（例は受入基準の外） | 残課題 |
| CR5: README のテストは言葉があるかだけで、意味を逆にしても緑 | 示せる（変異で緑） | 無し（受入基準は手順・注意が「ある」こと。正しさは U3） | 残課題（既知の限界に足した） |
| CR7: 用語の 2 つの表を 1 つとして読み、同じ語は後の表が勝つ | 示せない（当てていない。今の README では起きない） | 無し | 残課題 |
| CR8: fine-grained PAT の手順に「Resource owner」（組織）を選ぶ手順が無い | 示せない（本物の GitHub の画面で確かめていない） | 無し | 残課題 |
| V3: `差分テスト: なし` と D1-12「既存の振る舞いを変えない」 | 示せない（差分に `src/`・`worker/src/`・`package.json` が無く、比べる旧い実装の振る舞いの変更が無い） | 無し | 捨てる（D1-12 は既存のテストと verify が緑であることを見る基準で、差分テストの対象の書き直し・移行ではない） |

## 関門の進捗（2 パス目）

- 1 パス目の指摘対応の差分: `git diff 59b6287135754df0fec852deab58aeacb550f1f9 5a6f0f0`（5 ファイル。0 行でない）
- 割り目（手順 6 の 2 パス目の前）: 割らない（cruise の周）
- 2 パス目（起点 = 2 パス目の関門に渡した HEAD: 5a6f0f0）:
  - Verifier 2 パス目（dev-loop:dev-loop-verifier・sonnet）: 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-109-verifier-2-20261215T052545Z.md`
  - /code-review 2 パス目（high）: 報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-109-code-review-2-20261215T052545Z.md`
  - Verifier 2 パス目: 受入基準を破る反証 0 件・弱点 3 件（W1 `redirect_urls` 素通り・W2「新しいブランチ」だけ・W3 job の permissions・run step・prompt を見ない）
  - /code-review 2 パス目（high）: 指摘 3 件（important 3）

2 パス目の採否の表（直す線: 既定。狭いパスの起点 = 5a6f0f0f523b7fc8c2f5de4fb00e1e00e9c450e6）:

| 指摘 | 実物で失敗を示せるか | 破る受入基準 | 採否 |
| --- | --- | --- | --- |
| CR2-1・W3: D1-3 のテストは step の追加（作業の前に `.claude/settings.local.json` に allow を書く run）・with の鍵（`plugins` など）・env を足しても緑 | 示せる（pc109b の複製で、直す前のテスト 緑・直した後 赤） | D1-3（許す道具を足す指定が無い） | 直す（job の鍵・step の並び・run と env が無いこと・with の鍵をまるごと比べる） |
| CR2-2・W1: manifest に `oauth_config.redirect_urls`・`outgoing_domains` を足しても緑 | 示せる（同上） | D1-2・D1-11（守り方の「送信先の URL なし」「app_mention だけ」） | 直す（URL の鍵を複数形も数える・manifest の上の鍵と settings・oauth_config の鍵をまるごと比べる） |
| CR2-3・W2: README・雛形の注釈・S8 が「新しいブランチへ」だけを書くが、PR の会話のコメントで起動すると PR のブランチへ push する。acceptEdits でもアクションが自分で許す操作がある | 示せる（一次ソース: cca-docs/security.md 176 行・configuration.md 227–231 行） | D1-3・D1-4（文面が主張する事実の真偽） | 直す（文を事実に合わせる。雛形の `if` に PR を除く条件は足さない——仕様に無い起動の条件なので、利用者の判断として報告に回す） |
- 狭いパス（起点 5a6f0f0f523b7fc8c2f5de4fb00e1e00e9c450e6 → 終点 68ebf83e3ef4e5d31de3225e4ac23a486e3a4ccf。dev-loop:dev-loop-verifier・sonnet）: 受入基準を破る反証 0 件・弱点 3 系統（素通りの変異と陽性対照つき）。報告 `/private/tmp/claude-503/s/700913095005/scratchpad/gate-109-narrow-1-20261215T053235Z.md`
  - 狭いパスの指摘は直さない（採否は人間が決める）。振り分け: N1 `event_subscriptions` の中の鍵（`unfurl_domains`・`metadata_subscriptions`）を全体で比べない／N2 workflow の最上位（env・permissions・defaults・concurrency）・checkout の with・claude の step の `working-directory` などを見ない／N3 CR2-3 の文面の正しさを見るテストが無い（既知の限界 CR5・U3）——どれも試料の穴で、記録だけ。後退を示すものは無い（どれも直す前から素通りの形で、この周の直しで壊れたものではない）

## 関門の記録

```dev-loop-gates
周の base: 0083926e386bb02de493252b055d6ec0422d7c2d
関門: Verifier 1 59b6287135754df0fec852deab58aeacb550f1f9 反証=3
関門: /code-review 1 59b6287135754df0fec852deab58aeacb550f1f9 指摘=8
関門: Verifier 2 5a6f0f0f523b7fc8c2f5de4fb00e1e00e9c450e6 反証=0
関門: /code-review 2 5a6f0f0f523b7fc8c2f5de4fb00e1e00e9c450e6 指摘=3
関門: 狭いパス 5a6f0f0f523b7fc8c2f5de4fb00e1e00e9c450e6 68ebf83e3ef4e5d31de3225e4ac23a486e3a4ccf 反証=0
受入基準: D1-1 満たす
受入基準: D1-2 未証明
受入基準: D1-11 未証明
受入基準: D1-3 満たす
受入基準: D1-4 満たす
受入基準: D1-5 BLOCKED 判断=マージ前の判断（後退・未達を含む）
受入基準: D1-6 BLOCKED 判断=マージ前の判断（後退・未達を含む）
受入基準: D1-7 満たす
受入基準: D1-8 満たす
受入基準: D1-9 満たす
受入基準: D1-12 満たす
マージの反映: なし
```

- D1-2・D1-11 を `未証明` にしたのは、manifest の中身はテストで確かめたが、Slack がそれを受けてアプリができることは本物の Slack でしか確かめられない（U1）ため。PR コメントで人のレビューに回す。

## 手順 8（経験の還元）

- 切り分けの層: 学びは「仕様の文（cli.md D1 の『ファイルの編集だけを許す』）が claude-code-action の実際と合っていない」で、切り方ではなく仕様の中身の話。戻し先は spec-loop の正本（利用者の判断。PR コメントと報告で渡す）。
- 焼き戻し: CLAUDE.md に「配るもの（D1）」の節を足した（この PR）。ほかに焼き戻す学びなし。
- 振り分け（found-lines）: 直す（起票の候補）: なし。記録だけ: CR4・CR5・CR7・CR8・N1・N2・N3（どれも示せないか試料の穴・文言）。捨てる: V3。
- この周の起票: 0 件（直すに振り分けた行が無い。確認の Issue は親が立てる）
- 効いた行: なし

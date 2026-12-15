# CLAUDE.md

Slack の依頼を、チャンネルごとの GitHub リポジトリの課題にして Claude Code に実行させる汎用の bot。

## 仕様の正本（spec-loop）

- このリポジトリが spec-loop の正本。要求・仕様は `docs/v<n>/` に置く。
- 講座（セミナー）に関する事情は、この案件の要求・仕様の判断材料にしない。汎用の bot として決める。
- このリポジトリは公開なので、正本に個人名を書かない（役割の名前で書く）。

TLC の呼び方: java -cp "$HOME/.local/share/formal-tools/tla2tools.jar" tlc2.TLC

## 連携の照合先

各サービスの公式の資料を `~/Projects/refs/` に置く。spec-review は取り直さないので、古ければ取り直す。

- リポジトリのあるものは浅く clone する（github/docs・cloudflare-docs・cli/cli は関係するフォルダだけの sparse checkout）。取り直しは `git -C <パス> pull`。
- リポジトリの無い資料（docs.slack.dev・code.claude.com/docs）は、サイトの markdown 版を `fetch.sh` で取って git commit する。取り直しは `<パス>/fetch.sh` の後に commit する。

連携の照合先: Slack ~/Projects/refs/slack-docs
連携の照合先: Slack ~/Projects/refs/bolt-js/docs
連携の照合先: GitHub ~/Projects/refs/github-docs
連携の照合先: GitHub ~/Projects/refs/gh-cli
連携の照合先: Claude Code ~/Projects/refs/claude-code-docs
連携の照合先: Claude Code ~/Projects/refs/claude-code-action
連携の照合先: Cloudflare ~/Projects/refs/cloudflare-docs/src/content/docs

## レビュー会のスライドの形式

req-loop の手順 4 で PPTX を作るときは、同梱の `qa-to-pptx.py` で作った後に、続けて見た目を整える:

```bash
python3 tools/style-review-pptx.py build/req-loop/qa-review.pptx
```

- `tools/style-review-pptx.py` は配色・見出しの帯・ページ番号・フォントだけを変え、質問・選択肢・推奨の文は変えない。
- 出力先は既定のまま `build/req-loop/qa-review.pptx`（commit しない）。

## 実装（TypeScript の npm パッケージ）

- ソースは `src/`、テストは `test/`。Node.js 22 以上（`package.json` の `engines`）。
- コマンド名は `spin-slackbot`（`package.json` の `bin` → `dist/bin.js`。#95 で `slackbot` から改名。パッケージ名・設定の置き場所 `~/.config/slackbot/` は `slackbot` のまま）。`prepare` が `tsconfig.build.json` で `src/` だけを `dist/` にビルドする。
- **`dist/` は main にコミットしない**（`.gitignore`）。ビルドした `dist/` を含むのは、リリースのタグを打つ commit だけ（下の「リリースの手順」。#40）。
- 入れ方は要求「入れ方とコマンド」のとおり `npm install -g github:spin-dd/slackbot#<タグ>` と `npx github:spin-dd/slackbot`。
  タグ無しの `npx github:spin-dd/slackbot` は main を取り、`prepare` でビルドする（global でないので devDependencies が入る）。
  **タグ無しで global に入れる `npm install -g github:spin-dd/slackbot` は落ちる**（`sh: tsc: command not found`。下の「リリースの手順」の理由と同じ）——案内しない。

### リリースの手順（タグを打つ commit に `dist/` を含める。#40）

今の npm（11.19.1 で確かめた）は、git から入れる物の `package.json` の `scripts` に `prepare`・`build` など（`scripts/git-prepare-scripts.mjs` の一覧）が 1 つでもあると、
包む前に clone の中で `npm install` を走らせる（git の依存の下ごしらえ）。`npm install -g github:…` ではその `npm install` が global の形で走り、
devDependencies（typescript）が入らずに `prepare` のビルドが落ちる。`prepare` がビルドを飛ばしても、その `npm install` が clone を global の置き場所に繋ぎ、入れた先が消えた clone を指して壊れる。
だから、タグを打つ commit は main の commit を親にして、**ビルドした `dist/` を含め、`package.json` の `scripts` から一覧の項目を外す**。この commit は main に入れない（タグだけが指す）。

```bash
git switch --detach <main のタグにしたい commit>   # タグにしたい main の commit に移る
npm ci --ignore-scripts
npm run release:commit                # HEAD をビルドし、dist/ を含めた commit を作って SHA を出す（ブランチ・index は動かさない。commit していない変更か src/ の追跡していないファイル（無視している物も）があると止まる）
git tag -a <タグ> <出た SHA> -m "spin-slackbot <タグ>"
npm run smoke:git -- <タグ>            # そのタグを git+file から -g --prefix で入れて spin-slackbot --help を見る・dist/ が src/ のビルドと同じかを見る
git push origin <タグ>                 # smoke:git が緑のときだけ。赤なら git tag -d <タグ>
```

- `npm run smoke:git -- <タグ>` はタグ（参照）が要る——npm は git の依存を clone して取るので、どの参照からも辿れない commit は取れない。
- `package.json` の `version` は上げない（版はタグで固定する）。

### verify の手順（歯止めを全部回す 1 本のコマンド）

```bash
npm ci --ignore-scripts   # 初回だけ。依存を lockfile のとおり入れる
npm run verify
```

`npm run verify` は次を順に全部回し、どれかが落ちれば 0 以外で終わる:

1. `npm run typecheck` — 型の検査（`tsc --noEmit`。`src/` と `test/`）
2. `npm test` — テストを全部回す（`.build/` にビルドしてから `node --test`。`scripts/run-tests.mjs` が `test/` の `*.test.ts` を 1 つも落とさずに渡す。`*.test.ts` が無い・`*.test.ts` でないのに `*.spec.ts`・`*.test.mts` のような名前か `node:test` を読み込むファイルがある・ビルド漏れ・通ったテストが 0 件のどれでも落ちる）
3. `npm run build` — 配る物のビルド（`dist/`）
4. `npm run smoke:pack` — `npm pack` した物を一時のフォルダに `-g --prefix` で入れ、`spin-slackbot --help` が 0 で終わるかと、入れ直しを挟んだ `spin-slackbot init`（一時の HOME）が設定をホームに残し、入れた先のフォルダと cwd に何も置かないかを見る
5. `npm run smoke:git` — 作業ツリーの中身を一時のリポジトリに写し、`scripts/release-commit.mjs` でリリースの commit を作り、それを `git+file://…#<SHA>` から一時のフォルダに `-g --prefix` で入れて `spin-slackbot --help` が 0 で終わるかを見る（`dist/` を含むか・`scripts` に一覧の項目が無いか・`dist/` が `src/` のビルドと同じかも見る。上の「リリースの手順」）

CI（`.github/workflows/ci.yml`）も同じ形で回す: PR と main への push で、Node.js 22（`engines` の下限）と今の LTS の上で `npm ci --ignore-scripts` → `npm run verify`。Actions は SHA で固定する。

### テストの決まり

- **外の世界（Slack・GitHub の `gh`・Claude Code の `claude -p`・時計・プロセス）は、`src/deps.ts` の口（`Deps`）を通して呼ぶ。** 機能のコードは `child_process`・`Date`・`setTimeout`・`fetch` を直に呼ばない。
  本物は `src/real.ts` の `createRealDeps` が作り、CLI の入口だけが呼ぶ。テストは `test/fakes.ts` の偽物を渡す。
- **テストのファイルは `test/` の下に `*.test.ts` の名前で置く**（ほかの名前は `npm test` が拾わない。`*.test.ts` でないのに `*.spec.ts` のような名前か `node:test` を読み込むファイルがあると落ちる）。偽物などの助けは `*.test.ts` でない名前（`test/fakes.ts`）にし、`node:test` を読み込まない。
- **テストは本物に繋がない。** `npm test` は `SLACKBOT_NO_REAL=1` で走り、そのとき本物の口を作ると投げる。
- **設定と秘密は `~/.config/slackbot/` に置き、入れた先のフォルダ（`dist/` の隣）と cwd には置かない。** 読む口は `src/config.ts`。
- **機能の Issue のテストの名前は、仕様のテストケースの番号で始める**——`test("F1-3: …")`・`test("C1-4: …")`。番号は `docs/v<n>/spec/` のテストケースの表の第 1 列のまま書き、1 つのテストに 1 つの番号を置く（2 つのケースを確かめるなら、テストを分ける）。

### マージの扱い

- デプロイは無い。GitHub Actions は verify を回す CI（`.github/workflows/ci.yml`）だけで、デプロイ・公開・外への送信はしない。
- **main へのマージは配布にあたる**——タグ無しの `npx github:spin-dd/slackbot` は既定ブランチ（main）を取るので、マージした中身がそのまま届く。
  タグで入れる `npm install -g github:spin-dd/slackbot#<タグ>` には、タグを打つまで届かない。
- 版はタグで固定する（要求「入れ方とコマンド」）。`package.json` の `version` は PR ごとには上げない。

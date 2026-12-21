# dev-loop の周の決まり（このリポジトリ）

- verify: `npm run verify`（型の検査・テスト・ビルド・`npm pack` した物で `slackbot --help`）。手順は `CLAUDE.md` の「verify の手順」を正とする。これが歯止めを全部回す 1 本のコマンドである。
- deploy: 無い（デプロイの経路は無い。GitHub Actions は PR と main への push で `npm run verify` を回す CI（`.github/workflows/ci.yml`）だけ）。
- マージの扱い: main へのマージは、タグ無しの `npx github:spin-dd/slackbot` が取る中身を変える（npm は commit-ish の無い git の依存に既定ブランチを使う）。タグで入れた利用者には、タグを打つまで届かない。
  マージするかは cruise の設定（台帳の線の `マージ` と `user_ops`）に従う（`AGENTS.md` の「マージの扱い」）。
  マージの反映は「ドキュメントのみ」でも「ドキュメントとプラグインの配布」でもないので、その宣言は置かない。
  git から global で入れる形（`npm install -g github:…#<タグ>`）は、タグの commit が `dist/` を含むときだけ動く（#40。`CLAUDE.md` の「リリースの手順」）。
- 版: PR ごとに上げない（タグで固定する）。
- テストの名前: 機能の Issue のテストは仕様のテストケースの番号で始める（`test("F1-3: …")`）。`CLAUDE.md` の「テストの決まり」を正とする。
- 仕様の穴: 実装で決めず、`docs/v1/shared/qa.csv` に起票元 `開発`（`Q-D-…`）で起票する。

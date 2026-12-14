// npm（pacote）が git から入れる物を包む前に、clone の中で npm install を走らせる（git の依存の下ごしらえ）かを決める
// package.json の scripts の項目。1 つでもあると下ごしらえが走る。npm 11 の pacote/lib/git.js の #prepareDir と同じ並び（#40）。
// リリースの commit（scripts/release-commit.mjs）はこれらを外し、scripts/git-install-smoke.mjs は外れていることを確かめる。
export const GIT_PREPARE_SCRIPTS = ["postinstall", "build", "preinstall", "install", "prepack", "prepare"];

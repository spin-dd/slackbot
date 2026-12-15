// リリースのタグを打つ commit を作る（#40。手順は CLAUDE.md の「リリースの手順」）。
//
//   node scripts/release-commit.mjs
//
// HEAD の中身をビルドし、HEAD を親にして、次の 2 つだけを変えた commit を 1 つ作り、その SHA を出す:
// - ビルドした dist/ を含める（main には dist/ をコミットしない。.gitignore のまま）
// - package.json の scripts から、npm に git の依存の下ごしらえをさせる項目（GIT_PREPARE_SCRIPTS）を外す
//
// なぜ外すか: npm（pacote）は git から入れる物の package.json にこれらの項目が 1 つでもあると、clone の中で
// npm install を走らせてから包む。`npm install -g github:…` ではその npm install が global の形で走り、
// devDependencies（typescript）が入らずに prepare のビルドが落ちる（#40 の症状）。prepare がビルドを飛ばしても、
// その npm install が clone を global の置き場所に繋いでしまい、入れた先が消えた clone を指して壊れる（#40 の周の実機確認）。
// dist/ を含め、これらの項目を外した commit なら、npm は下ごしらえをせずに dist/ を包んで入れる。
//
// ブランチも、作業ツリーも、git の index も動かさない（一時の index で木を作り、commit-tree で commit を作る）。
// タグは打たない——打つのは人（CLAUDE.md の「リリースの手順」）。
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GIT_PREPARE_SCRIPTS } from "./git-prepare-scripts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", ...options });
  if (result.error) throw result.error;
  return result;
}

function git(args, options = {}) {
  const result = run("git", args, options);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} が ${result.status} で終わった: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function fail(message) {
  console.error(`release-commit: 失敗: ${message}`);
  process.exit(1);
}

const head = git(["rev-parse", "--verify", "HEAD^{commit}"]).trim();

// ビルドは作業ツリーの src/ から作るので、HEAD と作業ツリーが違えば、HEAD と違う中身の dist/ を含めてしまう。
const dirty = git(["status", "--porcelain", "--untracked-files=no"]).trim();
// src/ の追跡していないファイルは、無視している物（.gitignore の build/ など）も tsc が拾って dist/ に入れるので、--ignored でも見る。
const untrackedSrc = git(["status", "--porcelain", "--untracked-files=all", "--ignored", "--", "src"]).trim();
if (dirty !== "" || untrackedSrc !== "") {
  fail(`commit していない変更がある（HEAD の中身でビルドするため、作業ツリーを HEAD と同じにしてから走らせる）:\n${dirty}\n${untrackedSrc}`.trim());
}
if (git(["ls-tree", "--name-only", "HEAD", "--", "dist"]).trim() !== "") {
  fail("HEAD が既に dist/ を含む（リリースの commit の上で走らせている）。main の commit で走らせる");
}

const pkg = JSON.parse(git(["show", "HEAD:package.json"]));

// 配る物をビルドする（package.json の build。dist/ を消してから tsc で作る）。
const npmCli = process.env.npm_execpath;
const build = npmCli
  ? run(process.execPath, [npmCli, "run", "build"], { stdio: "inherit" })
  : run("npm", ["run", "build"], { stdio: "inherit", shell: process.platform === "win32" });
if (build.status !== 0) fail("npm run build");
const binPath = pkg.bin?.["spin-slackbot"];
if (typeof binPath !== "string" || !existsSync(join(root, binPath))) fail(`ビルドの後に bin（${binPath}）が無い`);

const released = { ...pkg, scripts: { ...pkg.scripts } };
const removed = GIT_PREPARE_SCRIPTS.filter((name) => name in released.scripts);
for (const name of removed) delete released.scripts[name];

const work = mkdtempSync(join(tmpdir(), "slackbot-release-"));
try {
  const env = { ...process.env, GIT_INDEX_FILE: join(work, "index") };
  git(["read-tree", "HEAD"], { env });
  git(["add", "--force", "--", "dist"], { env });
  const blob = git(["hash-object", "-w", "--stdin"], { input: `${JSON.stringify(released, null, 2)}\n` }).trim();
  git(["update-index", "--cacheinfo", `100644,${blob},package.json`], { env });
  const tree = git(["write-tree"], { env }).trim();
  const message = [
    `リリース: ${head.slice(0, 7)} にビルドした dist/ を含める`,
    "",
    "scripts/release-commit.mjs が作った commit（CLAUDE.md の「リリースの手順」）。",
    `package.json の scripts から外した項目: ${removed.length > 0 ? removed.join("・") : "なし"}`,
  ].join("\n");
  const commit = git(["commit-tree", tree, "-p", head], { input: `${message}\n` }).trim();
  console.log(`release-commit: ${commit}`);
  console.log(`（${head.slice(0, 7)} を親にして dist/ を含めた。外した scripts: ${removed.join("・") || "なし"}。ブランチは動かしていない）`);
  console.log(`次に: git tag -a <タグ> ${commit.slice(0, 12)} -m "spin-slackbot <タグ>" を打ち、npm run smoke:git -- <タグ> で確かめる（赤なら git tag -d <タグ>。push は緑のときだけ）`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

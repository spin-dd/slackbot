// リリースの commit を git から global の形で入れて、slackbot --help が動くかを確かめる（#40）。
//
//   node scripts/git-install-smoke.mjs              # verify の形: 作業ツリーの中身でリリースの commit を作って確かめる
//   node scripts/git-install-smoke.mjs <commit-ish> # リリースの手順の形: このリポジトリのその commit（タグを打つ commit）を確かめる
//
// 確かめること（どれかが違えば 0 以外で終わる）:
// 1. その commit が dist/bin.js を含む
// 2. その commit の package.json の scripts に、npm に git の依存の下ごしらえをさせる項目（GIT_PREPARE_SCRIPTS）が無い
// 3. その commit の dist/ が、同じ commit の src/ を今の node_modules の tsc でビルドした物と同じ（古い dist/ を配らない）
// 4. `npm install -g --prefix <一時のフォルダ> git+file://<リポジトリ>#<SHA>` が 0 で終わり、入れた先が実体のフォルダで
//    （消える clone への繋ぎでなく）、`slackbot --help` が 0・知らない指定が 0 以外で終わる
//
// 4 は利用者の `npm install -g github:spin-dd/slackbot#<タグ>` の手元の代わり（GitHub から取らない。既定の prefix にも入れない）。
// 入れる物は依存を持たず、下ごしらえも走らないので、レジストリに繋がない。
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { GIT_PREPARE_SCRIPTS } from "./git-prepare-scripts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "slackbot-git-smoke-"));
// 一時のリポジトリで commit するときの名前（CI には git の名前の設定が無い）。
const gitIdentity = {
  GIT_AUTHOR_NAME: "slackbot smoke",
  GIT_AUTHOR_EMAIL: "smoke@example.invalid",
  GIT_COMMITTER_NAME: "slackbot smoke",
  GIT_COMMITTER_EMAIL: "smoke@example.invalid",
};

class SmokeError extends Error {}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
}

function must(what, result) {
  if (result.status !== 0) {
    throw new SmokeError(`${what} が ${result.status ?? result.signal} で終わった\n--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}`);
  }
  return result.stdout;
}

function git(repo, args, options = {}) {
  return must(`git ${args.join(" ")}`, run("git", ["-C", repo, ...args], options));
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

// 作業ツリーの中身（追跡している物と、無視していない新しい物。消した物は除く）で一時のリポジトリを作り、
// その中の scripts/release-commit.mjs でリリースの commit を作る。
function releaseFromWorkingTree() {
  const repo = join(work, "repo");
  mkdirSync(repo);
  const listed = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter(Boolean);
  const files = [...new Set(listed)].filter((f) => existsSync(join(root, f)) && !lstatSync(join(root, f)).isDirectory());
  for (const f of files) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    cpSync(join(root, f), join(repo, f));
  }
  const env = { ...process.env, ...gitIdentity };
  git(repo, ["init", "-q"], { env });
  writeFileSync(join(repo, ".git", "info", "exclude"), "/node_modules\n");
  symlinkSync(join(root, "node_modules"), join(repo, "node_modules"), "dir");
  git(repo, ["add", "-A"], { env });
  git(repo, ["commit", "-q", "-m", "作業ツリーの写し"], { env });
  const out = must(
    "node scripts/release-commit.mjs",
    run(process.execPath, [join(repo, "scripts", "release-commit.mjs")], { cwd: repo, env }),
  );
  const sha = out.match(/^release-commit: ([0-9a-f]{40})$/m)?.[1];
  if (!sha) throw new SmokeError(`release-commit の出力に SHA が無い:\n${out}`);
  // npm は git の依存を clone して取るので、どの参照からも辿れない commit は取れない。リリースの手順と同じくタグを打つ。
  git(repo, ["tag", "smoke-release", sha], { env });
  return { repo, sha };
}

function check(repo, sha) {
  // npm は git の依存を clone して取るので、どの参照（タグ・ブランチ）からも辿れない commit は取れない。
  if (git(repo, ["for-each-ref", "--contains", sha, "--format=%(refname)"]).trim() === "") {
    throw new SmokeError(`${sha} はどの参照からも辿れない（npm が clone で取れない）。先にタグを打ってから、そのタグで確かめる`);
  }
  // 1・2: commit の中身
  const tracked = git(repo, ["ls-tree", "-r", "--name-only", sha]).split("\n").filter(Boolean);
  if (!tracked.includes("dist/bin.js")) throw new SmokeError(`${sha} が dist/bin.js を含まない（リリースの commit でない）`);
  const pkg = JSON.parse(git(repo, ["show", `${sha}:package.json`]));
  const left = GIT_PREPARE_SCRIPTS.filter((name) => pkg.scripts && name in pkg.scripts);
  if (left.length > 0) {
    throw new SmokeError(`${sha} の package.json の scripts に ${left.join("・")} が残っている（npm が下ごしらえを走らせ、global の形で壊れる）`);
  }

  // 3: dist/ が同じ commit の src/ から作った物と同じか
  const exp = join(work, "export");
  mkdirSync(exp);
  must("git archive | tar -x", run("sh", ["-c", 'git -C "$1" archive "$2" | tar -x -C "$3"', "sh", repo, sha, exp]));
  renameSync(join(exp, "dist"), join(exp, "dist.committed"));
  symlinkSync(join(root, "node_modules"), join(exp, "node_modules"), "dir");
  must("tsc -p tsconfig.build.json", run(process.execPath, [join(root, "node_modules", "typescript", "bin", "tsc"), "-p", join(exp, "tsconfig.build.json")], { cwd: exp }));
  const rel = (dir) => walk(dir).map((f) => relative(dir, f)).sort();
  const built = rel(join(exp, "dist"));
  const committed = rel(join(exp, "dist.committed"));
  const differ = [...new Set([...built, ...committed])].filter(
    (f) => !built.includes(f) || !committed.includes(f) || !readFileSync(join(exp, "dist", f)).equals(readFileSync(join(exp, "dist.committed", f))),
  );
  if (differ.length > 0) throw new SmokeError(`${sha} の dist/ が src/ のビルドと違う: ${differ.join(", ")}`);

  // 4: git から global の形で入れる
  const prefix = join(work, "prefix");
  const spec = `git+file://${repo}#${sha}`;
  must(
    `npm install -g --prefix <一時のフォルダ> ${spec}`,
    run("npm", ["install", "-g", "--prefix", prefix, "--no-audit", "--no-fund", spec], { cwd: work }),
  );
  const placed = join(prefix, "lib", "node_modules", "slackbot");
  if (!existsSync(placed) || lstatSync(placed).isSymbolicLink() || !existsSync(join(placed, "dist", "bin.js"))) {
    throw new SmokeError(`入れた先 ${placed} が実体のフォルダでないか、dist/bin.js が無い（npm の下ごしらえが走って壊れた形）`);
  }
  const bin = join(prefix, "bin", "spin-slackbot");
  const help = run(bin, ["--help"], { cwd: work });
  if (help.status !== 0 || !help.stdout.includes("使い方: spin-slackbot")) {
    throw new SmokeError(`spin-slackbot --help が ${help.status ?? help.signal} で終わった\n--- stdout\n${help.stdout}\n--- stderr\n${help.stderr}`);
  }
  const bad = run(bin, ["--no-such-option"], { cwd: work });
  if (bad.status === 0) throw new SmokeError("spin-slackbot --no-such-option が 0 で終わった");
  return { files: committed.length };
}

try {
  const arg = process.argv[2];
  const { repo, sha } = arg
    ? { repo: root, sha: git(root, ["rev-parse", "--verify", `${arg}^{commit}`]).trim() }
    : releaseFromWorkingTree();
  const { files } = check(repo, sha);
  console.log(
    `git-install-smoke: 緑（${arg ? `${arg}（${sha.slice(0, 12)}）` : "作業ツリーから作ったリリースの commit"} を git+file から -g --prefix で入れて spin-slackbot --help が 0 で終わった。dist ${files} 件が src のビルドと同じ）`,
  );
} catch (error) {
  if (!(error instanceof SmokeError)) throw error;
  console.error(`git-install-smoke: 失敗: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}

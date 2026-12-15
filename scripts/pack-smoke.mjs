// npm pack した物を、一時のフォルダに global の形（-g --prefix）で入れて、slackbot --help が動くかと、
// 入れ直しを挟んだ slackbot init（一時の HOME）が設定をホームに残し、入れた先のフォルダと cwd に何も置かないか（C1-4）を確かめる。
// npm pack は prepare（TypeScript のビルド）を走らせる。入れた物は依存を持たないので、レジストリに繋がない。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "slackbot-pack-"));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw result.error;
  return result;
}

function fail(message, result) {
  console.error(`pack-smoke: 失敗: ${message}`);
  if (result) console.error(`--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}`);
  process.exitCode = 1;
}

function listTree(dir) {
  return existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).sort() : [];
}

function initAcrossReinstall({ prefix, bin, tarball }) {
  const home = join(work, "home");
  const cwd = join(work, "cwd");
  mkdirSync(home);
  mkdirSync(cwd);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const config = join(home, ".config", "slackbot");
  const first = run(bin, ["init"], { cwd, env });
  if (first.status !== 0) return { message: "spin-slackbot init", result: first };
  if (!existsSync(join(config, ".env")) || !existsSync(join(config, "channels.yml"))) {
    return { message: `spin-slackbot init が ${config} に雛形を作らなかった`, result: first };
  }
  const secret = "SLACK_BOT_TOKEN=xoxb-pack-smoke\n";
  writeFileSync(join(config, ".env"), secret);
  const reinstall = run(
    "npm",
    ["install", "-g", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", tarball],
    { cwd: work },
  );
  if (reinstall.status !== 0) return { message: "入れ直し（npm install -g --prefix）", result: reinstall };
  const again = run(bin, ["init"], { cwd, env });
  if (again.status !== 0) return { message: "入れ直した後の spin-slackbot init", result: again };
  if (readFileSync(join(config, ".env"), "utf8") !== secret) return { message: "入れ直した後の init が .env を書き換えた", result: again };
  if (!again.stdout.includes("残した")) return { message: "入れ直した後の init が、残したことを表示しない", result: again };
  const placed = listTree(prefix).filter((p) => /(^|[\\/])(\.env|channels\.yml)$/.test(p));
  if (placed.length > 0) return { message: `入れた先のフォルダに設定がある: ${placed.join(", ")}` };
  if (listTree(cwd).length > 0) return { message: `cwd に何かが置かれた: ${listTree(cwd).join(", ")}` };
  return undefined;
}

try {
  const pack = run("npm", ["pack", "--json", "--pack-destination", work], { cwd: root });
  if (pack.status !== 0) {
    fail("npm pack", pack);
  } else {
    const [info] = JSON.parse(pack.stdout.slice(pack.stdout.indexOf("[")));
    const files = info.files.map((f) => f.path).sort();
    // 受付（Worker）のソースと wrangler の設定の元も配る（spin-slackbot cloud deploy が利用者の wrangler で bundle して載せる。C5）。
    const isWorker = (f) => (f.startsWith("worker/src/") && f.endsWith(".ts")) || f === "worker/wrangler.json";
    const outside = files.filter((f) => !f.startsWith("dist/") && !isWorker(f) && !["package.json", "README.md", "LICENSE"].includes(f));
    if (!files.includes("dist/bin.js")) fail(`tarball に dist/bin.js が無い: ${files.join(", ")}`);
    else if (!files.includes("worker/wrangler.json") || !files.some((f) => f.startsWith("worker/src/"))) fail(`tarball に受付のソース（worker/src・worker/wrangler.json）が無い: ${files.join(", ")}`);
    else if (outside.length > 0) fail(`tarball に配らない物が入っている: ${outside.join(", ")}`);
    else {
      const prefix = join(work, "prefix");
      const install = run(
        "npm",
        ["install", "-g", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", join(work, info.filename)],
        { cwd: work },
      );
      if (install.status !== 0) {
        fail("npm install -g --prefix", install);
      } else {
        const bin = join(prefix, "bin", "spin-slackbot");
        const help = run(bin, ["--help"], { cwd: work });
        const bad = run(bin, ["--no-such-option"], { cwd: work });
        if (help.status !== 0 || !help.stdout.includes("使い方: spin-slackbot")) fail("spin-slackbot --help", help);
        else if (bad.status === 0) fail("知らない指定で 0 で終わった", bad);
        // C5: spin-slackbot cloud deploy は、入れた先の dist/ の隣の worker/ から受付のソースを読む。
        else if (!existsSync(join(prefix, "lib", "node_modules", "slackbot", "worker", "wrangler.json"))) fail("入れた先の dist/ の隣に worker/wrangler.json が無い");
        else {
          // C1-4: 入れた物で slackbot init を走らせ、入れ直した後も設定がホームに残り、入れた先のフォルダに何も置かれないかを見る。
          const problem = initAcrossReinstall({ prefix, bin, tarball: join(work, info.filename) });
          if (problem) fail(problem.message, problem.result);
          else console.log(`pack-smoke: 緑（${info.filename} を入れて spin-slackbot --help と、入れ直しを挟んだ spin-slackbot init が動いた。files ${files.length} 件）`);
        }
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

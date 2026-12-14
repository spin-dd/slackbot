// npm pack した物を、一時のフォルダに global の形（-g --prefix）で入れて、slackbot --help が動くかを確かめる。
// npm pack は prepare（TypeScript のビルド）を走らせる。入れた物は依存を持たないので、レジストリに繋がない。
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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

try {
  const pack = run("npm", ["pack", "--json", "--pack-destination", work], { cwd: root });
  if (pack.status !== 0) {
    fail("npm pack", pack);
  } else {
    const [info] = JSON.parse(pack.stdout.slice(pack.stdout.indexOf("[")));
    const files = info.files.map((f) => f.path).sort();
    const outside = files.filter((f) => !f.startsWith("dist/") && !["package.json", "README.md", "LICENSE"].includes(f));
    if (!files.includes("dist/bin.js")) fail(`tarball に dist/bin.js が無い: ${files.join(", ")}`);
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
        const bin = join(prefix, "bin", "slackbot");
        const help = run(bin, ["--help"], { cwd: work });
        const bad = run(bin, ["--no-such-option"], { cwd: work });
        if (help.status !== 0 || !help.stdout.includes("使い方: slackbot")) fail("slackbot --help", help);
        else if (bad.status === 0) fail("知らない指定で 0 で終わった", bad);
        else console.log(`pack-smoke: 緑（${info.filename} を入れて slackbot --help が 0 で終わった。files ${files.length} 件）`);
      }
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

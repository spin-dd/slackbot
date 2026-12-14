// npm test の本体: test/ の *.test.ts を 1 つも落とさずに、ビルドした .build/test/ の .js で node --test に渡す。
// 次のどれでも 0 以外で終わる（node --test はどれも緑で終わるので、ここで見る）:
// - test/ に *.test.ts が 1 つも無い
// - test/ に *.test.ts でないのに、テストらしい名前（*.spec.ts・*.test.mts など）か node:test を読み込むファイルがある（拾われずに黙って走らない）
// - ビルドされていない *.test.ts がある（tsconfig.json の include から test が外れた、など）
// - 走って通ったテストが 0 件（テストが全部消えた・全部 skip・todo）
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

function fail(message) {
  console.error(`run-tests: ${message}`);
  process.exit(1);
}

const files = walk(join(root, "test"));
const sources = files.filter((f) => f.endsWith(".test.ts")).sort();
// *.test.ts でないのに、テストらしい名前か node:test を読み込むファイルは、拾われずに黙って走らないテストである。
const misnamed = files.filter(
  (f) =>
    !f.endsWith(".test.ts") &&
    (/\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || (/\.[cm]?[jt]sx?$/.test(f) && /["']node:test["']/.test(readFileSync(f, "utf8")))),
);
if (misnamed.length > 0) {
  fail(`テストのファイルは *.test.ts で置く（この名前は拾わない）:\n${misnamed.map((f) => `  ${relative(root, f)}`).join("\n")}`);
}
if (sources.length === 0) fail("test/ に *.test.ts が 1 つも無い");
const built = sources.map((f) => join(root, ".build", relative(root, f).replace(/\.ts$/, ".js")));
const missing = built.filter((f) => !existsSync(f));
if (missing.length > 0) {
  fail(`ビルドされていないテストがある（tsconfig.json の include を見る）:\n${missing.map((f) => `  ${relative(root, f)}`).join("\n")}`);
}

const work = mkdtempSync(join(tmpdir(), "slackbot-test-"));
const tap = join(work, "result.tap");
let problem;
let status = 0;
try {
  const result = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=tap", `--test-reporter-destination=${tap}`, ...built],
    { cwd: root, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  status = result.status ?? 1;
  if (status === 0) {
    const pass = /^# pass (\d+)$/m.exec(readFileSync(tap, "utf8"));
    if (!pass) problem = "node --test の集計（# pass）を読めない";
    else if (Number(pass[1]) === 0) problem = "通ったテストが 0 件（テストが無いか、全部 skip・todo）";
  }
} finally {
  // process.exit は finally を飛ばすので、片付けてから終える。
  rmSync(work, { recursive: true, force: true });
}
if (problem) fail(problem);
process.exit(status);

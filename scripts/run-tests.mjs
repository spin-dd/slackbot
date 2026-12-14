// npm test の本体: test/ の *.test.ts を 1 つも落とさずに、ビルドした .build/test/ の .js で node --test に渡す。
// tsconfig.json の include から test が外れる・ビルドされないテストがある・テストが 0 件、のどれでも 0 以外で終わる
// （node --test は渡したファイルが 0 件でも緑で終わるので、数をここで見る）。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

const sources = walk(join(root, "test")).filter((f) => f.endsWith(".test.ts")).sort();
if (sources.length === 0) {
  console.error("run-tests: test/ に *.test.ts が 1 つも無い");
  process.exit(1);
}
const built = sources.map((f) => join(root, ".build", relative(root, f).replace(/\.ts$/, ".js")));
const missing = built.filter((f) => !existsSync(f));
if (missing.length > 0) {
  console.error(`run-tests: ビルドされていないテストがある（tsconfig.json の include を見る）:\n${missing.map((f) => `  ${relative(root, f)}`).join("\n")}`);
  process.exit(1);
}
const result = spawnSync(process.execPath, ["--test", ...built], { cwd: root, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);

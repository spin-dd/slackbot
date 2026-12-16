// 手で走らせる e2e のスクリプト（scripts/slack-e2e.mjs。#199）が、npm test・npm run verify・CI から走らないことと、
// 本物の Slack に繋ぐ前に止まる経路の歯止め。スクリプトそのものの確かめ（本物の Slack）は手で走らせる。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join("scripts", "slack-e2e.mjs");
const FAKE_TOKEN = "xoxb-000000000000-fake-token-for-test";

/** スクリプトを一時の HOME（設定の無い置き場所）で走らせる。SLACKBOT_NO_REAL は渡した値だけにする。 */
function run(script: string, args: string[], env: Record<string, string>) {
  const home = mkdtempSync(join(tmpdir(), "slack-e2e-home-"));
  try {
    const base: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: home };
    return spawnSync(process.execPath, [script, ...args], { env: { ...base, ...env }, encoding: "utf8", timeout: 30_000 });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("#199: e2e のスクリプトは test/ の外の .mjs で、node:test を読み込まず、package.json の scripts と CI から呼ばれない", () => {
  const source = readFileSync(join(root, SCRIPT), "utf8");
  assert.doesNotMatch(source, /["']node:test["']/);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string>; files: string[] };
  for (const [name, cmd] of Object.entries(pkg.scripts)) assert.ok(!cmd.includes("slack-e2e"), `package.json の scripts.${name} が e2e を呼んでいる`);
  assert.ok(!pkg.files.some((f) => f.startsWith("scripts")), "scripts/ を配る物に入れない");
  assert.ok(!readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8").includes("slack-e2e"));
});

test("#199: SLACKBOT_NO_REAL=1 の下では、トークンとチャンネルがあっても Slack に繋がずに 2 で止まる", () => {
  const r = run(join(root, SCRIPT), ["C0000000000"], { SLACKBOT_NO_REAL: "1", SLACK_BOT_TOKEN: FAKE_TOKEN });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /SLACKBOT_NO_REAL=1/);
  assert.ok(!(r.stdout + r.stderr).includes(FAKE_TOKEN));
});

test("#199: トークンが無ければ 2 で止まり、--help は 0 で使い方（ビルド・権限・テスト用のチャンネル）を出す", () => {
  const none = run(join(root, SCRIPT), ["C0000000000"], {});
  assert.equal(none.status, 2);
  assert.match(none.stderr, /SLACK_BOT_TOKEN/);
  const help = run(join(root, SCRIPT), ["--help"], {});
  assert.equal(help.status, 0);
  for (const s of ["npm run build", "chat:write", "channels:history", "groups:history", "テスト用のチャンネル"]) assert.ok(help.stdout.includes(s), s);
});

test("#199: dist/result.js が無ければ、Slack に繋ぐ前に npm run build を案内して 2 で止まり、トークンを出さない", () => {
  // スクリプトだけを dist/ の無い一時のフォルダに写して走らせる（ネットに繋ぐ前の最後の止まり所）。
  const work = mkdtempSync(join(tmpdir(), "slack-e2e-work-"));
  try {
    mkdirSync(join(work, "scripts"));
    copyFileSync(join(root, SCRIPT), join(work, SCRIPT));
    const r = run(join(work, SCRIPT), ["C0000000000"], { SLACK_BOT_TOKEN: FAKE_TOKEN });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /npm run build/);
    assert.ok(!(r.stdout + r.stderr).includes(FAKE_TOKEN));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

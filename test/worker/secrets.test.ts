import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MissingSecretsError, readSecrets, SECRET_NAMES } from "../../worker/src/env.js";

// .build/test/worker/ から見たリポジトリの根。
const root = fileURLToPath(new URL("../../../", import.meta.url));

const FULL = {
  SLACK_BOT_TOKEN: "xoxb-value-1",
  SLACK_SIGNING_SECRET: "signing-value-2",
  GITHUB_TOKEN: "github_pat_value-3",
  GITHUB_WEBHOOK_SECRET: "webhook-value-4",
};

test("秘密: 受付は Worker の env から 4 つの秘密を読む（名前はクラウドの形の .env の欄と同じ）", () => {
  assert.deepEqual([...SECRET_NAMES], ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET"]);
  assert.deepEqual(readSecrets({ ...FULL, OTHER: "x" }), FULL);
});

test("秘密: 欠けた・空の・文字列でない秘密は、名前を全部並べて知らせ、ほかの秘密の値を知らせに出さない", () => {
  const error = (() => {
    try {
      readSecrets({ ...FULL, SLACK_SIGNING_SECRET: "", GITHUB_TOKEN: undefined, GITHUB_WEBHOOK_SECRET: 42 });
    } catch (e) {
      return e;
    }
    return undefined;
  })();
  assert.ok(error instanceof MissingSecretsError);
  assert.deepEqual(error.missing, ["SLACK_SIGNING_SECRET", "GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET"]);
  assert.match(error.message, /SLACK_SIGNING_SECRET、GITHUB_TOKEN、GITHUB_WEBHOOK_SECRET/);
  assert.doesNotMatch(error.message, /xoxb-value-1/);
});

const WRANGLER_CONFIG = /^wrangler\.(toml|json|jsonc)$/;
const SKIP_DIRS = new Set(["node_modules", ".git", ".build", "dist", ".claude", "build", "site", ".venv"]);

function findWranglerConfigs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : findWranglerConfigs(join(dir, e.name));
    return WRANGLER_CONFIG.test(e.name) ? [join(dir, e.name)] : [];
  });
}

/** wrangler の設定に書かれた秘密の跡（秘密の名前に値を入れた行・トークンの形の値）。 */
function secretProblems(text: string): string[] {
  const problems: string[] = [];
  for (const name of SECRET_NAMES) {
    // TOML の NAME = "v"・JSON の "NAME": "v"（空でない値）。
    if (new RegExp(`["']?\\b${name}\\b["']?\\s*[:=]\\s*["'][^"']+["']`).test(text)) problems.push(`${name} に値がある`);
  }
  for (const shape of [/xox[abprs]-[A-Za-z0-9-]+/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/]) {
    if (shape.test(text)) problems.push(`トークンの形の値がある（${shape.source}）`);
  }
  return problems;
}

test("秘密: 陽性対照——wrangler の設定の vars に秘密の名前の値・トークンの形の値を書くと見つける", () => {
  assert.deepEqual(secretProblems('[vars]\nSLACK_SIGNING_SECRET = "abc"\n'), ["SLACK_SIGNING_SECRET に値がある"]);
  assert.deepEqual(secretProblems('{ "vars": { "GITHUB_WEBHOOK_SECRET": "w" } }'), ["GITHUB_WEBHOOK_SECRET に値がある"]);
  assert.equal(secretProblems('{ "vars": { "TOKEN": "xoxb-123-456" } }').length, 1);
  assert.equal(secretProblems(`{ "vars": { "PAT": "github_pat_${"a".repeat(30)}" } }`).length, 1);
  assert.equal(secretProblems(`# ${"ghp_" + "b".repeat(36)}`).length, 1);
  // 秘密を載せずに名前だけ挙げる・コメントで触れるのは秘密を書いたことにならない。
  assert.deepEqual(secretProblems('// SLACK_BOT_TOKEN は wrangler secret で載せる\n{ "name": "spin-slackbot" }'), []);
});

test("秘密: リポジトリの wrangler の設定ファイルに秘密を書かない（設定ファイルは C5 が作る。できたらこのテストが見る）", () => {
  const configs = findWranglerConfigs(root);
  for (const file of configs) {
    assert.deepEqual(secretProblems(readFileSync(file, "utf8")), [], relative(root, file));
  }
});

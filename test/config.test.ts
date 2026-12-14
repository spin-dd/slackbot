import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, isAbsolute } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { configDir, createConfigStore } from "../src/config.js";

test("設定のフォルダは ~/.config/slackbot である", () => {
  assert.equal(configDir("/Users/someone"), join("/Users/someone", ".config", "slackbot"));
});

test("既定の設定のフォルダは HOME の下で、入れた先のフォルダと cwd の下にならない", () => {
  const before = process.env.HOME;
  const home = mkdtempSync(join(tmpdir(), "slackbot-home-"));
  process.env.HOME = home;
  try {
    const dir = createConfigStore().dir;
    assert.equal(dir, join(home, ".config", "slackbot"));
    const packageRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
    for (const base of [packageRoot, process.cwd()]) {
      const rel = relative(base, dir);
      assert.ok(rel.startsWith("..") || isAbsolute(rel), `${dir} が ${base} の下にある`);
    }
  } finally {
    if (before === undefined) delete process.env.HOME;
    else process.env.HOME = before;
    rmSync(home, { recursive: true, force: true });
  }
});

test("ホームが分からないか相対パスなら、設定のフォルダを決めずに止まる（cwd からの相対にしない）", () => {
  for (const home of ["", ".", "tmp", "./u"]) {
    assert.throws(() => configDir(home), Error, home);
  }
});

test("設定のフォルダの中のフォルダ（cloud/）のファイルも読む", async () => {
  const read: string[] = [];
  const store = createConfigStore({ home: "/home/u", readText: async (path) => (read.push(path), "x") });
  assert.equal(await store.read("cloud/.env"), "x");
  assert.deepEqual(read, [join("/home/u", ".config", "slackbot", "cloud", ".env")]);
});

test("設定のフォルダの中のファイルを読み、無ければ undefined を返す", async () => {
  const files = new Map([[join("/home/u", ".config", "slackbot", ".env"), "SLACK_BOT_TOKEN=x\n"]]);
  const store = createConfigStore({
    home: "/home/u",
    readText: async (path) => {
      const text = files.get(path);
      if (text === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return text;
    },
  });
  assert.equal(await store.read(".env"), "SLACK_BOT_TOKEN=x\n");
  assert.equal(await store.read("channels.yml"), undefined);
});

test("設定のフォルダの外を指す名前は読まない", async () => {
  const store = createConfigStore({ home: "/home/u", readText: async () => "x" });
  for (const name of ["../x", "a/../../x", "/etc/passwd", "..", ".", ""]) {
    await assert.rejects(store.read(name));
  }
});

test("読めない理由が「無い」でなければ、そのまま投げる", async () => {
  const store = createConfigStore({
    home: "/home/u",
    readText: async () => {
      throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    },
  });
  await assert.rejects(store.read(".env"), /EACCES/);
});

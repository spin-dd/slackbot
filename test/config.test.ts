import assert from "node:assert/strict";
import { dirname, join, relative, isAbsolute } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { configDir, createConfigStore } from "../src/config.js";

test("設定のフォルダは ~/.config/slackbot である", () => {
  assert.equal(configDir("/Users/someone"), join("/Users/someone", ".config", "slackbot"));
});

test("設定のフォルダは、入れた先のフォルダの下にならない", () => {
  const installed = dirname(dirname(fileURLToPath(import.meta.url)));
  const dir = createConfigStore().dir;
  const rel = relative(installed, dir);
  assert.ok(rel.startsWith("..") || isAbsolute(rel), `${dir} が ${installed} の下にある`);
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

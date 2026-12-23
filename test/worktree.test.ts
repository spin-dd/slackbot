// F9 の課題ごとの worktree（docs/v1/spec/request.md の「F9 同時の依頼」）を、一時のフォルダの本物の git で確かめる。外には繋がない。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ChannelSetting } from "../src/accept.js";
import { createRealProcessRunner } from "../src/real.js";
import { Worktrees } from "../src/worktree.js";

for (const name of Object.keys(process.env).filter((n) => n.startsWith("GIT_"))) delete process.env[name];
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
});

const git = (dir: string, ...args: string[]): string => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function commit(dir: string, file: string, text: string): void {
  writeFileSync(join(dir, file), text);
  git(dir, "add", file);
  git(dir, "commit", "-qm", file);
}

/** origin（bare）・別の人の clone・bot の作業フォルダを作る。 */
function setup(t: { after(fn: () => void): void }) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slackbot-worktree-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, "origin.git");
  const other = join(base, "other");
  const workdir = join(base, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", "trunk", origin]);
  execFileSync("git", ["init", "-q", "-b", "trunk", other]);
  git(other, "remote", "add", "origin", origin);
  commit(other, "a.txt", "1\n");
  git(other, "push", "-q", "origin", "trunk");
  execFileSync("git", ["clone", "-q", origin, workdir]);
  const logs: string[] = [];
  const channel: ChannelSetting = { id: "C1", repo: "octo/one", mode: "local", workdir };
  const worktrees = new Worktrees(createRealProcessRunner({}), join(base, "worktrees"), { log: (l) => logs.push(l) });
  return { other, workdir, channel, worktrees, logs };
}

test("F9-12: 2 件の課題の worktree を同時に作ると、既定のブランチの最新から始まり、変更は互いにも作業フォルダにも混ざらない", async (t) => {
  const { other, workdir, channel, worktrees } = setup(t);
  commit(other, "b.txt", "latest\n");
  git(other, "push", "-q", "origin", "trunk");
  writeFileSync(join(workdir, "a.txt"), "作業フォルダの変更\n");
  const [one, two] = await Promise.all([worktrees.prepare(channel, 1), worktrees.prepare(channel, 2)]);
  assert.equal(readFileSync(join(one, "b.txt"), "utf8"), "latest\n");
  writeFileSync(join(one, "a.txt"), "one\n");
  writeFileSync(join(two, "a.txt"), "two\n");
  assert.equal(readFileSync(join(one, "a.txt"), "utf8"), "one\n");
  assert.equal(readFileSync(join(two, "a.txt"), "utf8"), "two\n");
  assert.equal(readFileSync(join(workdir, "a.txt"), "utf8"), "作業フォルダの変更\n");
  assert.notEqual(git(one, "branch", "--show-current"), git(two, "branch", "--show-current"));
});

test("F9-13: 後始末は、変更の無い worktree だけを削除し、未コミットの変更か push していないコミットがあれば残してログに書く", async (t) => {
  const { channel, worktrees, logs } = setup(t);
  const [clean, dirty, ahead] = [await worktrees.prepare(channel, 1), await worktrees.prepare(channel, 2), await worktrees.prepare(channel, 3)];
  writeFileSync(join(dirty, "new.txt"), "x");
  commit(ahead, "c.txt", "x");
  for (const issue of [1, 2, 3]) await worktrees.cleanup(channel, issue);
  assert.deepEqual([clean, dirty, ahead].map((p) => existsSync(p)), [false, true, true]);
  assert.ok(logs.some((l) => l.includes("未コミットの変更") && l.includes(dirty)));
  assert.ok(logs.some((l) => l.includes("push していないコミット") && l.includes(ahead)));
});

test("F9-14: 削除した課題の worktree を作り直すと、push したブランチの続きから始まる", async (t) => {
  const { channel, worktrees } = setup(t);
  const path = await worktrees.prepare(channel, 1);
  git(path, "switch", "-qc", "fix/readme");
  commit(path, "c.txt", "続き\n");
  git(path, "push", "-q", "origin", "fix/readme");
  await worktrees.cleanup(channel, 1);
  assert.ok(!existsSync(path));
  assert.equal(await worktrees.prepare(channel, 1), path);
  assert.equal(git(path, "branch", "--show-current"), "fix/readme");
  assert.equal(readFileSync(join(path, "c.txt"), "utf8"), "続き\n");
});

test("F9-15: コミットの無いまま削除した課題の worktree を作り直すと、その時の既定のブランチの最新から始まる", async (t) => {
  const { other, channel, worktrees } = setup(t);
  const path = await worktrees.prepare(channel, 1);
  await worktrees.cleanup(channel, 1);
  commit(other, "b.txt", "latest\n");
  git(other, "push", "-q", "origin", "trunk");
  await worktrees.prepare(channel, 1);
  assert.equal(readFileSync(join(path, "b.txt"), "utf8"), "latest\n");
});

test("F9-16: 作業が clone に置いた hook を、bot の git は動かさない", async (t) => {
  const { workdir, channel, worktrees } = setup(t);
  const hooks = join(workdir, ".git", "hooks");
  const ran = join(workdir, "..", "ran");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "post-checkout"), `#!/bin/sh\ntouch "${ran}"\n`);
  chmodSync(join(hooks, "post-checkout"), 0o755);
  await worktrees.prepare(channel, 1);
  assert.ok(!existsSync(ran));
});

test("F9-23: 残った worktree の片付けは、このチャンネルの変更の無いものだけを削除し、使っている課題には触れない", async (t) => {
  const { channel, worktrees } = setup(t);
  const elsewhere: ChannelSetting = { ...channel, id: "C2" };
  const [clean, dirty, inUse, another] = [await worktrees.prepare(channel, 1), await worktrees.prepare(channel, 2), await worktrees.prepare(channel, 3), await worktrees.prepare(elsewhere, 4)];
  writeFileSync(join(dirty, "new.txt"), "x");
  await worktrees.sweep(channel, (issue) => issue === 3);
  assert.deepEqual([clean, dirty, inUse, another].map((p) => existsSync(p)), [false, true, true, true]);
});

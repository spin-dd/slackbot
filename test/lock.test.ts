// 同じ設定の slackbot start を 1 つにする錠（src/lock.ts）の、壊す側の錠の取り合い（#79・CR2-2）。
// 設定のフォルダは一時のフォルダに作り、プロセス表は偽物にする。偽物の始まった時刻の問い合わせを 1 回ずつ止めて、
// 2 つの起動の段の順を決めて再現する（本物の同時の起動では、この順は狙って起こせない）。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acquireLock, type LockResult, type ProcessTable } from "../src/lock.js";

const T0 = new Date("2026-01-01T00:00:00Z");
const DEAD = 41_001; // 残った錠の持ち主（死んでいる）
const REUSED = 41_002; // 残った壊す側の錠の持ち主（pid が別のプロセスに使い回された）
const A = 42_001;
const B = 42_002;

/** 始まった時刻の問い合わせを、止める pid のぶんだけ 1 回ずつ止める偽のプロセス表。 */
class GatedTable implements ProcessTable {
  readonly pending: { pid: number; release: () => void }[] = [];
  constructor(
    private readonly started: Map<number, Date>,
    private readonly gated: ReadonlySet<number>,
  ) {}
  alive(pid: number): boolean {
    return this.started.has(pid);
  }
  groupAlive(pgid: number): boolean {
    return this.alive(pgid);
  }
  startedAt(pid: number): Promise<Date | undefined> {
    const value = this.started.get(pid);
    if (!this.gated.has(pid)) return Promise.resolve(value);
    return new Promise((resolve) => this.pending.push({ pid, release: () => resolve(value) }));
  }
  kill(): void {}
  /** 止めた問い合わせが n 件以上になるまで待つ。 */
  async waitPending(n: number, what: string): Promise<void> {
    for (let i = 0; i < 2_000; i += 1) {
      if (this.pending.length >= n) return;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new Error(`待っても ${what} にならない（止めた問い合わせ ${this.pending.length} 件）`);
  }
  /** いちばん古い止めた問い合わせを通す。 */
  releaseOldest(): void {
    this.pending.shift()!.release();
  }
  /** いちばん新しい止めた問い合わせを通す。 */
  releaseNewest(): void {
    this.pending.pop()!.release();
  }
}

const owner = (pid: number, at: Date) => `${JSON.stringify({ pid, startedAt: at.toISOString() })}\n`;

test("I4: 残った壊す側の錠を 2 つの起動が同時に壊しに来ても（片方が見た後でもう片方が取り直した）、錠を取るのは 1 つだけ（CR2-2）", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "slackbot-lock-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "slackbot");
  mkdirSync(dir);
  // 残った錠（持ち主は pid が使い回されている）と、残った壊す側の錠（持ち主は pid が使い回されている）。
  writeFileSync(join(dir, "start.lock"), owner(DEAD, T0));
  mkdirSync(join(dir, "start.lock.break"));
  writeFileSync(join(dir, "start.lock.break", "owner"), owner(REUSED, T0));
  const later = new Date(T0.getTime() + 3_600_000);
  const table = new GatedTable(
    new Map([
      [DEAD, later], // 生きているが始まった時刻が合わない（使い回し）
      [REUSED, later],
      [A, T0],
      [B, T0],
    ]),
    new Set([DEAD, REUSED]),
  );
  const results: LockResult[] = [];
  const run = (pid: number) => acquireLock(dir, { pid, startedAt: T0.toISOString() }, table).then((r) => results.push(r));
  const both = Promise.all([run(A), run(B)]);

  // 1. どちらも残った錠の持ち主を確かめる。
  await table.waitPending(2, "2 つが残った錠を確かめる");
  table.releaseOldest();
  table.releaseOldest();
  // 2. どちらも壊す側の錠の持ち主（使い回し）を確かめる。先に通したほう（F）は残った壊す側の錠を消し、残った錠を確かめ、
  //    自分の壊す側の錠を取って、残った錠をもう一度確かめるところで止まる。
  await table.waitPending(2, "2 つが壊す側の錠を確かめる");
  table.releaseOldest(); // F
  await table.waitPending(2, "F が残った錠を確かめる");
  table.releaseNewest(); // F の確かめ
  await table.waitPending(2, "F が壊す側の錠を持って残った錠を確かめ直す");
  // 3. もう片方（S）を通す: S は、さっき見た残った壊す側の錠のつもりで、F が取り直した壊す側の錠を壊しに来る。
  table.releaseOldest(); // S の壊す側の錠の確かめ
  await table.waitPending(2, "S が残った錠を確かめる");
  table.releaseNewest(); // S の確かめ（直す前は、S もここで壊す側の錠を取って残った錠を確かめ直すところへ進む）
  await table.waitPending(2, "S が次の確かめで止まる");
  // 4. ここから先は、止めた問い合わせをいちばん古いものから 1 件ずつ通す（F の確かめ直しが S より先に済む）。
  for (let i = 0; i < 400 && results.length < 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (table.pending.length > 0) table.releaseOldest();
  }
  await both;

  const took = results.filter((r) => r.kind === "取った");
  assert.equal(took.length, 1, `錠を取るのは 1 つだけ: ${JSON.stringify(results.map((r) => r.kind))}`);
  assert.equal(results.filter((r) => r.kind === "既に動いている").length, 1);
  const holder = JSON.parse(readFileSync(join(dir, "start.lock"), "utf8")) as { pid: number };
  assert.ok(holder.pid === A || holder.pid === B);
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.startsWith("start.lock") && name !== "start.lock"),
    [],
    "壊す側の錠・奪った名前・一時のファイルを残さない",
  );
});

test("I4: 残った壊す側の錠（持ち主が死んでいる）があれば、奪って消してから錠を取る", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "slackbot-lock-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "slackbot");
  mkdirSync(dir);
  writeFileSync(join(dir, "start.lock"), owner(DEAD, T0));
  mkdirSync(join(dir, "start.lock.break"));
  writeFileSync(join(dir, "start.lock.break", "owner"), owner(REUSED, T0));
  const table = new GatedTable(new Map([[A, T0]]), new Set());
  const result = await acquireLock(dir, { pid: A, startedAt: T0.toISOString() }, table);
  assert.equal(result.kind, "取った");
  assert.equal((JSON.parse(readFileSync(join(dir, "start.lock"), "utf8")) as { pid: number }).pid, A);
  assert.deepEqual(readdirSync(dir).filter((name) => name !== "start.lock"), []);
  if (result.kind === "取った") await result.release();
  assert.deepEqual(readdirSync(dir), [], "外したら錠を消す");
});

test("I4: 自分の壊す側の錠が持ち主の居ないまま戻されていても（奪われて戻された）、2 つの起動のどちらかが錠を取り、もう片方は「既に動いている」（CR1-1）", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "slackbot-lock-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "slackbot");
  mkdirSync(dir);
  // 残った錠と、生きている起動 A 自身の壊す側の錠（A が壊している間に B に奪われ、A が外した後で B が戻した跡）。
  writeFileSync(join(dir, "start.lock"), owner(DEAD, T0));
  mkdirSync(join(dir, "start.lock.break"));
  writeFileSync(join(dir, "start.lock.break", "owner"), owner(A, T0));
  const table = new GatedTable(new Map([[A, T0], [B, T0]]), new Set());
  const results = await Promise.all([A, B].map((pid) => acquireLock(dir, { pid, startedAt: T0.toISOString() }, table)));
  assert.deepEqual(results.map((r) => r.kind).sort(), ["取った", "既に動いている"]);
  assert.deepEqual(readdirSync(dir).filter((name) => name !== "start.lock"), [], "壊す側の錠を残さない");
});

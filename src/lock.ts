// 同じ設定の slackbot start を 1 つにする錠（docs/v1/spec/cli.md の C2「呼ぶ側の分岐」の「量が重なる」）。
// 錠は設定のフォルダの start.lock（持ち主の pid と始まった時刻）。作るのは link（あれば失敗する）なので、同時に 2 つ起こしても 1 つだけが取る。
// 残った錠（持ち主が生きていない・pid が別のプロセスに使い回された）は、壊す側の錠 start.lock.break（mkdir）を持ってから読み直して消す。
// 生きているかは、pid のプロセスがあり、その始まった時刻が錠の時刻と合う（ずれが START_TIME_SLACK_MS 以下）ことで見る。
// 別の PC で動いているかは確かめない（範囲の文書）。
import { link, mkdir, readFile, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** プロセス表の口（生きているか・止める・始まった時刻）。本物は real.ts の createRealProcessTable、テストは偽物。 */
export interface ProcessTable {
  /** pid のプロセスが生きているか。 */
  alive(pid: number): boolean;
  /** pid を番号とするプロセスグループに、生きているプロセスがあるか。 */
  groupAlive(pgid: number): boolean;
  /** pid のプロセスの始まった時刻。プロセスが無い・分からなければ undefined。 */
  startedAt(pid: number): Promise<Date | undefined>;
  /** シグナルを送る。group なら pid を番号とするプロセスグループの全部に送る。プロセスが無ければ何もしない。 */
  kill(pid: number, signal: "SIGTERM" | "SIGKILL", group: boolean): void;
}

/** 始まった時刻が「合う」とみなすずれの上限（ミリ秒）。内部の値。 */
export const START_TIME_SLACK_MS = 10_000;

/** 錠を取り直す回数の上限（壊す側の錠を別の起動が持っている間に読み直す）。 */
const ATTEMPTS = 200;

export function lockPath(configDir: string): string {
  return join(configDir, "start.lock");
}

/** 錠の中身。 */
export interface LockOwner {
  pid: number;
  /** 持ち主のプロセスの始まった時刻（ISO 8601）。 */
  startedAt: string;
}

export type LockResult =
  | { kind: "取った"; release(): Promise<void> }
  | { kind: "既に動いている"; owner: LockOwner }
  | { kind: "取れない"; reason: string };

function parseOwner(text: string | undefined): LockOwner | undefined {
  if (text === undefined) return undefined;
  try {
    const v = JSON.parse(text) as Partial<LockOwner>;
    if (typeof v.pid === "number" && Number.isInteger(v.pid) && typeof v.startedAt === "string" && !Number.isNaN(new Date(v.startedAt).getTime())) {
      return { pid: v.pid, startedAt: v.startedAt };
    }
  } catch {
    // 形が違う錠は持ち主がいないものとする
  }
  return undefined;
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** 錠の持ち主が生きているか（pid のプロセスがあり、始まった時刻が合う）。 */
export async function ownerAlive(owner: LockOwner, table: ProcessTable): Promise<boolean> {
  if (!table.alive(owner.pid)) return false;
  const started = await table.startedAt(owner.pid);
  // 始まった時刻が分からない（ps が失敗した・応えない）: 生きている側に倒す（動いている bot の錠を壊して 2 つが依頼を待つより、起動を断るほうがよい）。
  if (started === undefined) return true;
  return Math.abs(started.getTime() - new Date(owner.startedAt).getTime()) <= START_TIME_SLACK_MS;
}

/** 中身を一時のファイルに書いてから link で置く。既にあれば false。 */
async function linkNew(path: string, text: string, tag: string): Promise<boolean> {
  const tmp = `${path}.${tag}.tmp`;
  await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
  try {
    await link(tmp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

/**
 * 錠を取る。既に生きている持ち主がいれば「既に動いている」を返し、何も書き換えない。
 * self は自分の pid と始まった時刻（プロセス表で見た時刻。持ち主が生きているかを同じ物差しで比べる）。
 */
export async function acquireLock(configDir: string, self: LockOwner, table: ProcessTable): Promise<LockResult> {
  const path = lockPath(configDir);
  const breakDir = `${path}.break`;
  const text = `${JSON.stringify(self)}\n`;
  const tag = `${self.pid}.${Date.parse(self.startedAt)}`;
  try {
    await mkdir(configDir, { recursive: true });
    for (let i = 0; i < ATTEMPTS; i += 1) {
      if (await linkNew(path, text, tag)) return { kind: "取った", release: () => releaseLock(path, self) };
      const owner = parseOwner(await readText(path));
      if (owner !== undefined && (await ownerAlive(owner, table))) return { kind: "既に動いている", owner };
      // 残った錠: 壊す側の錠を持ってから読み直して消す（同時に壊しに来た起動が、取り直した錠を消さないように）。
      try {
        await mkdir(breakDir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const breaker = parseOwner(await readText(join(breakDir, "owner")));
        // 持ち主の書かれていない壊す側の錠（mkdir と書き込みの間で止まった起動が残した）は、作られてから BREAK_STALE_MS たてば消す。
        const ownerless = breaker === undefined && (await breakDirAge(breakDir, self)) > BREAK_STALE_MS;
        if (ownerless || (breaker !== undefined && !(await ownerAlive(breaker, table)))) {
          // 壊す途中で止まった起動の残した壊す側の錠は消す。
          await rm(breakDir, { recursive: true, force: true });
        }
        continue; // ほかの起動が壊している: 読み直す
      }
      try {
        await writeFile(join(breakDir, "owner"), text, { encoding: "utf8", mode: 0o600 });
        const raw = await readText(path);
        const again = parseOwner(raw);
        const stale = raw !== undefined && (again === undefined || !(await ownerAlive(again, table)));
        if (stale) await unlink(path).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? undefined : Promise.reject(error)));
      } finally {
        await rm(join(breakDir, "owner"), { force: true });
        await rmdir(breakDir).catch(() => undefined);
      }
    }
    return { kind: "取れない", reason: `錠 ${path} を取れない（壊す側の錠 ${breakDir} が残っている。動いている bot が無ければ消す）` };
  } catch (error) {
    return { kind: "取れない", reason: `錠 ${path} を作れない（${(error as NodeJS.ErrnoException).code ?? String(error)}）` };
  }
}

/** 持ち主の書かれていない壊す側の錠を、残ったものとみなすまでの長さ（ミリ秒）。壊す側は mkdir の直後に持ち主を書くので、ふつうは数ミリ秒で書かれる。 */
export const BREAK_STALE_MS = 30_000;

/** 壊す側の錠が作られてからの長さ（自分の始まった時刻から数える）。読めなければ 0（残ったとみなさない）。 */
async function breakDirAge(breakDir: string, self: LockOwner): Promise<number> {
  try {
    const { mtimeMs } = await stat(breakDir);
    return Date.parse(self.startedAt) - mtimeMs;
  } catch {
    return 0;
  }
}

/** 錠を外す。中身が自分のものでなければ（壊されて別の起動が取った）消さない。 */
async function releaseLock(path: string, self: LockOwner): Promise<void> {
  const owner = parseOwner(await readText(path).catch(() => undefined));
  if (owner === undefined || owner.pid !== self.pid || owner.startedAt !== self.startedAt) return;
  await unlink(path).catch(() => undefined);
}

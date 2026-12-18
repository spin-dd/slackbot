// 同じ設定の slackbot start を 1 つにする錠（docs/v1/spec/cli.md の C2「呼ぶ側の分岐」の「量が重なる」）。
// 錠は設定のフォルダの start.lock（持ち主の pid と始まった時刻）。作るのは link（あれば失敗する）なので、同時に 2 つ起こしても 1 つだけが取る。
// 残った錠（持ち主が生きていない・pid が別のプロセスに使い回された）は、壊す側の錠 start.lock.break を持ってから読み直して消す。
// 壊す側の錠は、持ち主を書いたフォルダを rename で置く（置いた時から持ち主が読める）。残った壊す側の錠・残った錠を消すときは、
// 一意な名前へ rename で奪い、奪ったものが死んでいると見たものと同じときだけ消す——見た後で別の起動が取り直したものなら戻す（#79・CR2-2）。
// 生きているかは、pid のプロセスがあり、その始まった時刻が錠の時刻と合う（ずれが START_TIME_SLACK_MS 以下）ことで見る。
// 別の PC で動いているかは確かめない（範囲の文書）。
import { link, mkdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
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
  kill(pid: number, signal: "SIGTERM" | "SIGKILL", group: boolean): void | Promise<void>;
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

/** 一意な名前（同じプロセスの中でも重ならない）。 */
let sequence = 0;
function uniquePath(base: string, tag: string, kind: string): string {
  sequence += 1;
  return `${base}.${tag}.${sequence}.${kind}`;
}

const isCode = (error: unknown, ...codes: string[]): boolean => codes.includes((error as NodeJS.ErrnoException).code ?? "");

/** 壊す側の錠の持ち主の中身（読めなければ undefined）。 */
async function breakOwnerText(breakDir: string): Promise<string | undefined> {
  return readText(join(breakDir, "owner")).catch(() => undefined);
}

/** 壊す側の錠を取る: 持ち主を書いた一時のフォルダを rename で置く。既に（中身のある）壊す側の錠があれば false。 */
async function takeBreak(breakDir: string, text: string, tag: string): Promise<boolean> {
  const tmp = uniquePath(breakDir, tag, "new");
  try {
    await mkdir(tmp);
    await writeFile(join(tmp, "owner"), text, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, breakDir);
    return true;
  } catch (error) {
    if (isCode(error, "EEXIST", "ENOTEMPTY")) return false;
    throw error;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/**
 * 壊す側の錠を、中身が expected のときだけ外す: 一意な名前へ rename で奪い、奪ったものの持ち主が expected なら消す。
 * 違えば（見た後で別の起動が取り直した）元の名前へ戻す——戻せなければ（その間に別の起動が置いた）奪ったものを消す
 * （奪われた起動は、錠を消す前に壊す側の錠を確かめ直すので、錠に触れずにやり直す）。
 */
async function dropBreakIf(breakDir: string, expected: string | undefined, tag: string): Promise<void> {
  const taken = uniquePath(breakDir, tag, "old");
  try {
    await rename(breakDir, taken);
  } catch (error) {
    if (isCode(error, "ENOENT")) return;
    throw error;
  }
  if ((await breakOwnerText(taken)) === expected) {
    await rm(taken, { recursive: true, force: true });
    return;
  }
  try {
    await rename(taken, breakDir);
  } catch {
    await rm(taken, { recursive: true, force: true });
  }
}

/**
 * 残った錠を、中身が expected のときだけ消す: 一意な名前へ rename で奪い、中身が expected なら消す。
 * 違えば（見た後で取り直された）link で戻す（その間に別の錠が置かれていれば戻さない）。
 */
async function dropLockIf(path: string, expected: string, tag: string): Promise<void> {
  const taken = uniquePath(path, tag, "old");
  try {
    await rename(path, taken);
  } catch (error) {
    if (isCode(error, "ENOENT")) return;
    throw error;
  }
  try {
    if ((await readText(taken)) === expected) return;
    await link(taken, path).catch(() => undefined);
  } finally {
    await unlink(taken).catch(() => undefined);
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
      if (!(await takeBreak(breakDir, text, tag))) {
        const seen = await breakOwnerText(breakDir);
        if (seen === text) {
          // 自分の壊す側の錠が残っている（壊している間に別の起動に奪われ、自分が外した後で戻された）: 外してやり直す。
          await dropBreakIf(breakDir, text, tag);
          continue;
        }
        const breaker = parseOwner(seen);
        // 持ち主の読めない壊す側の錠（前の版の起動が mkdir と書き込みの間で止まった）は、作られてから BREAK_STALE_MS たてば残ったものとする。
        const ownerless = breaker === undefined && (await breakDirAge(breakDir, self)) > BREAK_STALE_MS;
        if (ownerless || (breaker !== undefined && !(await ownerAlive(breaker, table)))) {
          // 壊す途中で止まった起動の残した壊す側の錠: 見たものと同じときだけ奪って消す。
          await dropBreakIf(breakDir, seen, tag);
        }
        continue; // ほかの起動が壊している: 読み直す
      }
      try {
        const raw = await readText(path);
        const again = parseOwner(raw);
        const stale = raw !== undefined && (again === undefined || !(await ownerAlive(again, table)));
        // 消す直前に、壊す側の錠がまだ自分のものかを確かめる（奪われていれば、錠に触れずに読み直す）。
        if (stale && raw !== undefined && (await breakOwnerText(breakDir)) === text) await dropLockIf(path, raw, tag);
      } finally {
        await dropBreakIf(breakDir, text, tag);
      }
    }
    return { kind: "取れない", reason: `錠 ${path} を取れない（壊す側の錠 ${breakDir} が残っている。動いている bot が無ければ消す）` };
  } catch (error) {
    return { kind: "取れない", reason: `錠 ${path} を作れない（${(error as NodeJS.ErrnoException).code ?? String(error)}）` };
  }
}

/** 持ち主の読めない壊す側の錠を、残ったものとみなすまでの長さ（ミリ秒）。今の版は持ち主を書いてから置くので、読めないのは前の版の残りか壊れたものだけ。 */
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

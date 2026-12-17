// 課題を立てたスレッドの記録（docs/v1/spec/request.md の「F4 続きの依頼を受け付ける」の「呼ぶ側の分岐」の「再起動」・F4-4）。
// bot が再起動した後も、依頼のスレッドから同じ課題を引けるよう、PC の形の bot が課題を立てたスレッドを設定のフォルダに残す。
// 記録にあるのはこの bot が立てた課題だけなので、クラウドの形が立てた課題のスレッドは引けない（Q-S-041・F4-14）。
// 書き方は依頼の記録（src/journal.ts）と同じファイルの口を使う。
import { join } from "node:path";
import type { Logger } from "./accept.js";
import type { JournalFile } from "./journal.js";

/** 課題を立てたスレッド 1 件。 */
export interface ThreadIssue {
  /** チャンネルの ID。 */
  channel: string;
  /** 依頼の発言の時刻（スレッドの親）。 */
  ts: string;
  /** 課題を立てた作業のリポジトリ（owner/name）。 */
  repo: string;
  issue: { number: number; url: string };
}

/** 記録のファイルの置き場所: 設定のフォルダ（~/.config/slackbot/）の中。 */
export function threadsPath(configDir: string): string {
  return join(configDir, "threads.json");
}

function keyOf(channel: string, ts: string): string {
  return `${channel.toLowerCase()}:${ts}`;
}

function oneLine(s: string): string {
  return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}

function errorText(error: unknown): string {
  return oneLine(error instanceof Error ? error.message : String(error));
}

function isThreadIssue(x: unknown): x is ThreadIssue {
  if (typeof x !== "object" || x === null) return false;
  const e = x as Record<string, unknown>;
  const issue = e["issue"] as Record<string, unknown> | undefined;
  return (
    typeof e["channel"] === "string" &&
    typeof e["ts"] === "string" &&
    typeof e["repo"] === "string" &&
    typeof issue === "object" &&
    issue !== null &&
    typeof issue["number"] === "number" &&
    typeof issue["url"] === "string"
  );
}

/**
 * 課題を立てたスレッドの記録。1 つの bot（PC の形）に 1 つ作り、受付（src/accept.ts の Receiver）に渡す。
 * 引くのは await を挟まずに済ませる（受付の判定を同時に届いた発言の順で決めるため）。
 */
export class ThreadIndex {
  /** 保存の列（保存を 1 本ずつ順に書く）。 */
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: JournalFile,
    private readonly logger: Logger,
    private readonly list: ThreadIssue[],
    /** ファイルに書くか（読めなかった記録を上書きしないため、読めなかった起動では書かない）。 */
    private readonly writable: boolean,
  ) {}

  /**
   * 記録のファイルを読んで開く。
   * - 中身が JSON の配列でなければ（途中で切れた・長さ 0・手で直し損ねた）、理由をログに残して空の記録で始め、この起動のあいだはファイルに書かない
   *   （直せば読める記録を、新しい 1 件だけの記録で上書きして消さない。直すか消すまで、再起動の後の続きの依頼は引けない——ログで知らせる）。
   * - 配列の中に形の違うものがあれば、それだけを外して残りで始め、外した数をログに残す（書くときに正しいものを消さない）。
   * - ファイルを読めなければ（権限・開けるファイルの数など）、空の記録で始め、この起動のあいだはファイルに書かない
   *   （読めなかった記録を、新しい 1 件だけの記録で上書きして消さない）。
   */
  static async open(file: JournalFile, logger: Logger): Promise<ThreadIndex> {
    let text: string | undefined;
    try {
      text = await file.read();
    } catch (error) {
      logger.log(`スレッドの記録: 記録のファイルを読めないので、空の記録で始め、この起動のあいだは書かない（${errorText(error)}）`);
      return new ThreadIndex(file, logger, [], false);
    }
    if (text === undefined) return new ThreadIndex(file, logger, [], true);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      logger.log(`スレッドの記録: 記録のファイルの中身が JSON でないので、空の記録で始め、この起動のあいだは書かない（直すか消すと次の起動から書く。${errorText(error)}）`);
      return new ThreadIndex(file, logger, [], false);
    }
    if (!Array.isArray(parsed)) {
      logger.log("スレッドの記録: 記録のファイルの形が違うので、空の記録で始め、この起動のあいだは書かない（直すか消すと次の起動から書く）");
      return new ThreadIndex(file, logger, [], false);
    }
    const list = parsed.filter(isThreadIssue);
    if (list.length !== parsed.length) {
      logger.log(`スレッドの記録: 形の違う ${parsed.length - list.length} 件を外して、残りの ${list.length} 件で始める`);
    }
    return new ThreadIndex(file, logger, list, true);
  }

  /** そのスレッド（チャンネルの ID・スレッドの親の時刻）に立てた課題。無ければ undefined。 */
  find(channel: string, ts: string): ThreadIssue | undefined {
    const key = keyOf(channel, ts);
    const found = this.list.find((e) => keyOf(e.channel, e.ts) === key);
    return found === undefined ? undefined : { ...found, issue: { ...found.issue } };
  }

  /** その課題（作業のリポジトリ・番号）を立てたスレッド。無ければ undefined（F8 が別のスレッドで扱っているかを見る）。 */
  findByIssue(repo: string, n: number): ThreadIssue | undefined {
    const want = repo.toLowerCase();
    const found = this.list.find((e) => e.repo.toLowerCase() === want && e.issue.number === n);
    return found === undefined ? undefined : { ...found, issue: { ...found.issue } };
  }

  /**
   * 課題を立てたスレッドを足して保存する。同じスレッドが既にあれば足さない。書けなければログに残す（投げない）。
   * 読めなかった起動では、メモリにだけ足してファイルには書かない。
   */
  remember(entry: ThreadIssue): Promise<void> {
    if (this.find(entry.channel, entry.ts) !== undefined) return this.saving;
    this.list.push({ channel: entry.channel, ts: entry.ts, repo: entry.repo, issue: { number: entry.issue.number, url: entry.issue.url } });
    if (!this.writable) return this.saving;
    const text = `${JSON.stringify(this.list, null, 2)}\n`;
    this.saving = this.saving.then(async () => {
      try {
        await this.file.write(text);
      } catch (error) {
        this.logger.log(`スレッドの記録: 記録のファイルに書けなかった（${errorText(error)}）`);
      }
    });
    return this.saving;
  }
}

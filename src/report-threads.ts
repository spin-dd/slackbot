// 報告スレッドと課題の紐づけの記録（docs/v1/spec/request.md の「F8 報告スレッドの指示を受け付ける」）。
// 報告スレッドは、依頼の記録の無いスレッドのうち、親投稿にチャンネルの作業のリポジトリの課題へのリンクがちょうど 1 つあるもの（Q-R-044）。
// 1 件の課題には最初に指示を受け付けた 1 本のスレッドだけを紐づけ（Q-R-045）、bot を起動し直しても保つよう、設定のフォルダに残す。
// 書き方はスレッドの記録（src/threads.ts）と同じファイルの口を使う。
import { join } from "node:path";
import type { Logger } from "./accept.js";
import type { JournalFile } from "./journal.js";

/**
 * 計画の目印（D-D-001。前後の空白を除くとこの文字列だけの行）。
 * 計画の修正の依頼の結果のコメントのうち、この行を含むものが計画のコメントである（F8 の入出力）。
 */
export const PLAN_MARKER = "[slackbot-plan]";

/** 報告スレッドの段（F8 の状態遷移）。紐づいていない → 作業の前 → 作業の後 の順に進み、戻らない。 */
export type ReportPhase = "作業の前" | "作業の後";

/** 課題に紐づけた報告スレッド 1 件。 */
export interface ReportThread {
  /** チャンネルの ID。 */
  channel: string;
  /** スレッドの親投稿の時刻。 */
  ts: string;
  /** 紐づけた課題の作業のリポジトリ（owner/name）。 */
  repo: string;
  issue: { number: number; url: string };
  phase: ReportPhase;
}

/** 記録のファイルの置き場所: 設定のフォルダ（~/.config/slackbot/）の中。 */
export function reportThreadsPath(configDir: string): string {
  return join(configDir, "report-threads.json");
}

const ISSUE_URL = /https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)(?![0-9A-Za-z_/-])/gi;

/**
 * 親投稿の本文の中の、作業のリポジトリ（owner/name）の課題へのリンクの番号（重ねない・現れた順）。
 * 同じ課題を指すリンクは何度出ても 1 つと数え、ほかのリポジトリへのリンクは数えない（F8 の入出力）。
 * リンクは Issue の URL（https://github.com/<owner>/<name>/issues/<番号>）で、owner と name は大文字と小文字を区別しない。
 */
export function issueLinks(text: string, repo: string): number[] {
  const want = repo.toLowerCase();
  const found: number[] = [];
  for (const m of text.matchAll(ISSUE_URL)) {
    if (`${m[1]}/${m[2]}`.toLowerCase() !== want) continue;
    const n = Number(m[3]);
    if (!found.includes(n)) found.push(n);
  }
  return found;
}

/** 作業のリポジトリの課題の URL。 */
export function issueUrl(repo: string, n: number): string {
  return `https://github.com/${repo}/issues/${n}`;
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

function isReportThread(x: unknown): x is ReportThread {
  if (typeof x !== "object" || x === null) return false;
  const e = x as Record<string, unknown>;
  const issue = e["issue"] as Record<string, unknown> | undefined;
  return (
    typeof e["channel"] === "string" &&
    typeof e["ts"] === "string" &&
    typeof e["repo"] === "string" &&
    (e["phase"] === "作業の前" || e["phase"] === "作業の後") &&
    typeof issue === "object" &&
    issue !== null &&
    typeof issue["number"] === "number" &&
    typeof issue["url"] === "string"
  );
}

function copy(e: ReportThread): ReportThread {
  return { ...e, issue: { ...e.issue } };
}

/**
 * 報告スレッドの紐づけの記録。1 つの bot（PC の形）に 1 つ作り、受付（src/accept.ts の Receiver）に渡す。
 * 引くのと紐づけるのは await を挟まずに済ませる（同じ課題をリンクする 2 本のスレッドは、先に紐づけたほうに決まる）。
 */
export class ReportThreadIndex {
  /** 保存の列（保存を 1 本ずつ順に書く）。 */
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: JournalFile | undefined,
    private readonly logger: Logger,
    private readonly list: ReportThread[],
    /** ファイルに書くか（読めなかった記録を上書きしないため、読めなかった起動では書かない）。 */
    private readonly writable: boolean,
  ) {}

  /** ファイルに残さない記録（記録の口を渡さない受付が使う。起動し直すと消える）。 */
  static inMemory(logger: Logger): ReportThreadIndex {
    return new ReportThreadIndex(undefined, logger, [], false);
  }

  /**
   * 記録のファイルを読んで開く。読めない・形が違うときの扱いはスレッドの記録（src/threads.ts の ThreadIndex.open）と同じ:
   * 空の記録で始め、この起動のあいだはファイルに書かない（直せば読める記録を上書きして消さない）。形の違う項目だけを外す。
   */
  static async open(file: JournalFile, logger: Logger): Promise<ReportThreadIndex> {
    let text: string | undefined;
    try {
      text = await file.read();
    } catch (error) {
      logger.log(`報告スレッドの記録: 記録のファイルを読めないので、空の記録で始め、この起動のあいだは書かない（${errorText(error)}）`);
      return new ReportThreadIndex(file, logger, [], false);
    }
    if (text === undefined) return new ReportThreadIndex(file, logger, [], true);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      logger.log(`報告スレッドの記録: 記録のファイルの中身が JSON でないので、空の記録で始め、この起動のあいだは書かない（直すか消すと次の起動から書く。${errorText(error)}）`);
      return new ReportThreadIndex(file, logger, [], false);
    }
    if (!Array.isArray(parsed)) {
      logger.log("報告スレッドの記録: 記録のファイルの形が違うので、空の記録で始め、この起動のあいだは書かない（直すか消すと次の起動から書く）");
      return new ReportThreadIndex(file, logger, [], false);
    }
    const list = parsed.filter(isReportThread);
    if (list.length !== parsed.length) {
      logger.log(`報告スレッドの記録: 形の違う ${parsed.length - list.length} 件を外して、残りの ${list.length} 件で始める`);
    }
    return new ReportThreadIndex(file, logger, list.map(copy), true);
  }

  /** そのスレッド（チャンネルの ID・親投稿の時刻）の紐づけ。無ければ undefined。 */
  find(channel: string, ts: string): ReportThread | undefined {
    const key = keyOf(channel, ts);
    const found = this.list.find((e) => keyOf(e.channel, e.ts) === key);
    return found === undefined ? undefined : copy(found);
  }

  /** その課題（作業のリポジトリ・番号）に紐づいたスレッド。無ければ undefined。 */
  findByIssue(repo: string, n: number): ReportThread | undefined {
    const want = repo.toLowerCase();
    const found = this.list.find((e) => e.repo.toLowerCase() === want && e.issue.number === n);
    return found === undefined ? undefined : copy(found);
  }

  /**
   * スレッドを課題に紐づけて保存する。課題がもう別のスレッドに紐づいていれば紐づけず、そのスレッドを返す。
   * 同じスレッドが同じ課題に紐づいていれば何もしない。判定と足すのは await を挟まない。書けなければログに残す（投げない）。
   */
  bind(entry: Omit<ReportThread, "phase">): { bound: true } | { bound: false; other: ReportThread } {
    const other = this.findByIssue(entry.repo, entry.issue.number);
    if (other !== undefined) {
      if (keyOf(other.channel, other.ts) === keyOf(entry.channel, entry.ts)) return { bound: true };
      return { bound: false, other };
    }
    this.list.push({ channel: entry.channel, ts: entry.ts, repo: entry.repo, issue: { number: entry.issue.number, url: entry.issue.url }, phase: "作業の前" });
    this.save();
    return { bound: true };
  }

  /** 書き終わるのを待つ（テストと止めるとき）。 */
  saved(): Promise<void> {
    return this.saving;
  }

  private save(): void {
    if (!this.writable || this.file === undefined) return;
    const file = this.file;
    const text = `${JSON.stringify(this.list, null, 2)}\n`;
    this.saving = this.saving.then(async () => {
      try {
        await file.write(text);
      } catch (error) {
        this.logger.log(`報告スレッドの記録: 記録のファイルに書けなかった（${errorText(error)}）`);
      }
    });
  }
}

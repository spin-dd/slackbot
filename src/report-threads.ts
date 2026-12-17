// 報告スレッドと課題の紐づけの記録（docs/v1/spec/request.md の「F8 報告スレッドの指示を受け付ける」）。
// 報告スレッドは、依頼の記録の無いスレッドのうち、親投稿の本文にチャンネルの作業のリポジトリの課題へのリンクがちょうど 1 つあるもの（Q-R-044・Q-S-075）。
// 親投稿が bot へのメンション（依頼のスレッド）なら報告スレッドにしない（Q-S-076）。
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

/** 計画（F8 の入出力の「今の計画」）: 計画のコメントか課題の本文の、リンクと中身。 */
export interface Plan {
  /** 計画のコメントへのリンク。課題の本文なら課題へのリンク。 */
  url: string;
  /** 読んだときの中身（承認の後に変わったかを比べる）。 */
  body: string;
  /**
   * 読んだときの課題の本文（承認の後に課題の本文が変わったかを比べる。F8 の入出力・決定表 21 行目）。
   * 計画が課題の本文なら body と同じ。今の計画を読んだときは必ずある——記録のファイルの #234 より前の承認には無い（記録は読むだけで、比べるのは受け付けたときに読んだ計画）。
   */
  issueBody?: string;
}

/** 計画の目印の行（前後の空白を除くと PLAN_MARKER だけの行）を含むか（D-D-001）。 */
export function hasPlanMarker(body: string): boolean {
  return body.split(/\r\n|\n|\r/).some((line) => line.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") === PLAN_MARKER);
}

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
  /**
   * 計画のコメント（計画の修正の依頼の結果のコメントのうち、計画の目印を含むもの）へのリンク。足した順。
   * 結果のコメントの印はプロセスごとの鍵で作るので、起動し直した後に課題から見分けられない——見分けたときにここへ残す。
   */
  plans?: string[];
  /** 承認した計画（承認を受け付けた時点の今の計画）。 */
  approved?: Plan;
  lastReportUrl?: string;
}

/** 記録のファイルの置き場所: 設定のフォルダ（~/.config/slackbot/）の中。 */
export function reportThreadsPath(configDir: string): string {
  return join(configDir, "report-threads.json");
}

const ISSUE_URL = /https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)(?![0-9A-Za-z_/-])/gi;

/** Slack の本文のリンク `<URL|表示の文字>` の表示の文字（`|` から `>` の手前まで）。Slack は本文の `>` を `&gt;` にするので、表示の文字に `>` は無い。 */
const LINK_LABEL = /<([^<>|]*)\|[^<>]*>/g;

/**
 * 親投稿の本文（Slack の `text`）の中の、作業のリポジトリ（owner/name）の課題へのリンクの番号（重ねない・現れた順）。
 * 同じ課題を指すリンクは何度出ても 1 つと数え、ほかのリポジトリへのリンクは数えない（F8 の入出力）。
 * リンクは Issue の URL（https://github.com/<owner>/<name>/issues/<番号>）で、後ろに `#…`・`?…` が付いても同じ課題と数え、
 * owner と name は大文字と小文字を区別しない（Q-S-075）。
 * Slack の書き方 `<URL>`・`<URL|表示の文字>` は URL の部分だけを読み、表示の文字の中の URL は数えない（Q-S-075）。
 */
export function issueLinks(text: string, repo: string): number[] {
  const want = repo.toLowerCase();
  const found: number[] = [];
  for (const m of text.replace(LINK_LABEL, "<$1>").matchAll(ISSUE_URL)) {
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
    typeof issue["url"] === "string" &&
    (e["plans"] === undefined || (Array.isArray(e["plans"]) && e["plans"].every((u) => typeof u === "string"))) &&
    (e["approved"] === undefined || isPlan(e["approved"])) &&
    (e["lastReportUrl"] === undefined || typeof e["lastReportUrl"] === "string")
  );
}

function isPlan(x: unknown): x is Plan {
  if (typeof x !== "object" || x === null) return false;
  const p = x as Record<string, unknown>;
  return typeof p["url"] === "string" && typeof p["body"] === "string" && (p["issueBody"] === undefined || typeof p["issueBody"] === "string");
}

function copyPlan(p: Plan): Plan {
  return p.issueBody === undefined ? { url: p.url, body: p.body } : { url: p.url, body: p.body, issueBody: p.issueBody };
}

function copy(e: ReportThread): ReportThread {
  const out: ReportThread = { ...e, issue: { ...e.issue } };
  if (e.plans !== undefined) out.plans = [...e.plans];
  if (e.approved !== undefined) out.approved = copyPlan(e.approved);
  return out;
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

  /** 計画のコメントを足して保存する（計画の修正の依頼の結果のコメントが計画の目印を含んだとき）。紐づいていなければ何もしない。 */
  addPlan(channel: string, ts: string, url: string): void {
    const e = this.entry(channel, ts);
    if (e === undefined) return;
    e.plans = [...(e.plans ?? []).filter((u) => u !== url), url];
    this.save();
  }

  /** 承認した計画を記録して保存する（承認を受け付けたとき）。紐づいていなければ何もしない。 */
  approve(channel: string, ts: string, plan: Plan): void {
    const e = this.entry(channel, ts);
    if (e === undefined) return;
    e.approved = copyPlan(plan);
    this.save();
  }

  /**
   * 作業の後に進めて保存する（承認で Claude Code を起動する直前）。紐づいていなければ何もしない。
   * 起動できなかったと分かったら launchFailed で作業の前に戻す——起動できたかは claude -p が終わるまで分からないので、
   * 実行中に bot が落ちても作業の後が残るよう、起動の前に進めておく（F8 の状態遷移: 作業の後は起動できた後で、その後は戻らない）。
   */
  startWork(channel: string, ts: string): void {
    const e = this.entry(channel, ts);
    if (e === undefined || e.phase === "作業の後") return;
    e.phase = "作業の後";
    this.save();
  }

  recordResult(channel: string, ts: string, url: string): Promise<void> {
    const entry = this.entry(channel, ts);
    if (entry !== undefined && entry.lastReportUrl !== url) {
      entry.lastReportUrl = url;
      this.save();
    }
    return this.saving;
  }

  /**
   * 承認が Claude Code を起動できなかった（`失敗した`）とき、startWork で進めた作業の後を作業の前に戻して保存する（F8 の入出力・F8-34）。
   * 呼ぶかは受付（`Receiver.launchFailed`）が決める——承認の後に同じスレッドの指示を受け付けていたら呼ばない。
   * 紐づいていなければ何もしない。
   */
  launchFailed(channel: string, ts: string): void {
    const e = this.entry(channel, ts);
    if (e === undefined || e.phase === "作業の前") return;
    e.phase = "作業の前";
    this.save();
  }

  /**
   * 紐づけを外して保存する（報告スレッドの最初の指示が課題に書く前に `失敗した` で終わったとき。F8 の入出力・F8-31）。
   * 同じスレッドの次の指示は親投稿と課題を読み直す。紐づいていなければ何もしない。
   */
  unbind(channel: string, ts: string): void {
    const key = keyOf(channel, ts);
    const i = this.list.findIndex((e) => keyOf(e.channel, e.ts) === key);
    if (i < 0) return;
    this.list.splice(i, 1);
    this.save();
  }

  private entry(channel: string, ts: string): ReportThread | undefined {
    const key = keyOf(channel, ts);
    return this.list.find((e) => keyOf(e.channel, e.ts) === key);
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

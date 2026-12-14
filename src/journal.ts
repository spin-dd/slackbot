// 依頼の状態の記録と、bot が止まったときの打ち切り（docs/v1/spec/request.md の「共通」の「依頼の状態」・Q-S-002）。
// - bot が止まったときに `課題に書いた`・`対応中` だった依頼は `打ち切った` で終わる。
// - 止まるときにスレッド・課題へ書けた先には、そのとき「打ち切った」を書く。書けなかった先には、次に起動したときに書く。
// - 次に起動したときにも書けなければ、書けなかったことをログに残し、もう書き直さない。
// - 終わりの状態（結果を返した・失敗した・断った）の依頼は、止まっても打ち切ったに書き換えない。
// bot のプロセスが何も書けずに止まった（PC の電源を切った・異常終了）ときも次の起動で打ち切れるよう、動いている依頼をファイルに残す。
// 止まるとき（stop）と起動したとき（recover）を呼ぶのは slackbot start（C2）で、ここはその部品である。
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { TERMINAL_STATES, type AcceptedRequest, type Logger, type RequestState } from "./accept.js";
import type { Deps } from "./deps.js";

/** スレッドに返す「打ち切った」（共通「返す文」）。 */
export function abortedReply(issueNumber: number, issueUrl: string): string {
  return `打ち切りました。課題 #${issueNumber} を確かめてください <${issueUrl}>`;
}

/** 課題に書く「打ち切った」——スレッドと同じ文から課題へのリンクを除いたもの（Q-S-027）。 */
export function abortedIssueText(issueNumber: number): string {
  return `打ち切りました。課題 #${issueNumber} を確かめてください`;
}

/** 書き先（スレッド・課題）に「打ち切った」を書いたか。 */
export type Delivery = "まだ" | "書いた" | "諦めた";

/** 記録に残す依頼 1 件。 */
export interface JournalEntry {
  /** チャンネルの ID。 */
  channel: string;
  /** 依頼の発言の時刻（スレッドの親）。 */
  ts: string;
  /** 作業のリポジトリ（owner/name）。 */
  repo: string;
  issue: { number: number; url: string };
  state: "課題に書いた" | "対応中" | "打ち切った";
  /** `打ち切った` のときだけ: スレッドに書いたか。 */
  thread?: Delivery;
  /** `打ち切った` のときだけ: 課題に書いたか。 */
  issueComment?: Delivery;
}

/** 記録のファイルの口。テストは偽物（メモリ）を渡す。 */
export interface JournalFile {
  /** 無ければ undefined。 */
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
}

/** 記録のファイルの置き場所: 設定のフォルダ（~/.config/slackbot/）の中。入れた先のフォルダと cwd には置かない。 */
export function journalPath(configDir: string): string {
  return join(configDir, "requests.json");
}

/** 本物の記録のファイル。書くときは隣の一時のファイルに書いてから置き換える（途中で止まっても前の中身か新しい中身のどちらかが残る）。 */
export function createJournalFile(path: string): JournalFile {
  return {
    async read() {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
    async write(text) {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
      await rename(tmp, path);
    },
  };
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

function isEntry(x: unknown): x is JournalEntry {
  if (typeof x !== "object" || x === null) return false;
  const e = x as Record<string, unknown>;
  const issue = e["issue"] as Record<string, unknown> | undefined;
  const delivery = (d: unknown) => d === undefined || d === "まだ" || d === "書いた" || d === "諦めた";
  return (
    typeof e["channel"] === "string" &&
    typeof e["ts"] === "string" &&
    typeof e["repo"] === "string" &&
    typeof issue === "object" &&
    issue !== null &&
    typeof issue["number"] === "number" &&
    typeof issue["url"] === "string" &&
    (e["state"] === "課題に書いた" || e["state"] === "対応中" || e["state"] === "打ち切った") &&
    delivery(e["thread"]) &&
    delivery(e["issueComment"])
  );
}

/**
 * 動いている依頼の記録。1 つの bot（PC の形）に 1 つ作る。
 * 依頼が `課題に書いた`・`対応中` になったら working、終わりの状態に入ったら finished を呼ぶ。
 * bot が止まるときに stop、起動したときに（依頼を受け付ける前に）recover を呼ぶ。
 */
export class RequestJournal {
  private constructor(
    private readonly deps: Deps,
    private readonly file: JournalFile,
    private readonly logger: Logger,
    private readonly list: JournalEntry[],
  ) {}

  /** 記録のファイルを読んで開く。読めない・形が違うときは、理由をログに残して空の記録で始める。 */
  static async open(deps: Deps, file: JournalFile, logger: Logger): Promise<RequestJournal> {
    let list: JournalEntry[] = [];
    try {
      const text = await file.read();
      if (text !== undefined) {
        const parsed: unknown = JSON.parse(text);
        if (Array.isArray(parsed) && parsed.every(isEntry)) {
          list = parsed;
        } else {
          logger.log("依頼の記録: 記録のファイルの形が違うので、空の記録で始める");
        }
      }
    } catch (error) {
      logger.log(`依頼の記録: 記録のファイルを読めないので、空の記録で始める（${errorText(error)}）`);
    }
    return new RequestJournal(deps, file, logger, list);
  }

  /** 記録にある依頼（写し）。 */
  entries(): readonly JournalEntry[] {
    return this.list.map((e) => ({ ...e, issue: { ...e.issue } }));
  }

  private log(line: string): void {
    this.logger.log(`依頼の記録: ${line}`);
  }

  private async save(): Promise<void> {
    try {
      await this.file.write(`${JSON.stringify(this.list, null, 2)}\n`);
    } catch (error) {
      this.log(`記録のファイルに書けなかった（${errorText(error)}）`);
    }
  }

  private find(channel: string, ts: string): JournalEntry | undefined {
    const key = keyOf(channel, ts);
    return this.list.find((e) => keyOf(e.channel, e.ts) === key);
  }

  /** 依頼が `課題に書いた`・`対応中` になった（課題が立っている依頼だけを残す）。終わりの状態の依頼は残さない。 */
  async working(request: AcceptedRequest): Promise<void> {
    if (request.issue === undefined) return;
    if (request.state !== "課題に書いた" && request.state !== "対応中") return;
    const found = this.find(request.channel.id, request.ts);
    if (found !== undefined) {
      if (found.state === "打ち切った") return; // 終わりの状態から戻さない
      found.state = request.state;
    } else {
      this.list.push({
        channel: request.channel.id,
        ts: request.ts,
        repo: request.channel.repo,
        issue: { number: request.issue.number, url: request.issue.url },
        state: request.state,
      });
    }
    await this.save();
  }

  /** 依頼が終わりの状態に入った（F2・F3・F5 が決めた）。記録から外し、止まっても打ち切ったに書き換えない。 */
  async finished(request: Pick<AcceptedRequest, "channel" | "ts">, state: RequestState): Promise<void> {
    if (!TERMINAL_STATES.has(state)) return;
    const found = this.find(request.channel.id, request.ts);
    if (found === undefined || found.state === "打ち切った") return;
    this.list.splice(this.list.indexOf(found), 1);
    await this.save();
  }

  /** 止まったときに動いていた依頼を `打ち切った` にし、書き先をどちらも「まだ」にする。 */
  private markAborted(): void {
    for (const e of this.list) {
      if (e.state === "打ち切った") continue;
      e.state = "打ち切った";
      e.thread = "まだ";
      e.issueComment = "まだ";
    }
  }

  private async writeThread(e: JournalEntry): Promise<boolean> {
    try {
      await this.deps.slack.postMessage({ channel: e.channel, threadTs: e.ts, text: abortedReply(e.issue.number, e.issue.url) });
      return true;
    } catch (error) {
      this.log(`打ち切りをスレッドに書けなかった: channel=${e.channel} thread=${e.ts}（${errorText(error)}）`);
      return false;
    }
  }

  private async writeIssue(e: JournalEntry): Promise<boolean> {
    const where = `repo=${e.repo} issue=#${e.issue.number}`;
    try {
      const result = await this.deps.github.gh(["issue", "comment", String(e.issue.number), "--repo", e.repo, "--body-file", "-"], {
        input: abortedIssueText(e.issue.number),
      });
      if (result.code === 0) return true;
      this.log(`打ち切りを課題に書けなかった（gh が ${result.code} で終わった）: ${where}（${oneLine(result.stderr)}）`);
      return false;
    } catch (error) {
      this.log(`打ち切りを課題に書けなかった（gh を走らせられない）: ${where}（${errorText(error)}）`);
      return false;
    }
  }

  /** 「まだ」の書き先に 1 回ずつ書く。書けなかった先は、giveUp なら「諦めた」にし、そうでなければ「まだ」のまま残す。 */
  private async deliver(giveUp: boolean): Promise<void> {
    for (const e of this.list) {
      if (e.state !== "打ち切った") continue;
      if (e.thread === "まだ") {
        if (await this.writeThread(e)) e.thread = "書いた";
        else if (giveUp) {
          e.thread = "諦めた";
          this.log(`打ち切りをスレッドに書けなかったので、もう書き直さない: channel=${e.channel} thread=${e.ts}`);
        }
        await this.save();
      }
      if (e.issueComment === "まだ") {
        if (await this.writeIssue(e)) e.issueComment = "書いた";
        else if (giveUp) {
          e.issueComment = "諦めた";
          this.log(`打ち切りを課題に書けなかったので、もう書き直さない: repo=${e.repo} issue=#${e.issue.number}`);
        }
        await this.save();
      }
    }
    this.dropSettled();
    await this.save();
  }

  /** 書き先がどちらも決着した（書いた・諦めた）依頼を記録から外す。 */
  private dropSettled(): void {
    for (let i = this.list.length - 1; i >= 0; i -= 1) {
      const e = this.list[i]!;
      if (e.state === "打ち切った" && e.thread !== "まだ" && e.issueComment !== "まだ") this.list.splice(i, 1);
    }
  }

  /** bot が止まるとき: 動いている依頼を `打ち切った` にし、スレッドと課題に書く。書けなかった先は次の起動で書く。 */
  async stop(): Promise<void> {
    this.markAborted();
    await this.save();
    await this.deliver(false);
  }

  /**
   * bot が起動したとき（依頼を受け付ける前）: 記録に残った動いている依頼（何も書けずに止まった）を `打ち切った` にし、
   * まだ書いていない先に 1 回だけ書く。書けなければログに残し、もう書き直さない。
   */
  async recover(): Promise<void> {
    this.markAborted();
    await this.save();
    await this.deliver(true);
  }
}

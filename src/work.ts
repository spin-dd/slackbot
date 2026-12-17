// F2 Claude Code に対応を頼む（docs/v1/spec/request.md の「F2 Claude Code に対応を頼む」と「共通」の「許す操作」「結果のコメントの印」「返す文」）。
// 課題に書いた依頼を、チャンネルの実行の方法（cloud なら claude --cloud、local なら claude -p）で、作業フォルダから Claude Code に頼む。
// 起動できなければ・local で結果のコメントを付けずに終わったと分かれば、依頼を `失敗した` にしてスレッドと課題に書く。
// 結果のコメントを読んでスレッドに返すのは F3、時間の上限と残った実行は F5、F2 を F1 につなぐのは C2 の周。
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { TERMINAL_STATES, type AcceptedRequest, type ChannelSetting, type Logger, type RequestState } from "./accept.js";
import type { Deps, RunResult } from "./deps.js";
import { PLAN_MARKER } from "./report-threads.js";

/** 要約の目印。どの依頼でも同じ文字列で、Markdown の見出しとして画面に見える（共通「結果のコメントの印」・F2 の入出力・Q-S-039・Q-R-048）。 */
export const SUMMARY_MARK = "### 結果の要約";

/** 印の推測できない値を作る鍵。プロセスごとに乱数で作り、どこにも書かない（Q-D-060）。 */
const MARKER_KEY = randomBytes(16);

/**
 * 結果のコメントの印。依頼ごとに別の値（チャンネルの ID と依頼の発言の時刻の組）に、bot だけが作れる推測できない値
 * （プロセスごとの鍵の HMAC。16 進 32 文字）を足し、画面に見える文字列にする
 * （HTML コメント・見えない文字を使わない。共通「結果のコメントの印」・Q-S-039）。
 * 課題の本文から読めるチャンネルの ID と時刻だけでは組み立てられないので、課題にコメントできる第三者が印を真似られない（Q-D-060）。
 * 印は頼み文にだけ書き、課題には書かない。F2 と F3 はこの関数で同じ印を作る。
 */
export function resultMarker(channelId: string, ts: string): string {
  const id = `${channelId}-${ts}`;
  const secret = createHmac("sha256", MARKER_KEY).update(id).digest("hex").slice(0, 32);
  return `[slackbot-request: ${id}-${secret}]`;
}

/** F2 に渡す依頼（新しい依頼か、続きの依頼）。 */
export interface WorkItem {
  readonly channel: ChannelSetting;
  readonly issue: { readonly number: number; readonly url: string };
  /** 依頼の発言の時刻（印と、同じ依頼の判定に使う）。 */
  readonly ts: string;
  /** 返すスレッドの親の時刻。 */
  readonly threadTs: string;
  /** 続きの依頼なら、bot が課題に付けた続きの依頼のコメントへのリンク。 */
  readonly followUpCommentUrl?: string | undefined;
  /** 依頼のいまの状態。 */
  state(): RequestState;
  /** 依頼を終わりの状態に進める（終わりの状態からは戻さない）。 */
  finish(state: RequestState): void;
  /**
   * 報告スレッドの作業の前の指示（F8）なら、計画の修正か承認と、その計画へのリンク（計画のコメントか課題）。
   * 計画の修正は今の計画、承認は承認した計画。followUpCommentUrl はその指示のコメント。
   */
  readonly report?: ReportWork | undefined;
  readonly reportHistory?: { approvedPlanUrl: string | undefined; lastReportUrl: string | undefined } | undefined;
  /** local の claude -p を止める指定（F5 の時間の上限。src/limit.ts が渡す）。 */
  readonly signal?: AbortSignal | undefined;
  /**
   * Claude Code を起動できなかったと分かったとき、依頼を `失敗した` にする前に呼ぶ（F8: 承認が起動できなければ報告スレッドは作業の前のまま。F8-34）。
   * 起動できないとは、起こせない・claude --cloud がセッションを作れない・claude -p が 0 以外で終わり結果のコメントが無いか読めないこと
   * （0 以外で終わり読めないのは Q-D-010、結果のコメントが無いのは仕様の穴 Q-D-109 の推奨 A——bot はログインしていないのと見分けられない）。
   */
  readonly launchFailed?: (() => void) | undefined;
}

/** 報告スレッドの作業の前の指示（F8）の頼み方。 */
export interface ReportWork {
  readonly kind: "計画の修正" | "承認";
  readonly planUrl: string;
}

/** F1 が受け付けた依頼（課題を立てて `対応中` にしたもの）を、F2 の依頼に写す。 */
export function workItemFromAccepted(
  request: AcceptedRequest,
  finish: (request: AcceptedRequest, state: RequestState) => void,
): WorkItem {
  if (request.issue === undefined) throw new Error("課題の無い依頼は対応を頼めない");
  return {
    channel: request.channel,
    issue: request.issue,
    ts: request.ts,
    threadTs: request.ts,
    state: () => request.state,
    finish: (state) => finish(request, state),
  };
}

/**
 * 頼み文。作業のリポジトリ・課題の番号・結果のコメントの印・要約の書き方・続きの依頼のコメントへのリンク・
 * 対応する範囲を限る文だけで組み、依頼文を含めない（共通「許す操作」・F2 の入出力・Q-S-042）。
 */
export function workPrompt(item: WorkItem): string {
  const repo = item.channel.repo;
  const n = item.issue.number;
  const marker = resultMarker(item.channel.id, item.ts);
  const lines =
    item.report !== undefined && item.followUpCommentUrl !== undefined
      ? reportLines(repo, n, item.followUpCommentUrl, item.report)
      : item.followUpCommentUrl === undefined
      ? [
          `作業のリポジトリ ${repo} の課題 #${n} を対応して、結果を課題にコメントしてください。`,
          `対応する範囲は、課題 #${n} の本文の依頼だけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
        ]
      : [
          `作業のリポジトリ ${repo} の課題 #${n} に付いた続きの依頼のコメント ${item.followUpCommentUrl} を対応して、結果を課題にコメントしてください。`,
          `対応する範囲は、この続きの依頼のコメントだけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
        ];
  if (item.reportHistory !== undefined) {
    const { approvedPlanUrl, lastReportUrl } = item.reportHistory;
    if (approvedPlanUrl !== undefined && approvedPlanUrl !== item.report?.planUrl) {
      lines.push(`承認済みの計画と判断を確認してください: ${approvedPlanUrl}`);
    }
    if (lastReportUrl !== undefined) {
      lines.push(`同じ報告スレッドの前回の報告を参照してください: ${lastReportUrl}`);
    }
    lines.push("過去の依頼は履歴として参照し、再実行しないでください。今回の報告には、後続の作業に必要な確定済みの判断を含めてください。");
  }
  lines.push(
    "作業フォルダの AGENTS.md が存在する場合は参照し、適用される作業ルールを確認してください。",
    ...resultFormatLines(marker),
  );
  return `${lines.join("\n")}\n`;
}

/**
 * 結果のコメントの書き方を頼む行（F2 の入出力・Q-R-047・Q-R-048）: 最後に要約の目印の行と最大 3 項目の箇条書き、
 * 最後の 1 行に依頼の印。印と目印は画面に見える文字のまま書かせる（HTML コメントにしない。Q-S-039）。
 * クラウドの形の worker/src/text.ts の workComment は同じ文を写す（test/worker/text.test.ts が比べる）。
 */
export function resultFormatLines(marker: string): string[] {
  return [
    `結果のコメントの最後に、前後の空白を除くと ${SUMMARY_MARK} だけの行を書き、その次の行から結果の要約を最大 3 項目の箇条書き（1 項目 1 行、行頭は「- 」）で書いてください。`,
    `結果のコメントの最後の 1 行には、この依頼の印 ${marker} をそのまま書いてください。`,
  ];
}

/**
 * 報告スレッドの作業の前の指示（F8 の入出力）の頼み文の行。
 * 計画の修正: 今の計画を読み、指示に沿って直した計画の全文を、計画の目印を付けて課題に 1 件書くことだけを頼み、文書の編集を頼まない。
 * 指示が曖昧なら、計画を書かずに質問のコメントを書くよう頼む。
 * 承認: 承認した計画へのリンクを含め、その計画に沿って対応するよう頼む。
 */
function reportLines(repo: string, n: number, commentUrl: string, report: ReportWork): string[] {
  if (report.kind === "計画の修正") {
    return [
      `作業のリポジトリ ${repo} の課題 #${n} の今の計画 ${report.planUrl} を読み、課題に付いた計画の修正の依頼のコメント ${commentUrl} に沿って計画を直してください。`,
      `直した計画の全文を、課題に 1 件のコメントとして書くことだけをしてください。ファイル・文書は編集しないでください。`,
      `直した計画のコメントには、前後の空白を除くと ${PLAN_MARKER} だけの行を書いてください。`,
      `依頼が曖昧で計画を直せないときは、計画を書かずに、質問を課題に 1 件のコメントとして書いてください（${PLAN_MARKER} の行は書かないでください）。`,
      `対応する範囲は、この計画の修正の依頼のコメントだけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
    ];
  }
  return [
    `作業のリポジトリ ${repo} の課題 #${n} を、承認した計画 ${report.planUrl} に沿って対応して、結果を課題にコメントしてください。承認のコメントは ${commentUrl} です。`,
    `対応する範囲は、この承認した計画だけです。この後に課題に付いた別の依頼のコメントには対応しないでください。`,
  ];
}

/** 依頼が `失敗した` で終わったときの文（P-2・Q-S-059）。スレッドには課題へのリンクを足し、課題にはリンクを除いて書く。 */
export function workFailedText(issueNumber: number): string {
  return `Claude Code に課題 #${issueNumber} の対応を頼めませんでした。\`spin-slackbot check\` で設定を確かめ、課題を確かめてから、もう一度依頼してください`;
}

/**
 * claude -p の -p の後ろに足す指定: bot が起動の前に決めたセッションの ID を渡す（F2 の入出力・Q-R-049）。権限は広げない。
 * ID を起動の前に決めるので、時間の上限・止める処理で途中で止めた実行や、bot が途中で終わった実行でも、ログに ID が残る。
 */
export function printArgs(sessionId: string): string[] {
  return ["--session-id", sessionId];
}

/** claude --cloud の出力から、作ったクラウドのセッションの ID（最初の `session_…`）を読む。読めなければ undefined。 */
export function cloudSessionId(stdout: string): string | undefined {
  // 数字を 1 つ以上含むものだけを ID とする（`session_id`・`session_url` のような名前の語を ID と読まない）。
  const found = /(?<![A-Za-z0-9_])session_(?=[A-Za-z]*[0-9])[A-Za-z0-9]{1,92}(?![A-Za-z0-9_])/.exec(stdout);
  return found === null ? undefined : found[0];
}

/** start が何をしたか（テストとログのため）。 */
export type WorkOutcome =
  | "同じ依頼"
  | "対応中でない"
  | "セッションを作った"
  | "結果のコメントがある"
  | "結果のコメントが分からない"
  | "失敗した"
  | "終わっていた";

/** F2 の本体。1 つの bot（PC の形）に 1 つ作る。 */
export class Worker {
  /** 起動した依頼の印（チャンネルの ID の小文字・発言の時刻）。同じ依頼で 2 回起動しない。 */
  private readonly started = new Set<string>();

  constructor(
    private readonly deps: Deps,
    private readonly logger: Logger,
  ) {}

  private log(line: string): void {
    this.logger.log(`対応: ${line}`);
  }

  /**
   * 依頼 1 件の対応を頼む。同じ依頼かの判定は await を挟まずに済ませる（F2-7）。
   * local は claude -p が終わるまで、cloud は claude --cloud が終わるまで待って返す。
   */
  async start(item: WorkItem): Promise<WorkOutcome> {
    const key = `${item.channel.id.toLowerCase()}:${item.ts}`;
    const where = `channel=${item.channel.id} ts=${item.ts} repo=${item.channel.repo} issue=#${item.issue.number} mode=${item.channel.mode} workdir=${item.channel.workdir}`;
    if (this.started.has(key)) {
      this.log(`同じ依頼なので起動しない: ${where}`);
      return "同じ依頼";
    }
    this.started.add(key);
    if (item.state() !== "対応中") {
      this.log(`対応中でないので起動しない（${item.state()}）: ${where}`);
      return "対応中でない";
    }

    const prompt = workPrompt(item);
    // セッションの ID は bot のログにだけ 1 行残し、課題とスレッドには書かない（F2 の入出力・Q-R-049）。
    const who = `channel=${item.channel.id} ts=${item.ts} issue=#${item.issue.number}`;
    const sessionId = randomUUID();
    if (item.channel.mode === "local") this.log(`セッションの ID: ${who} session=${sessionId}`);
    let result: RunResult;
    try {
      result =
        item.channel.mode === "cloud"
          ? await this.deps.claude.cloud(prompt, { cwd: item.channel.workdir })
          : await this.deps.claude.print(
              prompt,
              item.signal === undefined
                ? { cwd: item.channel.workdir, args: printArgs(sessionId) }
                : { cwd: item.channel.workdir, args: printArgs(sessionId), signal: item.signal },
            );
    } catch (error) {
      if (item.channel.mode === "cloud") this.log(`セッションの ID を得られなかった: ${who}`);
      return this.fail(item, `Claude Code を起動できない（${errorText(error)}）: ${where}`, false);
    }
    if (item.channel.mode === "cloud") {
      // cloud はセッションを作る側が ID を決めるので、出力から引く。引けなければ得られなかったと残す。
      const session = cloudSessionId(result.stdout);
      this.log(session === undefined ? `セッションの ID を得られなかった: ${who}` : `セッションの ID: ${who} session=${session}`);
    }

    if (item.channel.mode === "cloud") {
      if (result.code !== 0) {
        return this.fail(item, `claude --cloud がセッションを作れない（${result.code} で終わった。${oneLine(result.stderr)}）: ${where}`, false);
      }
      // cloud では作業の終わりを知れない。結果が付かなければ F5 が時間の上限で打ち切る（Q-S-004）。
      this.log(`claude --cloud がセッションを作った: ${where}`);
      return "セッションを作った";
    }

    // local: claude -p が終わったことを作業の終わりとする。
    if (TERMINAL_STATES.has(item.state())) {
      this.log(`claude -p が終わった（依頼は既に ${item.state()}）: ${where}`);
      return "終わっていた";
    }
    const found = await this.hasResultComment(item);
    if (found === undefined) {
      if (result.code !== 0) {
        // 0 以外で終わり（ログインしていない、など）、結果のコメントも確かめられない: 起動できなかったものとして返す（F2 のエラー・P-2）。
        return this.fail(item, `claude -p が ${result.code} で終わり、結果のコメントがあるかを読めない（${oneLine(result.stderr)}）: ${where}`, false);
      }
      this.log(`claude -p が 0 で終わったが、結果のコメントがあるかを読めない（依頼は対応中のまま）: ${where}`);
      return "結果のコメントが分からない";
    }
    if (found) {
      this.log(`claude -p が ${result.code} で終わり、結果のコメントがある: ${where}`);
      return "結果のコメントがある";
    }
    // 0 以外で終わり結果のコメントが無いときは、起動できなかったものとする（ログインしていない claude -p と見分けられない。仕様の穴 Q-D-109 の推奨 A）。
    return this.fail(item, `claude -p が結果のコメントを付けずに終わった（${result.code} で終わった。${oneLine(result.stderr)}）: ${where}`, result.code === 0);
  }

  /** 課題に、その依頼の印の付いたコメント（bot が付けた続きの依頼のコメントを除く）があるか。読めなければ undefined。 */
  private async hasResultComment(item: WorkItem): Promise<boolean | undefined> {
    const marker = resultMarker(item.channel.id, item.ts);
    let result: RunResult;
    try {
      result = await this.deps.github.gh(["issue", "view", String(item.issue.number), "--repo", item.channel.repo, "--json", "comments"]);
    } catch (error) {
      this.log(`課題のコメントを読めない（gh を走らせられない）: issue=#${item.issue.number}（${errorText(error)}）`);
      return undefined;
    }
    if (result.code !== 0) {
      this.log(`課題のコメントを読めない（gh が ${result.code} で終わった）: issue=#${item.issue.number}（${oneLine(result.stderr)}）`);
      return undefined;
    }
    let comments: unknown;
    try {
      comments = (JSON.parse(result.stdout) as { comments?: unknown }).comments;
    } catch {
      comments = undefined;
    }
    if (!Array.isArray(comments)) {
      this.log(`課題のコメントを読めない（gh の出力の形が違う）: issue=#${item.issue.number}`);
      return undefined;
    }
    return comments.some((c: unknown) => {
      if (typeof c !== "object" || c === null) return false;
      const { body, url } = c as { body?: unknown; url?: unknown };
      if (typeof body !== "string" || !body.includes(marker)) return false;
      return !(item.followUpCommentUrl !== undefined && url === item.followUpCommentUrl);
    });
  }

  /**
   * 依頼を `失敗した` にして、スレッドに 1 回・課題に 1 回書く。依頼が既に終わりの状態なら何も書かない。
   * launched は Claude Code を起動できたか——起動できなかったなら item.launchFailed を呼ぶ。
   * 呼ぶのは依頼の今の状態を見る前: 起動できなかったと分かった後（claude -p が自分で 0 以外で終わった後、課題のコメントを読む間など）に
   * bot を止めて依頼が `打ち切った` になっていても、起動できなかったことは変わらない（local で claude -p が終わった時点で依頼が既に終わりの状態なら、
   * 呼び出し元がここに来る前に「終わっていた」で返す——時間の上限・止めるときに止めた実行は起動できていた）。
   */
  private async fail(item: WorkItem, reason: string, launched: boolean): Promise<WorkOutcome> {
    if (!launched && item.launchFailed !== undefined) {
      try {
        item.launchFailed();
      } catch (error) {
        this.log(`起動できなかったことを知らせる口が投げた: channel=${item.channel.id} ts=${item.ts}（${errorText(error)}）`);
      }
    }
    if (TERMINAL_STATES.has(item.state())) {
      this.log(`失敗を書かない（依頼は既に ${item.state()}）: ${reason}`);
      return "終わっていた";
    }
    item.finish("失敗した");
    this.log(`失敗した: ${reason}`);
    const text = workFailedText(item.issue.number);
    try {
      await this.deps.slack.postMessage({ channel: item.channel.id, text: `${text} <${item.issue.url}>`, threadTs: item.threadTs });
    } catch (error) {
      this.log(`スレッドに返せなかった: channel=${item.channel.id} thread=${item.threadTs}（${errorText(error)}）`);
    }
    try {
      const r = await this.deps.github.gh(["issue", "comment", String(item.issue.number), "--repo", item.channel.repo, "--body-file", "-"], {
        input: text,
      });
      if (r.code !== 0) this.log(`課題に書けなかった（gh が ${r.code} で終わった）: issue=#${item.issue.number}（${oneLine(r.stderr)}）`);
    } catch (error) {
      this.log(`課題に書けなかった（gh を走らせられない）: issue=#${item.issue.number}（${errorText(error)}）`);
    }
    return "失敗した";
  }
}

function oneLine(s: string): string {
  return s.trim().replace(/\s*\r?\n\s*/g, " / ");
}

function errorText(error: unknown): string {
  return oneLine(error instanceof Error ? error.message : String(error));
}

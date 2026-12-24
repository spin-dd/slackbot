// C2 slackbot start（docs/v1/spec/cli.md の「C2 slackbot start」と「共通」・request.md の「共通」の「依頼の状態」）。
// 順: 同じ設定の bot が動いていないかを錠で確かめる → 起動の検査 → 設定から受付・F2・F3・F5 の設定を作る →
// 残った実行の後始末 → 依頼の記録の recover → Socket Mode でつなぐ → 起動の知らせ → 止めるシグナルを待つ。
// 止めるとき（SIGINT・SIGTERM）: Socket Mode を閉じる → 依頼の記録の stop（受付の状態も `打ち切った` に）→ 記録にある実行を止める →
// 受付の途中（課題を作っている）の依頼を上限まで待ち、待つ間に打ち切った依頼に書く → 書き終わりを待つ → 錠を外す → 0 で終わる。2 回目のシグナルは待たずに終わる。
// 受付の gh は別のプロセスグループで起こす（端末の Ctrl-C・端末を閉じたときも、課題の作成が bot と同じ知らせで止まらない。#89）。
// 外の世界（Slack・GitHub・Claude Code・時計・プロセス表・シグナル・終わること）は StartDeps の口で受け、本物は CLI の入口が作る。
import { Receiver, type AcceptedRequest, type ChannelSetting, type Logger, type RequestState } from "./accept.js";
import { API_AUTH, formatLine, parseChannels, parseEnv, runCheck, trimSpace, type CheckDeps, type HttpClient } from "./check.js";
import { EXIT_FAILURE, EXIT_UNREACHABLE, type CliIo } from "./cli.js";
import type { ConfigStore } from "./config.js";
import { API_KEY_ENV, SlackApiError, createClaude, createGitHub, monotonicNow, withoutEnv, type Clock, type Deps, type ProcessRunner } from "./deps.js";
import { RequestJournal, createJournalFile, journalPath, type JournalFile } from "./journal.js";
import { Leftovers, runsPath } from "./leftover.js";
import { Limiter } from "./limit.js";
import { acquireLock, type ProcessTable } from "./lock.js";
import { redact, redactingLogger, secretValues } from "./redact.js";
import { resultItemFromRequest } from "./followup.js";
import { ResultReturner, type ResultItem } from "./result.js";
import { SLACK_TOKEN_REJECTED, SocketMode, createSlackWebClient, type WebSocketFactory } from "./slack-real.js";
import { ReportThreadIndex, reportThreadsPath } from "./report-threads.js";
import { ThreadIndex, threadsPath } from "./threads.js";
import { Worker } from "./work.js";


/**
 * 止めるときに、受付の途中（課題を作っている・続きの依頼を課題に書いている）の依頼を待つ上限（ミリ秒）。内部の値。
 * 待つと、止まりはじめた後に課題が立った依頼を依頼の記録が `打ち切った` で残し、止まる前にスレッドと課題に書く（書けなければ次の起動で。#78・CR2-1）。
 * 止まりはじめてからちょうどこの時間に課題が立った依頼は待たない（課題の作成と待つ上限が同じ時刻に起きても、どちらが先かに依らない。Q-D-090・F7-25）。
 */
export const STOP_ACCEPT_WAIT_MS = 10_000;

/** 止めるシグナルを受ける口。受け手を渡すと受けはじめ、返した関数で受けるのをやめる。 */
/** 止めるシグナル（SIGHUP は端末を閉じたとき。claude -p と受付の gh は別のプロセスグループなので届かず、bot が止める）。 */
export type StopSignals = (handler: (signal: "SIGINT" | "SIGTERM" | "SIGHUP") => void) => () => void;

/**
 * 受付（課題を作る gh issue create・続きの依頼を書く gh issue comment）の gh を、別のプロセスグループで起こすプロセスの口（#89）。
 * 端末の Ctrl-C（前面のプロセスグループの全部に届く）・端末を閉じたとき（SIGHUP）も gh は bot と同じ知らせで止まらず、
 * 止める処理が課題の作成を上限まで待って「打ち切った」を書ける（Q-D-090 の A）。止める指定（signal）は渡さないので、グループごと止めることはしない。
 */
function ownGroup(proc: ProcessRunner): ProcessRunner {
  return { run: (command, args, options) => proc.run(command, args, { ...options, processGroup: true }) };
}

/** start が外から受け取るもの。本物は CLI の入口が作り、テストは偽物を渡す。 */
export interface StartDeps {
  /** 設定のフォルダ（~/.config/slackbot/）を読む口。 */
  store: ConfigStore;
  /** ホームのフォルダ（結果の返信で伏せる）。 */
  home: string;
  clock: Clock;
  /** gh・claude・git を走らせる口。 */
  proc: ProcessRunner;
  /** Slack（と起動の検査の GitHub）の API を呼ぶ口。 */
  http: HttpClient;
  realpath(path: string): Promise<string>;
  /** Socket Mode の WebSocket を開く口。 */
  webSocket: WebSocketFactory;
  /** プロセス表（生きているか・止める・始まった時刻）。 */
  table: ProcessTable;
  signals: StopSignals;
  /** この bot のプロセスの pid（錠の持ち主）。 */
  pid: number;
  /** プロセスを終える（動いた後の見張り・待ちを残さずに終わる）。 */
  exit(code: number): void;
  /** トークンを伏せるのに使う、bot を起動した環境（process.env）。 */
  processEnv: Readonly<Record<string, string | undefined>>;
  /** 設定のフォルダの中の記録のファイル（requests.json・runs.json）を開く口。省けば本物。 */
  openFile?: (path: string) => JournalFile;
}

/** 読み終えた設定。 */
interface Settings {
  botToken: string;
  appToken: string;
  limitMinutes: number;
  allowedUsers: string[];
  deniedUsers: string[];
  /** API 接続モードの API キー。ログインで接続するなら undefined。 */
  apiKey: string | undefined;
  channels: ChannelSetting[];
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).trim().replace(/\s*\r?\n\s*/g, " / ");
}

/** 起動の検査を通った設定のファイルから、受付・F2・F3・F5 の設定を作る（値の比べ方は大文字小文字を区別しない。実行の方法は小文字にする）。 */
function readSettings(envText: string, channelsText: string): Settings | undefined {
  const env = parseEnv(envText).values;
  const parsed = parseChannels(channelsText);
  if (!parsed.ok || !Array.isArray(parsed.file.allowedUsers) || !Array.isArray(parsed.file.channels)) return undefined;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const channels: ChannelSetting[] = [];
  for (const c of parsed.file.channels) {
    const id = str(c.id);
    const repo = str(c.repo);
    const mode = str(c.mode);
    const workdir = str(c.workdir);
    if (id === undefined || repo === undefined || mode === undefined || workdir === undefined) return undefined;
    const m = trimSpace(mode).toLowerCase();
    if (m !== "cloud" && m !== "local") return undefined;
    const channel: ChannelSetting = { id, repo, mode: m, workdir };
    if (c.claudeArgs !== undefined) {
      if (m !== "local" || "error" in c.claudeArgs) return undefined;
      channel.claudeArgs = c.claudeArgs;
    }
    channels.push(channel);
  }
  const botToken = env.get("SLACK_BOT_TOKEN");
  const appToken = env.get("SLACK_APP_TOKEN");
  const limit = env.get("TIME_LIMIT_MINUTES");
  if (botToken === undefined || appToken === undefined || limit === undefined) return undefined;
  const { auth, deniedUsers } = parsed.file;
  const apiKey = auth === undefined ? undefined : env.get(API_KEY_ENV);
  if (auth !== undefined && (auth !== API_AUTH || apiKey === undefined || apiKey === "")) return undefined;
  if (deniedUsers !== undefined && !Array.isArray(deniedUsers)) return undefined;
  return {
    botToken,
    appToken,
    limitMinutes: Number(trimSpace(limit)),
    allowedUsers: parsed.file.allowedUsers.filter((u): u is string => typeof u === "string"),
    deniedUsers: (deniedUsers ?? []).filter((u): u is string => typeof u === "string"),
    apiKey,
    channels,
  };
}

/** slackbot start。止まるまで返らない。返す値は終了コード。 */
export async function runStart(io: CliIo, deps: StartDeps): Promise<number> {
  // 伏せる値（原則 P-1）: .env のトークン（読めれば）と、起動した環境のトークン。
  let envText: string | undefined;
  try {
    envText = await deps.store.read(".env");
  } catch {
    envText = undefined;
  }
  const secrets = secretValues(envText === undefined ? {} : Object.fromEntries(parseEnv(envText).values), deps.processEnv);
  const out = (text: string) => io.stdout(redact(text, secrets));
  const err = (text: string) => io.stderr(redact(text, secrets));
  const logger: Logger = redactingLogger({ log: (line) => io.stderr(`${line}\n`) }, secrets);

  // 1. 同じ設定の bot が動いていないか。動いていれば、残った実行にも記録にも触れず、Slack にも GitHub にも書かずに終わる。
  const selfStarted = (await deps.table.startedAt(deps.pid)) ?? deps.clock.now();
  const lock = await acquireLock(deps.store.dir, { pid: deps.pid, startedAt: selfStarted.toISOString() }, deps.table);
  if (lock.kind === "既に動いている") {
    err(`同じ設定の spin-slackbot start が既に動いている（pid ${lock.owner.pid}）。2 つ目は起動せずに終わる。\n`);
    return EXIT_FAILURE;
  }
  if (lock.kind === "取れない") {
    err(`起動できない: ${lock.reason}\n`);
    return EXIT_FAILURE;
  }

  let running = false;
  try {
    // 2. 起動の検査。
    const checkDeps: CheckDeps = { store: deps.store, proc: deps.proc, http: deps.http, realpath: deps.realpath };
    const result = await runCheck("pc", checkDeps, { startupOnly: true });
    const bad = result.lines.filter((l) => l.status === "誤り");
    const unreached = result.lines.filter((l) => l.status === "届かなかった");
    const notes = result.lines.filter((l) => l.status === "注意");
    if (notes.length > 0) err(`${notes.map(formatLine).join("\n")}\n`);
    if (bad.length > 0) {
      const noFile = bad.some((l) => l.item === "設定のファイル");
      err(
        `起動の検査に通らない項目があるので、Slack につながずに止まった。\n${[...bad, ...unreached].map(formatLine).join("\n")}\n` +
          (noFile
            ? "spin-slackbot init を走らせて設定の雛形を作り、欄を書いてから、もう一度 spin-slackbot start を走らせる。\n"
            : "直してから spin-slackbot check で確かめ、もう一度 spin-slackbot start を走らせる。\n"),
      );
      return EXIT_FAILURE;
    }
    if (unreached.length > 0) {
      err(`Slack につながらないので止まった。\n${unreached.map(formatLine).join("\n")}\nネットワークがつながってから、もう一度 spin-slackbot start を走らせる。\n`);
      return EXIT_UNREACHABLE;
    }

    // 3. 設定から受付・F2・F3・F5 の設定を作る。
    const settings = readSettings((await deps.store.read(".env")) ?? "", (await deps.store.read("channels.yml")) ?? "");
    if (settings === undefined) {
      err("設定のファイルが起動の検査の後に変わったので止まった。spin-slackbot check で確かめてから、もう一度 spin-slackbot start を走らせる。\n");
      return EXIT_FAILURE;
    }
    const web = createSlackWebClient(deps.http, settings.botToken);
    let bot: Awaited<ReturnType<typeof web.authTest>>;
    try {
      bot = await web.authTest();
    } catch (error) {
      if (error instanceof SlackApiError && SLACK_TOKEN_REJECTED.has(error.error)) {
        err(`SLACK_BOT_TOKEN を Slack が受け付けない（${error.error}）。Slack のアプリの画面でトークンを取り直して .env に書く。\n`);
        return EXIT_FAILURE;
      }
      err(`Slack につながらないので止まった（${errorText(error)}）。ネットワークがつながってから、もう一度 spin-slackbot start を走らせる。\n`);
      return EXIT_UNREACHABLE;
    }

    // 4. 残った実行の後始末（依頼を受け付ける前）。
    const openFile = deps.openFile ?? createJournalFile;
    const leftovers = await Leftovers.open(openFile(runsPath(deps.store.dir)), deps.table, deps.clock, logger);
    const notStopped = await leftovers.cleanup();
    const finishEarly = (code: number): number => {
      leftovers.close();
      deps.exit(code);
      return code;
    };

    // 5. 依頼の記録: 前の bot が止まったときに動いていた依頼を打ち切る。
    const proc = leftovers.track(deps.proc, (cwd) => settings.channels.find((c) => c.workdir === cwd)?.id);
    const ghProc = settings.apiKey === undefined ? proc : withoutEnv(proc, [API_KEY_ENV]);
    const botDeps: Deps = { clock: deps.clock, proc, slack: web, github: createGitHub(ghProc), claude: createClaude(proc, { apiKey: settings.apiKey }) };
    const journal = await RequestJournal.open(botDeps, openFile(journalPath(deps.store.dir)), logger);
    await journal.recover();

    // 6. 部品の結線。
    let receiver: Receiver | undefined;
    /** 依頼を終わりの状態に進める口: 受付の状態と、依頼の記録の両方。 */
    const finish = (request: AcceptedRequest, state: RequestState): void => {
      receiver?.finish(request, state);
      if (request.state === state) {
        journal.finished(request, state).catch((error: unknown) => logger.log(`依頼の記録から外せなかった: channel=${request.channel.id} ts=${request.ts}（${errorText(error)}）`));
      }
    };
    /** F3 に渡した依頼（印 → 依頼）。F5 が上限で見つけた結果を、受け付けたことの返信が届いたかを持つ写しで返すため。 */
    const resultItems = new Map<string, ResultItem>();
    const itemKey = (channel: string, ts: string): string => `${channel.toLowerCase()}:${ts}`;
    const returner = new ResultReturner(botDeps, { limitSeconds: settings.limitMinutes * 60, secrets, homeDir: deps.home }, logger, journal);
    const limiter = new Limiter(botDeps, logger, {
      limitMinutes: settings.limitMinutes,
      // 同期の部分で依頼を `結果を返した` にする（await してから進めると、F2 が `失敗した` を書く後退がある）。
      onResult: (item, comment) => {
        returner.returnResult(resultItems.get(itemKey(item.channel.id, item.ts)) ?? item, comment).catch((error: unknown) => logger.log(`結果を返せなかった: channel=${item.channel.id} ts=${item.ts}（${errorText(error)}）`));
      },
      journal,
    });
    const worker = new Worker(limiter.workerDeps(), logger);
    // F4: 課題を立てたスレッドの記録（再起動の後も、スレッドの続きの依頼を同じ課題に結ぶ）。
    const threads = await ThreadIndex.open(openFile(threadsPath(deps.store.dir)), logger);
    // F8: 報告スレッドと課題の紐づけの記録（再起動の後も、紐づけと作業の前か後かを保つ）。
    const reportThreads = await ReportThreadIndex.open(openFile(reportThreadsPath(deps.store.dir)), logger);
    // 受付の gh だけを別のプロセスグループで起こす（#89）。ほかの口（Slack・F2・F3・F5・依頼の記録）は botDeps のまま。
    const acceptDeps: Deps = { ...botDeps, github: createGitHub(ownGroup(ghProc)) };
    const rx = new Receiver(acceptDeps, { botUserId: bot.userId, teamId: bot.teamId, allowedUsers: settings.allowedUsers, deniedUsers: settings.deniedUsers, channels: settings.channels }, deps.clock.now(), logger, {
      threads,
      reportThreads,
      issueWritten: (request) => journal.working(request),
      startWork: (request) => {
        // F1・F4 の返信の後なので、課題へのリンクは返信が届かなかったときだけ結果の返信に付く。
        // 続きの依頼もスレッドの親に返すよう、F4 の写し（src/followup.ts）を使う。
        // F8: 計画の修正の結果のコメントが計画のコメントなら、受付が紐づけの記録に足す（今の計画になる）。
        const item = resultItemFromRequest(
          request,
          finish,
          (r, comment) => receiver?.reportResult(r, comment),
        );
        resultItems.set(itemKey(item.channel.id, item.ts), item);
        void journal.working(request);
        limiter.start(worker, item);
        returner.watch(item).catch((error: unknown) => logger.log(`結果を見張れなかった: channel=${item.channel.id} ts=${item.ts}（${errorText(error)}）`));
      },
      refusal: (channel) => limiter.refusal(channel) ?? leftovers.refusal(channel),
      // F8: 承認が「計画が変わった」で `断った`（計画を読み直せずに `失敗した`）とき、依頼の記録から外す。
      finished: (request, state) => finish(request, state),
    });
    receiver = rx;

    // 7. Socket Mode でつなぐ。最初につながらなければ止まる。
    /** 受付の途中の依頼（止めるときに、課題を作り終えるのを待つ）。 */
    const accepting = new Set<Promise<unknown>>();
    const socket = new SocketMode({ http: deps.http, webSocket: deps.webSocket, clock: deps.clock, logger }, settings.appToken, (event) => {
      const handling = rx
        .handleMention(event)
        .catch((error: unknown) => logger.log(`依頼を受け付けられなかった: channel=${event.channel ?? "?"} ts=${event.ts}（${errorText(error)}）`));
      accepting.add(handling);
      void handling.finally(() => accepting.delete(handling));
    });
    /** 受付の途中の依頼が終わるのを、STOP_ACCEPT_WAIT_MS まで待つ。待ちきれなければログに残す。 */
    const waitAccepting = async (): Promise<void> => {
      if (accepting.size === 0) return;
      const done = Promise.allSettled([...accepting]).then(() => "済んだ" as const);
      if ((await Promise.race([done, deps.clock.sleep(STOP_ACCEPT_WAIT_MS).then(() => "時間切れ" as const)])) === "時間切れ") {
        logger.log(`受付の途中の依頼（${accepting.size} 件）を ${STOP_ACCEPT_WAIT_MS / 1000} 秒待っても終わらないので、待たずに止まる`);
      }
    };
    const connected = await socket.connect();
    if (connected !== "つながった") {
      socket.close();
      if (connected === "拒まれた") {
        err("SLACK_APP_TOKEN を Slack が受け付けないので止まった。Slack のアプリの画面でトークンを取り直して .env に書く。\n");
        await lock.release();
        return finishEarly(EXIT_FAILURE);
      }
      err("Slack につながらないので止まった（Socket Mode の接続ができない）。ネットワークがつながってから、もう一度 spin-slackbot start を走らせる。\n");
      await lock.release();
      return finishEarly(EXIT_UNREACHABLE);
    }

    // 8. 起動の知らせ。
    running = true;
    out(`slackbot: Slack につながり、依頼を待っている（チャンネル ${settings.channels.length} 個・時間の上限 ${settings.limitMinutes} 分）。止めるときは Ctrl-C。\n`);
    for (const r of notStopped) {
      out(
        `前の bot の Claude Code の実行（claude -p）を止められなかった: 作業フォルダ ${r.workdir}${r.channel !== "" ? `（チャンネル ${r.channel}）` : ""}。` +
          "止まるまで、そのチャンネルの依頼を「前の実行が止まっていない」で断る。PC に残った実行を手で止める。\n",
      );
    }

    // 9. 止めるシグナルを待つ。
    const code = await new Promise<number>((resolve) => {
      let stopping = false;
      const unsubscribe = deps.signals((signal) => {
        if (stopping) {
          logger.log(`2 回目の ${signal} を受けたので、待たずに終わる`);
          deps.exit(EXIT_FAILURE);
          return;
        }
        stopping = true;
        logger.log(`${signal} を受けたので止める`);
        void (async () => {
          try {
            socket.close();
            // 受付の状態を先に `打ち切った` にする（同期の部分）。その後で実行を止める——止まった claude -p の失敗を F2 が書かない。
            // 待つ期限（止まりはじめた単調時計の読み＋上限。待つ sleep と同じ時計）を渡す: その時刻かそれより後に課題が立った依頼は待たない（F7-25）。
            const waitUntil = monotonicNow(deps.clock) + STOP_ACCEPT_WAIT_MS;
            const aborting = journal.stop((request) => rx.finish(request, "打ち切った"), waitUntil);
            const killing = leftovers.stopAll();
            // 受付の途中の依頼: 止まりはじめた後に課題が立てば、依頼の記録が `打ち切った` で残す（その書き込みまで待つ）。
            const accepted = waitAccepting();
            await aborting;
            await killing;
            await accepted;
            // 待ち終えた: この後に課題が立った依頼は待たない（記録に残さず書かない）。書き込みより前に閉じる。
            journal.stopWaiting();
            // 待つ間に課題が立って打ち切った依頼に、止まる前にスレッドと課題へ「打ち切った」を書く（書けなければ次の起動で）。
            await journal.flushAborted();
          } catch (error) {
            logger.log(`止める途中で誤りがあった（${errorText(error)}）`);
          }
          await lock.release();
          unsubscribe();
          logger.log("止まった");
          resolve(0);
        })();
      });
    });
    deps.exit(code);
    return code;
  } catch (error) {
    err(`起動の途中で止まった: ${errorText(error)}\n`);
    return EXIT_FAILURE;
  } finally {
    if (!running) await lock.release();
  }
}

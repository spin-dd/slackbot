// F7 原則のテスト（docs/v1/spec/request.md の「F7 原則のテスト」と「共通」の「依頼の状態」・scope.md の P-1）。
// Slack・GitHub は偽物の口で差し替える。bot の停止と起動し直しは、記録（RequestJournal）を同じ記録のファイルで開き直して再現する。
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REPLIES, Receiver, type AcceptSettings, type AcceptedRequest, type MentionEvent } from "../src/accept.js";
import { createClaude, createGitHub, type Deps, type ProcessRunner, type RunOptions, type RunResult } from "../src/deps.js";
import {
  RequestJournal,
  abortedIssueText,
  abortedReply,
  createJournalFile,
  journalPath,
  type JournalFile,
} from "../src/journal.js";
import { REDACTED, redact, redactingLogger, secretValues } from "../src/redact.js";
import { Worker, workItemFromAccepted } from "../src/work.js";
import { FakeClock, FakeSlack } from "./fakes.js";

const START = new Date(1700000000123);
const TS_A = "1700000100.000100";
const TS_B = "1700000100.000200";

const SETTINGS: AcceptSettings = {
  botUserId: "UBOT",
  allowedUsers: ["U1"],
  channels: [
    { id: "C0A", repo: "o/a", mode: "local", workdir: "/Users/someone/work/a" },
    { id: "C0B", repo: "o/b", mode: "local", workdir: "/Users/someone/work/b" },
  ],
};

interface GhCall {
  args: readonly string[];
  options: RunOptions | undefined;
}

/** gh の偽物。課題の作成は成功させ、課題へのコメントは commentOk が true のときだけ成功させる。 */
class GhRunner implements ProcessRunner {
  readonly calls: GhCall[] = [];
  commentOk = true;
  createResult: ((call: GhCall) => RunResult) | undefined;
  private n = 0;
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    assert.equal(command, "gh");
    const call = { args: [...args], options };
    this.calls.push(call);
    if (args[0] === "issue" && args[1] === "create") {
      if (this.createResult) return this.createResult(call);
      this.n += 1;
      const repo = args[args.indexOf("--repo") + 1];
      return { code: 0, stdout: `https://github.com/${repo}/issues/${this.n}\n`, stderr: "" };
    }
    if (args[0] === "issue" && args[1] === "comment") {
      return this.commentOk ? { code: 0, stdout: "", stderr: "" } : { code: 1, stdout: "", stderr: "HTTP 502: Bad Gateway" };
    }
    throw new Error(`偽の gh: 知らない呼び出し ${args.join(" ")}`);
  }
  /** 課題（repo と番号）へのコメントの呼び出し。 */
  comments(): { repo: string; number: string; body: string }[] {
    return this.calls
      .filter((c) => c.args[0] === "issue" && c.args[1] === "comment")
      .map((c) => ({ repo: c.args[c.args.indexOf("--repo") + 1] ?? "", number: c.args[2] ?? "", body: c.options?.input ?? "" }));
  }
}

/** 記録のファイルの偽物（メモリ）。止めて起動し直しても同じ中身が残る（PC のディスクにあたる）。 */
class MemoryFile implements JournalFile {
  text: string | undefined;
  async read() {
    return this.text;
  }
  async write(text: string) {
    this.text = text;
  }
}

function newBot() {
  const gh = new GhRunner();
  const slack = new FakeSlack();
  const deps: Deps = { clock: new FakeClock(new Date(START.getTime() + 1000)), proc: gh, slack, github: createGitHub(gh), claude: createClaude(gh) };
  const logs: string[] = [];
  const logger = { log: (line: string) => logs.push(line) };
  return { gh, slack, deps, logs, logger };
}

/** 1 回目の起動: 受付（F1）と記録をつなぎ、依頼を受け付けて `対応中` にする。 */
async function firstRun(file: MemoryFile, mentions: MentionEvent[]) {
  const bot = newBot();
  const journal = await RequestJournal.open(bot.deps, file, bot.logger);
  await journal.recover();
  const receiver = new Receiver(bot.deps, SETTINGS, START, bot.logger, {
    startWork: (r: AcceptedRequest) => journal.working(r),
  });
  for (const m of mentions) assert.equal(await receiver.handleMention(m), "課題を立てた");
  return { ...bot, journal, receiver };
}

/** 次の起動: 同じ記録のファイルで開き直して、依頼を受け付ける前に打ち切りを書く。 */
async function nextRun(file: MemoryFile, prepare?: (bot: ReturnType<typeof newBot>) => void) {
  const bot = newBot();
  prepare?.(bot);
  const journal = await RequestJournal.open(bot.deps, file, bot.logger);
  await journal.recover();
  return { ...bot, journal };
}

function mention(channel: string, ts: string): MentionEvent {
  return { channel, user: "U1", text: "<@UBOT> README を直して", ts };
}

function abortedPosts(slack: FakeSlack, channel: string, ts: string) {
  return slack.posted.filter((p) => p.channel === channel && p.threadTs === ts && p.text.startsWith("打ち切りました。"));
}

// ---- P-1: 秘密を出さない ----

test("F7-1: 課題の作成がトークンの誤りで失敗しても、スレッドの返信と課題に、トークン・環境変数の値・PC のパスが出ない", async () => {
  const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const envValue = "env-secret-value-42";
  const home = "/Users/someone";
  const bot = newBot();
  bot.gh.createResult = () => ({
    code: 1,
    stdout: "",
    stderr: `HTTP 401: Bad credentials (token ${token}) GH_TOKEN=${envValue} config ${home}/.config/gh/hosts.yml`,
  });
  const receiver = new Receiver(bot.deps, SETTINGS, START, bot.logger, { startWork: () => {} });
  assert.equal(await receiver.handleMention(mention("C0A", TS_A)), "課題を作れなかった");
  // スレッドの返信
  assert.deepEqual(
    bot.slack.posted.map((p) => p.text),
    [REPLIES.createFailed],
  );
  for (const p of bot.slack.posted) {
    for (const secret of [token, envValue, home, "/Users/someone/work/a"]) assert.ok(!p.text.includes(secret), `返信に ${secret} が出た: ${p.text}`);
  }
  // 課題（作ろうとした課題の題と本文）
  assert.equal(bot.gh.calls.length, 1);
  const create = bot.gh.calls[0]!;
  const issueText = `${create.args.join(" ")}\n${create.options?.input ?? ""}`;
  for (const secret of [token, envValue, home]) assert.ok(!issueText.includes(secret), `課題に ${secret} が出た: ${issueText}`);
});

test("F7-1: 伏せる部品を通したログには、gh が誤りの文に出したトークンの値が出ない（パスは残す）", async () => {
  const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bot = newBot();
  bot.gh.createResult = () => ({ code: 1, stdout: "", stderr: `HTTP 401: Bad credentials (token ${token}) in /Users/someone/.config/gh` });
  const logger = redactingLogger(bot.logger, secretValues({ GH_TOKEN: token }));
  const receiver = new Receiver(bot.deps, SETTINGS, START, logger, { startWork: () => {} });
  assert.equal(await receiver.handleMention(mention("C0A", TS_A)), "課題を作れなかった");
  const all = bot.logs.join("\n");
  assert.ok(!all.includes(token), all);
  assert.ok(all.includes(REDACTED), all);
  assert.ok(all.includes("/Users/someone/.config/gh"), all); // ログにはパスを書いてよい
  // 陽性対照: 伏せる部品を通さないログには、同じ誤りでトークンが出る（このテストの入力がトークンを運んでいる）
  const raw = newBot();
  raw.gh.createResult = bot.gh.createResult;
  const rawReceiver = new Receiver(raw.deps, SETTINGS, START, raw.logger, { startWork: () => {} });
  await rawReceiver.handleMention(mention("C0A", TS_A));
  assert.ok(raw.logs.join("\n").includes(token));
});

test("F7-2: 作業フォルダの読み込みに失敗すると、スレッドの返信（と課題）に作業フォルダのパスが出ず、ログには理由が残る", async () => {
  const workdir = "/Users/someone/work/b";
  const bot = newBot();
  // 作業フォルダが読めないので claude を起こせない（node の spawn は cwd が無いと ENOENT で reject する）
  const proc: ProcessRunner = {
    async run(command, args, options) {
      if (command === "claude") throw new Error(`spawn claude ENOENT (cwd ${options?.cwd ?? "?"}: no such file or directory)`);
      return bot.gh.run(command, args, options);
    },
  };
  const deps: Deps = { ...bot.deps, proc, github: createGitHub(proc), claude: createClaude(proc) };
  const worker = new Worker(deps, bot.logger);
  const receiver = new Receiver(deps, SETTINGS, START, bot.logger, {
    startWork: async (r) => {
      await worker.start(workItemFromAccepted(r, (req, state) => receiver.finish(req, state)));
    },
  });
  assert.equal(await receiver.handleMention(mention("C0B", TS_B)), "課題を立てた");
  assert.equal(receiver.requests()[0]!.state, "失敗した");
  assert.ok(bot.slack.posted.length >= 2, "課題を作った知らせと失敗が返る");
  for (const p of bot.slack.posted) assert.ok(!p.text.includes(workdir) && !p.text.includes("/Users/someone"), `返信にパスが出た: ${p.text}`);
  for (const c of bot.gh.comments()) assert.ok(!c.body.includes("/Users/someone"), `課題にパスが出た: ${c.body}`);
  assert.ok(bot.gh.comments().length === 1, "課題にも失敗が書かれる");
  assert.ok(bot.logs.some((l) => l.includes("ENOENT") && l.includes(workdir)), bot.logs.join("\n")); // ログには理由（パスを含めてよい）
});

test("伏せる: 値が重なるときは長い値から置き換え、短い値の置き換えで長い値の一部が残らない", () => {
  const long = "/Users/someone/work/a";
  const short = "/Users/someone";
  assert.equal(redact(`cd ${long} && ls ${short}`, [short, long]), `cd ${REDACTED} && ls ${REDACTED}`);
  assert.equal(redact("abc", []), "abc");
  assert.equal(redact("abc", [""]), "abc");
  assert.equal(redact("a.b a+b", ["a.b"]), `${REDACTED} a+b`); // 正規表現の記号をそのままの文字として扱う
});

test("伏せる: 字が a・b だけの短い文と値の全部の組で、置き換えた後にどの値も残らない", () => {
  const words = (max: number): string[] => {
    const out = [""];
    for (let len = 1; len <= max; len += 1) {
      for (let i = 0; i < 1 << len; i += 1) out.push([...Array(len)].map((_, k) => ((i >> k) & 1 ? "b" : "a")).join(""));
    }
    return out;
  };
  const texts = words(6);
  const values = words(3).filter((w) => w !== "");
  let checked = 0;
  for (const text of texts) {
    for (const v1 of values) {
      for (const v2 of values) {
        const out = redact(text, [v1, v2]);
        // 置き換え先の文字（a・b を含まない）を除いた残りの a・b の並びに、値が出ない
        for (const piece of out.split(REDACTED)) {
          assert.ok(!piece.includes(v1) && !piece.includes(v2), `${text} / [${v1}, ${v2}] → ${out}`);
        }
        checked += 1;
      }
    }
  }
  assert.ok(checked > 10000);
});

test("伏せる: トークンと鍵の名前の値だけを集め、空の値は集めない", () => {
  const values = secretValues({ SLACK_BOT_TOKEN: "xoxb-1", SLACK_APP_TOKEN: "", TIME_LIMIT_MINUTES: "30" }, { GITHUB_TOKEN: "ghp_2", HOME: "/Users/x" });
  assert.deepEqual(values.sort(), ["ghp_2", "xoxb-1"]);
});

// ---- 共通「依頼の状態」: bot が止まったときの打ち切り ----

test("F7-5: チャンネル A の依頼 1 と B の依頼 2 が対応中に bot を止めて起動し直すと、2 つのスレッドと課題に「打ち切った」が 1 回ずつ書かれる", async () => {
  const file = new MemoryFile();
  const run1 = await firstRun(file, [mention("C0A", TS_A), mention("C0B", TS_B)]);
  assert.deepEqual(
    run1.receiver.requests().map((r) => r.state),
    ["対応中", "対応中"],
  );
  await run1.journal.stop(); // Ctrl-C で止める
  const run2 = await nextRun(file); // もう一度起動する
  const posted = [...run1.slack.posted, ...run2.slack.posted];
  const both = { posted } as unknown as FakeSlack;
  assert.equal(abortedPosts(both, "C0A", TS_A).length, 1);
  assert.equal(abortedPosts(both, "C0B", TS_B).length, 1);
  assert.equal(abortedPosts(both, "C0A", TS_A)[0]!.text, abortedReply(1, "https://github.com/o/a/issues/1"));
  const comments = [...run1.gh.comments(), ...run2.gh.comments()];
  assert.deepEqual(
    comments.map((c) => `${c.repo}#${c.number}`).sort(),
    ["o/a#1", "o/b#2"],
  );
  assert.ok(comments.every((c) => c.body === abortedIssueText(Number(c.number))));
  assert.ok(comments.every((c) => !c.body.includes("https://")), "課題にはリンクを書かない");
  assert.deepEqual(run2.journal.entries(), []);
});

test("F7-6: 依頼 1 が対応中・止まるときに GitHub が応えないと、GitHub が応えるようになってから起動した後に、課題に「打ち切った」が 1 回書かれる", async () => {
  const file = new MemoryFile();
  const run1 = await firstRun(file, [mention("C0A", TS_A)]);
  run1.gh.commentOk = false; // 止まるときに GitHub が応えない
  await run1.journal.stop();
  assert.equal(abortedPosts(run1.slack, "C0A", TS_A).length, 1, "スレッドには止まるときに書く");
  assert.equal(run1.gh.comments().length, 1, "止まるときに 1 回試した");
  const run2 = await nextRun(file); // GitHub が応えるようになってから起動する
  assert.equal(run2.gh.comments().length, 1);
  assert.deepEqual(run2.gh.comments()[0], { repo: "o/a", number: "1", body: abortedIssueText(1) });
  assert.equal(abortedPosts(run2.slack, "C0A", TS_A).length, 0, "スレッドには書き直さない");
  // 書けたのは起動した後の 1 回だけ（止まるときの 1 回は失敗）
  assert.deepEqual(run2.journal.entries(), []);
});

test("F7-7: 止まるときも次の起動のときも GitHub が応えないと、課題に書けなかったことがログに残り、その後は書き直さない", async () => {
  const file = new MemoryFile();
  const run1 = await firstRun(file, [mention("C0A", TS_A)]);
  run1.gh.commentOk = false;
  await run1.journal.stop();
  const run2 = await nextRun(file, (bot) => {
    bot.gh.commentOk = false; // 次の起動のときも応えない
  });
  assert.equal(run2.gh.comments().length, 1, "起動したときに 1 回だけ試す");
  assert.ok(
    run2.logs.some((l) => l.includes("課題に書けなかった") && l.includes("もう書き直さない") && l.includes("o/a") && l.includes("#1")),
    run2.logs.join("\n"),
  );
  assert.deepEqual(run2.journal.entries(), []);
  // その後の起動（GitHub が応えるようになっても）では書き直さない
  const run3 = await nextRun(file);
  assert.equal(run3.gh.comments().length, 0);
  assert.equal(run3.slack.posted.length, 0);
});

test("F7-8: 依頼 1 が対応中に PC の電源を切り（bot は何も書けない）、電源を入れて起動すると、スレッドと課題に「打ち切った」が 1 回ずつ書かれる", async () => {
  const file = new MemoryFile();
  const run1 = await firstRun(file, [mention("C0A", TS_A)]);
  // 電源を切る: stop を呼ばない（何も書けずに止まる）
  assert.equal(abortedPosts(run1.slack, "C0A", TS_A).length, 0);
  assert.equal(run1.gh.comments().length, 0);
  const run2 = await nextRun(file);
  assert.equal(abortedPosts(run2.slack, "C0A", TS_A).length, 1);
  assert.deepEqual(run2.gh.comments(), [{ repo: "o/a", number: "1", body: abortedIssueText(1) }]);
  const run3 = await nextRun(file);
  assert.equal(run3.slack.posted.length + run3.gh.comments().length, 0, "もう一度起動しても書き直さない");
});

test("依頼の状態: 止まる前に終わりの状態に入った依頼は、止まっても「打ち切った」に書き換えない（スレッドにも課題にも書かない）", async () => {
  for (const state of ["結果を返した", "失敗した", "打ち切った"] as const) {
    const file = new MemoryFile();
    const run1 = await firstRun(file, [mention("C0A", TS_A)]);
    const request = run1.receiver.requests()[0]!;
    run1.receiver.finish(request, state);
    await run1.journal.finished(request, state);
    await run1.journal.stop();
    const run2 = await nextRun(file);
    assert.equal(abortedPosts(run1.slack, "C0A", TS_A).length + abortedPosts(run2.slack, "C0A", TS_A).length, 0, state);
    assert.equal(run1.gh.comments().length + run2.gh.comments().length, 0, state);
  }
});

test("依頼の状態: 止まるときと次の起動のときの書けた・書けないの全部の組で、書き先ごとに「打ち切った」は 1 回以下で、どちらかで書けたなら 1 回だけ書かれ、3 回目の起動では何も書かない", async () => {
  const outcomes = [true, false];
  for (const stopSlack of outcomes)
    for (const stopGh of outcomes)
      for (const startSlack of outcomes)
        for (const startGh of outcomes)
          for (const stopCalled of outcomes) {
            const label = JSON.stringify({ stopSlack, stopGh, startSlack, startGh, stopCalled });
            const file = new MemoryFile();
            const run1 = await firstRun(file, [mention("C0A", TS_A)]);
            run1.slack.failPost = () => !stopSlack;
            run1.gh.commentOk = stopGh;
            if (stopCalled) await run1.journal.stop();
            const run2 = await nextRun(file, (bot) => {
              bot.slack.failPost = () => !startSlack;
              bot.gh.commentOk = startGh;
            });
            const run3 = await nextRun(file);
            const threadWrites = abortedPosts(run1.slack, "C0A", TS_A).length + abortedPosts(run2.slack, "C0A", TS_A).length;
            const okComments = (stopCalled && stopGh ? 1 : 0) + (run2.gh.comments().length > 0 && startGh ? 1 : 0);
            const threadExpected = (stopCalled && stopSlack) || startSlack ? 1 : 0;
            const issueExpected = (stopCalled && stopGh) || startGh ? 1 : 0;
            assert.equal(threadWrites, threadExpected, `スレッド ${label}`);
            assert.equal(okComments, issueExpected, `課題 ${label}`);
            // 止まるときに書けた先は、起動したときに試さない
            if (stopCalled && stopGh) assert.equal(run2.gh.comments().length, 0, `課題を書き直した ${label}`);
            if (stopCalled && stopSlack) assert.equal(run2.slack.failed.length + abortedPosts(run2.slack, "C0A", TS_A).length, 0, `スレッドを書き直した ${label}`);
            assert.equal(run3.slack.posted.length + run3.slack.failed.length + run3.gh.comments().length, 0, `3 回目の起動で書いた ${label}`);
            assert.deepEqual(run2.journal.entries(), [], label);
          }
});

// ---- 記録のファイル ----

test("依頼の記録: 記録のファイルは設定のフォルダの中に置き、開き直すと同じ中身が読める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slackbot-journal-"));
  try {
    const configDir = join(dir, ".config", "slackbot");
    const path = journalPath(configDir);
    assert.equal(path, join(configDir, "requests.json"));
    const file = createJournalFile(path);
    assert.equal(await file.read(), undefined);
    const bot = newBot();
    const journal = await RequestJournal.open(bot.deps, file, bot.logger);
    const receiver = new Receiver(bot.deps, SETTINGS, START, bot.logger, { startWork: (r) => journal.working(r) });
    await receiver.handleMention(mention("C0B", TS_B));
    assert.deepEqual(readdirSync(configDir), ["requests.json"]);
    assert.equal(statSync(path).mode & 0o077, 0, "ほかの人が読めない");
    const reopened = await RequestJournal.open(newBot().deps, createJournalFile(path), bot.logger);
    assert.deepEqual(reopened.entries(), [
      { channel: "C0B", ts: TS_B, repo: "o/b", issue: { number: 1, url: "https://github.com/o/b/issues/1" }, state: "対応中" },
    ]);
    assert.ok(JSON.parse(readFileSync(path, "utf8")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("依頼の記録: 記録のファイルが読めない形なら、ログに残して空の記録で始める", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slackbot-journal-"));
  try {
    const path = journalPath(dir);
    for (const broken of ["{ not json", JSON.stringify({ a: 1 }), JSON.stringify([{ channel: "C0A" }])]) {
      writeFileSync(path, broken);
      const bot = newBot();
      const journal = await RequestJournal.open(bot.deps, createJournalFile(path), bot.logger);
      assert.deepEqual(journal.entries(), []);
      assert.ok(bot.logs.some((l) => l.includes("空の記録で始める")), bot.logs.join("\n"));
      await journal.recover();
      assert.equal(bot.slack.posted.length + bot.gh.calls.length, 0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

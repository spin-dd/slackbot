// テストが渡す偽物の口。本物（src/real.ts）を作らずに、機能のコードを走らせる。
import type { Clock, Deps, ProcessRunner, RunOptions, RunResult, SlackClient, SlackMessage, SlackPost } from "../src/deps.js";
import { createClaude, createGitHub } from "../src/deps.js";

export interface RecordedRun {
  command: string;
  args: readonly string[];
  options: RunOptions | undefined;
}

export class FakeProcessRunner implements ProcessRunner {
  readonly calls: RecordedRun[] = [];
  constructor(private readonly respond: (call: RecordedRun) => RunResult = () => ({ code: 0, stdout: "", stderr: "" })) {}
  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    const call = { command, args: [...args], options };
    this.calls.push(call);
    return this.respond(call);
  }
}

export class FakeClock implements Clock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current);
  }
  async sleep(ms: number): Promise<void> {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export class FakeSlack implements SlackClient {
  readonly posted: SlackMessage[] = [];
  /** 返信を失敗させる条件（既定は失敗させない）。失敗させた返信は posted に入れず、failed に入れる。 */
  failPost: (message: SlackMessage) => boolean = () => false;
  readonly failed: SlackMessage[] = [];
  async postMessage(message: SlackMessage): Promise<{ ts: string }> {
    if (this.failPost(message)) {
      this.failed.push(message);
      throw new Error("偽の Slack: 返信に失敗した");
    }
    this.posted.push(message);
    return { ts: String(this.posted.length) };
  }
  async permalink(channel: string, ts: string): Promise<string> {
    return `https://example.slack.com/archives/${channel}/p${ts.replace(".", "")}`;
  }
  /** users.info の応え（既定は bot のワークスペース T1 の正式メンバー）。投げれば、読めなかったことになる。 */
  user: (user: string) => Record<string, unknown> | Promise<Record<string, unknown>> = (user) => ({ id: user, team_id: "T1", deleted: false, is_bot: false, is_restricted: false, is_ultra_restricted: false });
  readonly userReads: string[] = [];
  async userInfo(user: string): Promise<Record<string, unknown>> {
    this.userReads.push(user);
    return this.user(user);
  }
  /** 親投稿の本文（チャンネルの ID の小文字・発言の時刻 → 本文）。無い発言は空の本文として読む（課題へのリンクの無い親投稿）。 */
  readonly messages = new Map<string, string>();
  /** 読むのを失敗させる条件（既定は失敗させない）。 */
  failRead: (channel: string, ts: string) => boolean = () => false;
  readonly reads: { channel: string; ts: string }[] = [];
  async readMessage(channel: string, ts: string): Promise<SlackPost> {
    this.reads.push({ channel, ts });
    if (this.failRead(channel, ts)) throw new Error("偽の Slack: 発言を読めなかった");
    return { text: this.messages.get(`${channel.toLowerCase()}:${ts}`) ?? "" };
  }
}

export function createFakeDeps(start = new Date("2026-01-01T00:00:00Z")): Deps & {
  proc: FakeProcessRunner;
  clock: FakeClock;
  slack: FakeSlack;
} {
  const proc = new FakeProcessRunner();
  return {
    clock: new FakeClock(start),
    proc,
    slack: new FakeSlack(),
    github: createGitHub(proc),
    claude: createClaude(proc),
  };
}

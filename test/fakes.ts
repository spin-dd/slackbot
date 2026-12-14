// テストが渡す偽物の口。本物（src/real.ts）を作らずに、機能のコードを走らせる。
import type { Clock, Deps, ProcessRunner, RunOptions, RunResult, SlackClient, SlackMessage } from "../src/deps.js";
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
  async postMessage(message: SlackMessage): Promise<{ ts: string }> {
    this.posted.push(message);
    return { ts: String(this.posted.length) };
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

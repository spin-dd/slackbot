// 課題ごとの git worktree（docs/v1/spec/request.md の「F9 同時の依頼」）。
// 作業フォルダの clone から、既定のブランチの最新で作り、続きの依頼では同じ worktree を使う。
// 削除した worktree を作り直すときは、削除した時点のブランチ（refs/slackbot/issue-N に記録）に、既定のブランチに無いコミットがあれば、そこから始める。
import { join } from "node:path";
import type { ChannelSetting, Logger } from "./accept.js";
import { CLAUDE_UNSET_ENV, type ProcessRunner, type RunResult } from "./deps.js";

/** worktree の置き場所。設定と秘密のフォルダ・作業フォルダの外に置く。 */
export function worktreesRoot(home: string): string {
  return join(home, ".local", "share", "slackbot", "worktrees");
}

const COMMON_DIR = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
/** worktree で動いた作業は clone の hook と設定を書き換えられるので、bot の権限では動かさない。 */
const NO_REPOSITORY_COMMANDS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
/** 応えない取得先で止まり続けないための git の指定。 */
const FETCH_LIMITS = ["-c", "http.lowSpeedLimit=1", "-c", "http.lowSpeedTime=60"];

export class Worktrees {
  /** clone ごとの git の操作の列。同じ clone の操作を同時に走らせない。 */
  private readonly lanes = new Map<string, Promise<unknown>>();

  constructor(
    private readonly proc: ProcessRunner,
    private readonly root: string,
    private readonly logger: Logger,
  ) {}

  pathOf(channel: ChannelSetting, issue: number): string {
    return join(this.root, channel.id.toLowerCase(), channel.repo.toLowerCase().replace("/", "__"), `issue-${issue}`);
  }

  /** 課題の worktree を用意する。作れなければ投げる。 */
  prepare(channel: ChannelSetting, issue: number): Promise<string> {
    return this.inLane(channel.workdir, async () => {
      const path = this.pathOf(channel, issue);
      const found = await this.git(path, COMMON_DIR);
      if (found.code === 0) {
        if (found.stdout.trim() !== (await this.must(channel.workdir, COMMON_DIR))) throw new Error(`${path} が作業フォルダ ${channel.workdir} の worktree でない`);
        return path;
      }
      await this.must(channel.workdir, ["worktree", "prune"]);
      const remoteHead = await this.must(channel.workdir, [...FETCH_LIMITS, "ls-remote", "--symref", "origin", "HEAD"]);
      const base = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(remoteHead)?.[1];
      if (base === undefined) throw new Error("origin の既定のブランチが分からない");
      const latest = `refs/remotes/origin/${base}`;
      await this.must(channel.workdir, [...FETCH_LIMITS, "fetch", "origin", `+refs/heads/${base}:${latest}`]);
      const branch = `slackbot/issue-${issue}`;
      const saved = await this.git(channel.workdir, ["symbolic-ref", "--quiet", "--short", savedRef(issue)]);
      for (const name of new Set([saved.code === 0 ? saved.stdout.trim() : branch, branch])) {
        const ref = `refs/heads/${name}`;
        if ((await this.git(channel.workdir, ["show-ref", "--verify", "--quiet", ref])).code !== 0) continue;
        if ((await this.must(channel.workdir, ["rev-list", "--max-count=1", ref, "--not", latest])) === "") continue;
        await this.must(channel.workdir, ["worktree", "add", path, name]);
        this.log(`worktree を作り直した: issue=#${issue} branch=${name} path=${path}`);
        return path;
      }
      await this.must(channel.workdir, ["worktree", "add", "--no-track", "-B", branch, path, latest]);
      this.log(`worktree を作った: issue=#${issue} base=${base} path=${path}`);
      return path;
    });
  }

  /** 未コミットの変更も push していないコミットも無ければ worktree を削除し、あれば残してログに書く。投げない。 */
  cleanup(channel: ChannelSetting, issue: number): Promise<void> {
    return this.inLane(channel.workdir, async () => {
      const path = this.pathOf(channel, issue);
      const keep = (why: string) => this.log(`worktree を残した（${why}）: issue=#${issue} path=${path}`);
      try {
        if ((await this.must(path, ["status", "--porcelain"])) !== "") return keep("未コミットの変更がある");
        if ((await this.must(path, ["rev-list", "--max-count=1", "HEAD", "--not", "--remotes=origin"])) !== "") return keep("push していないコミットがある");
        const head = await this.git(path, ["symbolic-ref", "--quiet", "HEAD"]);
        if (head.code === 0) await this.must(channel.workdir, ["symbolic-ref", savedRef(issue), head.stdout.trim()]);
        await this.must(channel.workdir, ["worktree", "remove", path]);
        this.log(`worktree を削除した: issue=#${issue} path=${path}`);
      } catch (error) {
        keep(error instanceof Error ? error.message : String(error));
      }
    });
  }

  /** このチャンネルの残った worktree を後始末する（起動したとき）。inUse の課題には触れない。投げない。 */
  async sweep(channel: ChannelSetting, inUse: (issue: number) => boolean): Promise<void> {
    const listed = await this.inLane(channel.workdir, () => this.git(channel.workdir, ["worktree", "list", "--porcelain", "-z"])).catch(() => undefined);
    if (listed?.code !== 0) return this.log(`残った worktree を調べられない: channel=${channel.id} workdir=${channel.workdir}`);
    // git は実体のパスを返すので、置き場所の下の部分だけで比べる。
    const tail = (path: string) => path.split(/[\\/]/).slice(-3).join("/").toLowerCase();
    for (const [, path = "", number] of listed.stdout.matchAll(/(?:^|\0)worktree ([^\0]*[\\/]issue-(\d+))(?=\0)/g)) {
      const issue = Number(number);
      if (tail(path) === tail(this.pathOf(channel, issue)) && !inUse(issue)) await this.cleanup(channel, issue);
    }
  }

  private log(line: string): void {
    this.logger.log(`worktree: ${line}`);
  }

  private inLane<T>(workdir: string, work: () => Promise<T>): Promise<T> {
    const result = (this.lanes.get(workdir) ?? Promise.resolve()).then(work);
    this.lanes.set(workdir, result.catch(() => undefined));
    return result;
  }

  private git(dir: string, args: readonly string[]): Promise<RunResult> {
    return this.proc.run("git", ["-C", dir, ...NO_REPOSITORY_COMMANDS, ...args], { unsetEnv: CLAUDE_UNSET_ENV, setEnv: { GIT_TERMINAL_PROMPT: "0" } });
  }

  private async must(dir: string, args: readonly string[]): Promise<string> {
    const result = await this.git(dir, args);
    if (result.code !== 0) throw new Error(`git ${args.find((a) => /^[a-z]/.test(a) && !a.includes("=")) ?? ""} が ${result.code} で終わった（${result.stderr.trim().replace(/\s*\r?\n\s*/g, " / ")}）`);
    return result.stdout.trim();
  }
}

function savedRef(issue: number): string {
  return `refs/slackbot/issue-${issue}`;
}

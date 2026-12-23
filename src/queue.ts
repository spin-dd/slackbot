// 同時の依頼と順番待ち（docs/v1/spec/request.md の「F9 同時の依頼」）。API 接続モードの local のチャンネルだけで使う。
// 枠は、受け付けた順に、bot 全体で maxParallel 件・1 人 1 件まで配る。同じ課題の依頼は受け付けた順に 1 件ずつ動かす。
import { TERMINAL_STATES, type AcceptedRequest } from "./accept.js";

/** channels.yml の max_parallel を省いたときの、同時に動かす数。 */
export const DEFAULT_MAX_PARALLEL = 3;
/** 1 人の順番待ちの上限。 */
export const MAX_WAITING_PER_USER = 3;

interface Entry {
  readonly request: AcceptedRequest;
  /** 受け付けた順の番号。 */
  readonly order: number;
  /** 枠を持っている（課題を書いている途中か、作業している）。 */
  slot: boolean;
  /** 作業の後始末が済むまで、依頼が終わりの状態でも枠を持つ（前の実行を止められないときは持たない）。 */
  held: boolean;
  wake?: (turn: boolean) => void;
}

export interface QueueOptions {
  readonly maxParallel: number;
  /** その課題に、止まっていない前の実行があるか。 */
  blocked(request: AcceptedRequest): boolean;
  /** blocked で待つ依頼があるとき、確かめ直すまで待つ。 */
  waitUnblocked(): Promise<void>;
}

const userOf = (request: AcceptedRequest) => request.user.toLowerCase();

function issueKeyOf(request: AcceptedRequest): string | undefined {
  return request.issue === undefined ? undefined : `${request.channel.repo.toLowerCase()}#${request.issue.number}`;
}

export class RequestQueue {
  private readonly entries: Entry[] = [];
  private entered = 0;
  private closed = false;
  private rechecking = false;

  constructor(private readonly options: QueueOptions) {}

  /** 1 人の順番待ちが上限に達していて、もう 1 件を待たせられないか。 */
  isFull(user: string): boolean {
    this.pump();
    const mine = this.entries.filter((e) => userOf(e.request) === user.toLowerCase());
    return mine.filter((e) => !e.slot).length >= MAX_WAITING_PER_USER;
  }

  /** 受け付けた依頼を列の最後に足す。await を挟まない（受け付けた順を保つ）。 */
  enter(request: AcceptedRequest): void {
    this.entries.push({ request, order: this.entered++, slot: false, held: false });
    this.pump();
  }

  /** 列から外す（報告スレッドでないと分かった仮の依頼）。 */
  leave(request: AcceptedRequest): void {
    const i = this.entries.findIndex((e) => e.request === request);
    if (i < 0) return;
    const [entry] = this.entries.splice(i, 1);
    entry?.wake?.(false);
    this.pump();
  }

  /** 先に受け付けて、まだ終わっていない依頼の数。すぐに始められるなら undefined。 */
  ahead(request: AcceptedRequest): number | undefined {
    this.pump();
    const i = this.entries.findIndex((e) => e.request === request);
    const entry = this.entries[i];
    return entry === undefined || entry.slot ? undefined : i;
  }

  /** 受け付けた順の番号（記録に残し、起動し直した後の順に使う）。 */
  orderOf(request: AcceptedRequest): number {
    return this.entries.find((e) => e.request === request)?.order ?? this.entered;
  }

  /** 順番が来るまで待つ。止まるとき・依頼が先に終わったときは false。 */
  turn(request: AcceptedRequest): Promise<boolean> {
    const entry = this.entries.find((e) => e.request === request);
    if (entry === undefined || this.closed) return Promise.resolve(false);
    const waiting = new Promise<boolean>((resolve) => (entry.wake = resolve));
    this.pump();
    return waiting;
  }

  /** 作業の枠をまだ持っているか。持っていなければ、同じ課題の次の依頼が worktree を使っていることがある。 */
  holds(request: AcceptedRequest): boolean {
    this.pump();
    return this.entries.some((e) => e.request === request && e.held);
  }

  /** 作業を始める。返した関数を後始末の後に呼ぶまで、枠と課題を空けない。 */
  hold(request: AcceptedRequest): () => void {
    const entry = this.entries.find((e) => e.request === request);
    if (entry !== undefined) entry.slot = entry.held = true;
    return () => {
      if (entry !== undefined) entry.held = false;
      this.pump();
    };
  }

  /** bot が止まる: 待っている依頼を起こさずに返す。 */
  close(): void {
    this.closed = true;
    for (const e of this.entries) e.wake?.(false);
  }

  /** 終わった依頼を外し、空いた枠を受け付けた順に配る。 */
  pump(): void {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const e = this.entries[i]!;
      if (!TERMINAL_STATES.has(e.request.state) || (e.held && !this.options.blocked(e.request))) continue;
      this.entries.splice(i, 1);
      e.wake?.(false);
    }
    if (this.closed) return;
    const issues = new Set<string>();
    let blocked = false;
    for (const e of this.entries) {
      const issue = issueKeyOf(e.request);
      const behind = issue !== undefined && issues.has(issue);
      if (issue !== undefined) issues.add(issue);
      const stuck = !e.held && this.options.blocked(e.request);
      blocked ||= stuck;
      // 枠を先に取った後で、同じ課題の先の依頼が分かることがある（報告スレッドの最初の指示）。
      if ((behind || stuck) && !e.held) e.slot = false;
      if (e.slot || behind || stuck) continue;
      const running = this.entries.filter((x) => x.slot);
      if (running.length >= this.options.maxParallel || running.some((x) => userOf(x.request) === userOf(e.request))) continue;
      e.slot = true;
    }
    for (const e of this.entries) {
      if (!e.slot || e.wake === undefined) continue;
      const wake = e.wake;
      delete e.wake;
      wake(true);
    }
    if (blocked) this.recheck();
  }

  private recheck(): void {
    if (this.rechecking) return;
    this.rechecking = true;
    void this.options.waitUnblocked().then(() => {
      this.rechecking = false;
      this.pump();
    });
  }
}

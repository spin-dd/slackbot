// 書き込みの承認（#276）。参照用の Routine が書いた登録案を保存し、Slack で承認された操作だけを、書き込み用の Routine に渡せるようにする。
import type { Clock, StateStorage } from "./deps.js";
import { SUMMARY_MARK } from "./text.js";

/** 結果のコメントの中で、承認が必要な操作の始まりを示す行。 */
export const PROPOSAL_MARK = "### 承認が必要な操作";
/** 操作の表示の長さの上限。Slack の markdown_text（12,000 字）に全文を表示できる長さにする。 */
export const PROPOSAL_LIMIT = 10_000;
export const OPERATIONS_LIMIT = 10;
export const APPROVAL_VALID_MS = 24 * 60 * 60 * 1000;

/** 承認を受けて実行する、コネクタの tool の呼び出し 1 回。 */
export interface Operation {
  tool: string;
  input: Record<string, unknown>;
}

export type Proposal = { kind: "proposal"; operations: Operation[] } | { kind: "none" } | { kind: "invalid" };
export type ApprovalResult = { kind: "approved"; operations: Operation[] } | { kind: "not-approver" } | { kind: "not-current" };

interface PendingProposal {
  code: string;
  operations: Operation[];
  proposedAt: number;
}

const PENDING_PREFIX = "proposal:";

const CONNECTOR_TOOL = /^mcp__[A-Za-z0-9_-]+$/;

function readOperation(value: unknown): Operation | undefined {
  if (typeof value !== "object" || value === null || Object.keys(value).length !== 2) return undefined;
  const { tool, input } = value as Record<string, unknown>;
  if (typeof tool !== "string" || !CONNECTOR_TOOL.test(tool)) return undefined;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  return { tool, input: input as Record<string, unknown> };
}

function readOperations(json: string): Operation[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > OPERATIONS_LIMIT) return undefined;
  const operations = parsed.map(readOperation).filter((o) => o !== undefined);
  return operations.length === parsed.length ? operations : undefined;
}

/** 結果のコメントから登録案を取り出す。案は目印の次の行から要約の目印の前までにある、1 つの json のコードブロック。 */
export function readProposal(body: string): Proposal {
  const lines = body.split(/\r\n|\n|\r/);
  const start = lines.findIndex((line) => line.trim() === PROPOSAL_MARK);
  if (start < 0) return { kind: "none" };
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.trim() === SUMMARY_MARK);
  const section = (end < 0 ? rest : rest.slice(0, end)).join("\n");
  const json = /^\s*```json\n([\s\S]*?)\n```\s*$/.exec(section)?.[1];
  const operations = json === undefined ? undefined : readOperations(json);
  if (operations === undefined || operationsText(operations).length > PROPOSAL_LIMIT) return { kind: "invalid" };
  return { kind: "proposal", operations };
}

function escapeHidden(json: string): string {
  return json.replace(/[`<>&\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (c) => Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));
}

/** 承認する人に表示する、操作の全文。 */
export function operationsText(operations: readonly Operation[]): string {
  return operations.map(({ tool, input }, i) => `${i + 1}. ${tool}\n\`\`\`\n${escapeHidden(JSON.stringify(input, null, 2))}\n\`\`\``).join("\n");
}

/** 指示が「承認 <番号>」だけなら番号を返す。 */
export function parseApproval(text: string): string | undefined {
  return /^\s*承認\s+([0-9a-f]{6})[\s。.]*$/i.exec(text.normalize("NFKC"))?.[1]?.toLowerCase();
}

/** 番号の無い「承認」「承認します」か。続きの依頼として扱わず、番号の書き方を返す。 */
export function isApprovalWithoutCode(text: string): boolean {
  return /^\s*承認(します|する)?[\s。.]*$/.test(text.normalize("NFKC"));
}

function newCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** スレッドごとに 1 件の登録案を保存し、承認できる人の 1 回の承認で取り出す。 */
export class ApprovalDesk {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly approvers: ReadonlySet<string>;

  constructor(
    private readonly storage: StateStorage,
    private readonly clock: Clock,
    approvers: readonly string[],
  ) {
    this.approvers = new Set(approvers.map((id) => id.toLowerCase()));
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** 登録案を保存して承認の番号を返す。前の案は無効になる。承認できる人がいなければ undefined。 */
  propose(thread: string, operations: Operation[]): Promise<string | undefined> {
    return this.serial(async () => {
      if (this.approvers.size === 0) return undefined;
      const key = PENDING_PREFIX + thread;
      const previous = await this.storage.get<PendingProposal>(key);
      let code = newCode();
      while (code === previous?.code) code = newCode();
      await this.storage.put<PendingProposal>(key, { code, operations, proposedAt: this.clock.now().getTime() });
      return code;
    });
  }

  /** 続きの依頼を受け付けたときに、提示中の案を無効にする。 */
  withdraw(thread: string): Promise<void> {
    return this.serial(async () => {
      await this.storage.delete(PENDING_PREFIX + thread);
    });
  }

  /** 承認する。案は取り出す前に消し、2 回目の承認では渡さない。 */
  approve(thread: string, user: string, code: string): Promise<ApprovalResult> {
    return this.serial(async () => {
      if (!this.approvers.has(user.toLowerCase())) return { kind: "not-approver" };
      const key = PENDING_PREFIX + thread;
      const pending = await this.storage.get<PendingProposal>(key);
      if (pending === undefined || pending.code !== code) return { kind: "not-current" };
      await this.storage.delete(key);
      if (this.clock.now().getTime() - pending.proposedAt > APPROVAL_VALID_MS) return { kind: "not-current" };
      return { kind: "approved", operations: pending.operations };
    });
  }
}

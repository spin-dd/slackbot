// 受付（クラウドの形の Worker）から外の世界（Slack・GitHub・Durable Objects・Cron Triggers・時計）への口。
// 機能のコードはここの型だけを受け取り、本物か偽物かを知らない。
// 本物は real.ts の createRealWorkerDeps が作り（Worker の入口だけが呼ぶ）、テストは test/worker/fakes.ts の偽物を渡す。
// Worker の中で動くので、node の API（node: の読み込み・process・Buffer）を使わない（worker/tsconfig.json の型の検査で落ちる）。

import type { Routines } from "./routine.js";

/** 時計。受付の時計の時刻。 */
export interface Clock {
  now(): Date;
  /**
   * ms ミリ秒待つ（G3 の読み直し・送り直しの間と、1 回の呼び出しを打ち切る期限）。
   * signal が取り消されたら待つのをやめて、すぐに返す（期限に使った待ちを、決着した後に残さない）。
   */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** 外への送信（HTTP）。本物は Worker の fetch を渡す。Slack と GitHub の口はこの上に作る。 */
export type HttpSend = (request: Request) => Promise<Response>;

/** Slack の Web API の応答。ok が false でも投げずに返す（どう扱うかは機能のコードが決める）。 */
export interface SlackApiResult {
  /** HTTP の状態。 */
  status: number;
  /** 応答の JSON（Slack は ok・error などを返す）。 */
  body: Record<string, unknown>;
}

/** Slack の Web API への口（chat.postMessage など）。 */
export interface SlackApi {
  /** method（例: chat.postMessage）を、args を JSON の本文にして呼ぶ。 */
  call(method: string, args: Readonly<Record<string, unknown>>): Promise<SlackApiResult>;
}

export type GitHubMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** GitHub の REST の応答。状態が 2xx でなくても投げずに返す。 */
export interface GitHubApiResult {
  status: number;
  /** 応答の JSON。本文が空なら null、JSON でなければ文字列のまま。 */
  body: unknown;
}

/** GitHub の REST への口（課題を立てる・コメントする・読む）。 */
export interface GitHubApi {
  /** path は / で始まる API のパス（例: /repos/o/r/issues）。 */
  request(method: GitHubMethod, path: string, body?: unknown): Promise<GitHubApiResult>;
}

/** Slack から届いたリクエストの署名の材料（見出しは無ければ null）。 */
export interface SlackSignedRequest {
  /** X-Slack-Request-Timestamp。 */
  timestamp: string | null;
  /** X-Slack-Signature（v0=…）。 */
  signature: string | null;
  /** 受け取ったままの本文。 */
  body: string;
}

/**
 * Slack の署名の確かめ。署名が署名の鍵で作られたものか（HMAC の一致）だけを見る。
 * 時刻が古いか（G1 の 5 分）は、機能のコードが時計の口で見る。
 */
export interface SlackSignatureVerifier {
  verify(request: SlackSignedRequest): Promise<boolean>;
}

/** GitHub から届いた webhook の署名の材料。 */
export interface GitHubSignedRequest {
  /** X-Hub-Signature-256（sha256=…）。無ければ null。 */
  signature: string | null;
  /** 受け取ったままの本文。 */
  body: string;
}

/** GitHub の webhook の署名の確かめ（HMAC の一致）。 */
export interface GitHubSignatureVerifier {
  verify(request: GitHubSignedRequest): Promise<boolean>;
}

/**
 * Durable Objects の保存（依頼の状態を置く場所。D-S-001）。
 * Durable Object の中の ctx.storage の get・put・delete・list の形に合わせてある（本物はそれをそのまま渡す）。
 * 書いた直後の読み出しで、書いた内容が読める。値は構造化複製で保存される（保存した後に元の値を変えても、保存した値は変わらない）。
 */
export interface StateStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  /** 消したら true、無かったら false。 */
  delete(key: string): Promise<boolean>;
  /** 鍵の順に並べて返す。prefix があれば、その前置きの鍵だけ。 */
  list<T>(options?: { prefix?: string }): Promise<Map<string, T>>;
}

/**
 * Cron Triggers の知らせ（見回り。Q-S-019）。Worker の scheduled が受け取る ScheduledController の形に合わせてある。
 * テストは偽の知らせを作って、見回りの処理を直に呼ぶ。
 */
export interface ScheduledTick {
  /** 予定の時刻（エポックからのミリ秒）。 */
  scheduledTime: number;
  /** 起動した cron の式。 */
  cron: string;
}

/** 受付の機能のコードが受け取る口の全部。 */
export interface WorkerDeps {
  clock: Clock;
  slack: SlackApi;
  github: GitHubApi;
  verifySlack: SlackSignatureVerifier;
  verifyGitHub: GitHubSignatureVerifier;
  storage: StateStorage;
  /** Routines を使うチャンネルがあるときだけ渡す。 */
  routines?: Routines;
}

const SLACK_API = "https://slack.com/api/";
const GITHUB_API = "https://api.github.com";
/** GitHub の REST の版（GitHub の資料の X-GitHub-Api-Version）。 */
export const GITHUB_API_VERSION = "2022-11-28";
/** GitHub の REST は User-Agent を求める。 */
export const USER_AGENT = "spin-slackbot";

/** form の本文で送る Slack のメソッド。 */
const FORM_METHODS: ReadonlySet<string> = new Set(["chat.getPermalink", "users.info"]);

function formBody(args: Readonly<Record<string, unknown>>): string {
  return new URLSearchParams(Object.entries(args).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])).toString();
}

/** Slack の Web API の口を、送信の口の上に作る。token はボットのトークン。 */
export function createSlackApi(send: HttpSend, token: string): SlackApi {
  return {
    async call(method, args) {
      // トークンを別の宛先に送らないよう、メソッドの名前は英字と . だけにする。
      if (!/^[A-Za-z]+(\.[A-Za-z]+)+$/.test(method)) throw new Error(`Slack のメソッドの名前が正しくない: ${method}`);
      // 読み出しのメソッド（chat.getPermalink・users.info）は form の本文で送る（Slack の Web API は読み出しのメソッドに JSON の本文を受け付けないことがある。#102 の CR2-4）。
      const form = FORM_METHODS.has(method);
      const response = await send(
        new Request(SLACK_API + method, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": form ? "application/x-www-form-urlencoded; charset=utf-8" : "application/json; charset=utf-8",
          },
          body: form ? formBody(args) : JSON.stringify(args),
        }),
      );
      const text = await response.text();
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error(`Slack の応答が JSON でない（${response.status}）`);
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        throw new Error(`Slack の応答が JSON のオブジェクトでない（${response.status}）`);
      }
      return { status: response.status, body: body as Record<string, unknown> };
    },
  };
}

/** GitHub の REST の口を、送信の口の上に作る。token は fine-grained の個人のアクセストークン（Q-R-024）。 */
export function createGitHubApi(send: HttpSend, token: string): GitHubApi {
  return {
    async request(method, path, body) {
      // トークンを別の宛先に送らないよう、パスは / で始め、// で始めない（文字列でつなぐので宛先は api.github.com のまま）。
      if (!path.startsWith("/") || path.startsWith("//")) throw new Error(`GitHub の API のパスが正しくない: ${path}`);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": USER_AGENT,
      };
      const init: RequestInit = { method, headers };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json; charset=utf-8";
        init.body = JSON.stringify(body);
      }
      const response = await send(new Request(GITHUB_API + path, init));
      const text = await response.text();
      if (text === "") return { status: response.status, body: null };
      try {
        return { status: response.status, body: JSON.parse(text) as unknown };
      } catch {
        return { status: response.status, body: text };
      }
    },
  };
}

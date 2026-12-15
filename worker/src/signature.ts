// Slack と GitHub の署名の確かめ（HMAC-SHA256。Web Crypto だけを使い、外に繋がない）。
// 比べ方の正: Slack の verifying-requests-from-slack、GitHub の validating-webhook-deliveries（Q-R-009）。
import type { GitHubSignatureVerifier, SlackSignatureVerifier } from "./deps.js";

const encoder = new TextEncoder();

function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

/** 16 進の文字列をバイトに。16 進でない・長さが奇数なら undefined。 */
function fromHex(hex: string): Uint8Array<ArrayBuffer> | undefined {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return undefined;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 署名（前置きつきの 16 進）が、message を secret で HMAC した値と一致するか。比べるのは crypto.subtle.verify（時間で漏らさない）。 */
async function verifyHmac(secret: string, message: string, signature: string | null, prefix: string): Promise<boolean> {
  if (signature === null || !signature.startsWith(prefix)) return false;
  const bytes = fromHex(signature.slice(prefix.length));
  if (bytes === undefined) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), bytes, encoder.encode(message));
}

/** Slack の署名の基になる文字列（v0:<時刻>:<本文>）。 */
function slackBaseString(timestamp: string, body: string): string {
  return `v0:${timestamp}:${body}`;
}

/** Slack の署名（v0=…）を作る。テストが正しい署名のリクエストを作るのに使う。 */
export async function signSlack(secret: string, timestamp: string, body: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(slackBaseString(timestamp, body)));
  return `v0=${toHex(mac)}`;
}

/** GitHub の webhook の署名（sha256=…）を作る。テストが正しい署名の知らせを作るのに使う。 */
export async function signGitHub(secret: string, body: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(body));
  return `sha256=${toHex(mac)}`;
}

/** Slack の署名の鍵（SLACK_SIGNING_SECRET）で確かめる口。 */
export function createSlackSignatureVerifier(signingSecret: string): SlackSignatureVerifier {
  return {
    async verify({ timestamp, signature, body }) {
      if (timestamp === null || timestamp === "") return false;
      return verifyHmac(signingSecret, slackBaseString(timestamp, body), signature, "v0=");
    },
  };
}

/** GitHub の webhook の鍵（GITHUB_WEBHOOK_SECRET）で確かめる口。 */
export function createGitHubSignatureVerifier(webhookSecret: string): GitHubSignatureVerifier {
  return {
    verify({ signature, body }) {
      return verifyHmac(webhookSecret, body, signature, "sha256=");
    },
  };
}

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createGitHubSignatureVerifier,
  createSlackSignatureVerifier,
  signGitHub,
  signSlack,
} from "../../worker/src/signature.js";

// Slack の資料（verifying-requests-from-slack）の例。
const SLACK_SECRET = "8f742231b10e8888abcd99yyyzzz85a5";
const SLACK_TS = "1531420618";
const SLACK_BODY =
  "token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c";
const SLACK_SIG = "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503";

// GitHub の資料（validating-webhook-deliveries）の例。
const GITHUB_SECRET = "It's a Secret to Everybody";
const GITHUB_BODY = "Hello, World!";
const GITHUB_SIG = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";

/** 16 進の 1 字を別の字に変える。 */
function flipLast(signature: string): string {
  const last = signature.at(-1) === "0" ? "1" : "0";
  return signature.slice(0, -1) + last;
}

test("署名: Slack の資料の例の署名を、正しいと確かめる", async () => {
  const verifier = createSlackSignatureVerifier(SLACK_SECRET);
  assert.equal(await verifier.verify({ timestamp: SLACK_TS, signature: SLACK_SIG, body: SLACK_BODY }), true);
  assert.equal(await signSlack(SLACK_SECRET, SLACK_TS, SLACK_BODY), SLACK_SIG);
});

test("署名: Slack の署名・本文・時刻・鍵のどれかが違えば、誤りとする", async () => {
  const verifier = createSlackSignatureVerifier(SLACK_SECRET);
  const cases = [
    { timestamp: SLACK_TS, signature: flipLast(SLACK_SIG), body: SLACK_BODY },
    { timestamp: SLACK_TS, signature: SLACK_SIG, body: SLACK_BODY + "x" },
    { timestamp: "1531420619", signature: SLACK_SIG, body: SLACK_BODY },
  ];
  for (const c of cases) assert.equal(await verifier.verify(c), false, JSON.stringify(c).slice(0, 80));
  assert.equal(await createSlackSignatureVerifier("other").verify({ timestamp: SLACK_TS, signature: SLACK_SIG, body: SLACK_BODY }), false);
});

test("署名: Slack の署名か時刻の見出しが無い・前置きが v0= でない・16 進でないなら、誤りとする", async () => {
  const verifier = createSlackSignatureVerifier(SLACK_SECRET);
  const hex = SLACK_SIG.slice(3);
  for (const [timestamp, signature] of [
    [null, SLACK_SIG],
    ["", SLACK_SIG],
    [SLACK_TS, null],
    [SLACK_TS, ""],
    [SLACK_TS, hex],
    [SLACK_TS, `v1=${hex}`],
    [SLACK_TS, "v0="],
    [SLACK_TS, `v0=${hex}0`],
    [SLACK_TS, `v0=${hex.slice(0, -2)}zz`],
  ] as const) {
    assert.equal(await verifier.verify({ timestamp, signature, body: SLACK_BODY }), false, `${timestamp} ${signature}`);
  }
});

test("署名: GitHub の資料の例の署名を、正しいと確かめる", async () => {
  const verifier = createGitHubSignatureVerifier(GITHUB_SECRET);
  assert.equal(await verifier.verify({ signature: GITHUB_SIG, body: GITHUB_BODY }), true);
  assert.equal(await signGitHub(GITHUB_SECRET, GITHUB_BODY), GITHUB_SIG);
});

test("署名: GitHub の署名・本文・鍵のどれかが違う・見出しが無い・前置きが sha256= でないなら、誤りとする", async () => {
  const verifier = createGitHubSignatureVerifier(GITHUB_SECRET);
  const hex = GITHUB_SIG.slice("sha256=".length);
  for (const [signature, body] of [
    [flipLast(GITHUB_SIG), GITHUB_BODY],
    [GITHUB_SIG, GITHUB_BODY + " "],
    [null, GITHUB_BODY],
    ["", GITHUB_BODY],
    [hex, GITHUB_BODY],
    [`sha1=${hex}`, GITHUB_BODY],
    ["sha256=", GITHUB_BODY],
  ] as const) {
    assert.equal(await verifier.verify({ signature, body }), false, `${signature}`);
  }
  assert.equal(await createGitHubSignatureVerifier("other").verify({ signature: GITHUB_SIG, body: GITHUB_BODY }), false);
});

test("署名: 作った署名は同じ鍵で確かめると正しく、日本語の本文でも一致する", async () => {
  const body = '{"text":"<@U1> 請求書を直して"}';
  const slack = await signSlack("s", "1700000000", body);
  assert.equal(await createSlackSignatureVerifier("s").verify({ timestamp: "1700000000", signature: slack, body }), true);
  const github = await signGitHub("w", body);
  assert.equal(await createGitHubSignatureVerifier("w").verify({ signature: github, body }), true);
});

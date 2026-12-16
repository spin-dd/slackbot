#!/usr/bin/env node
// 結果の返信の要約を、本物の Slack がどう見せるかを確かめる手動の e2e（#199）。
//
// テスト（npm test）は Slack に渡す文までを見て、Slack の解釈は見ない。ここでは、ビルドした dist/result.js の
// escapeSummaryLine で作った文を chat.postMessage の markdown_text でテスト用のチャンネルのスレッドに送り、
// conversations.replies の blocks を読んで、場面ごとに OK・NG を出す。
//
// **npm test・npm run verify・CI には入れない**（本物の Slack に繋ぐ。CLAUDE.md の「テストは本物に繋がない」）。
// SLACKBOT_NO_REAL=1 の下では Slack に繋がずに止まる。使い方は --help と safety/README.md の「要約の見え方の確かめ」。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const USAGE = `使い方: node scripts/slack-e2e.mjs [--only <組>[,<組>…]] [チャンネルの ID]

結果の返信の要約の見え方を、本物の Slack で確かめる（手で走らせる。npm test・CI には入れない）。

前もって:
  - npm run build（dist/result.js を読む。src/result.ts を直したらビルドし直す）
  - テスト用の Slack のアプリのトークン（SLACK_BOT_TOKEN。環境変数か ~/.config/slackbot/.env）。
    権限は chat:write と、読み直しのための channels:history（非公開のチャンネルなら groups:history）。
    読み直しの権限はテスト用のアプリにだけ一時的に足す（配る manifest は変えない）。
    読み直しの権限が無ければ chat.postMessage の応答の blocks で代える（出力の「blocks の出所」に出る）。
  - テスト用のチャンネル（bot を招いておく）。逃がし方が壊れていると全員へのメンション
    （@channel・@here・@everyone）が飛びうるので、本番のチャンネルでは走らせない。

チャンネル: 引数の ID か SLACK_TEST_CHANNEL（環境変数か同じ .env）。どちらも無ければ
  ~/.config/slackbot/channels.yml のチャンネルが 1 つだけのときそれ。

組（--only。省くと全部。どの組も、その組の観測点の陽性対照を含む。ただし f323 の陽性対照は
  利用者・チャンネルの参照の要素だけ——全員・グループへの知らせ（broadcast・usergroup の要素）は
  送らず、送った文が要素でなく文字のまま見えることを見る）:
  f320  F3-20: < と & が書いたとおりに見え、** は太字・\` はコードに整形される
  f323  F3-23・#168: <!channel>・<!here>・<!everyone>・<@U…>・<#C…>・<!subteam^…> がメンション・参照にならない
  177   #177: <https://…|文字> が見せる文字と違う行き先のリンクにならない

終了コード: 0 = NG なし ／ 1 = NG が 1 つ以上（数は最後の行）／ 2 = 設定の不足・Slack の API の失敗。
トークンの値は出力に出さない。`;

const GROUPS = ["f320", "f323", "177"];

function fail(message) {
  console.error(message);
  process.exit(2);
}

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
if (process.env.SLACKBOT_NO_REAL === "1") {
  fail("SLACKBOT_NO_REAL=1 の下では本物の Slack に繋がない（npm test の中から走らせない）。手で走らせるときは外してください。");
}

let only;
let channelArg;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--only") {
    const v = argv[++i];
    if (!v) fail(`--only に組を書いてください（${GROUPS.join("・")}）\n\n${USAGE}`);
    only = v.split(",").map((s) => s.trim()).filter(Boolean);
    const unknown = only.filter((g) => !GROUPS.includes(g));
    if (unknown.length > 0 || only.length === 0) fail(`知らない組: ${unknown.join(" ") || "（空）"}（${GROUPS.join("・")}）`);
  } else if (/^[CG][A-Z0-9]{6,}$/.test(a)) {
    channelArg = a;
  } else {
    fail(`知らない引数: ${a}\n\n${USAGE}`);
  }
}

// 設定の置き場所は ~/.config/slackbot/（PC の形と同じ）。値は表示しない。
const configDir = join(homedir(), ".config", "slackbot");
function readDotEnv() {
  const path = join(configDir, ".env");
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}
function channelFromYml() {
  const path = join(configDir, "channels.yml");
  if (!existsSync(path)) return undefined;
  const ids = [...readFileSync(path, "utf8").matchAll(/^\s*-\s*id:\s*["']?([A-Za-z0-9]+)["']?\s*$/gm)].map((m) => m[1]);
  if (ids.length > 1) console.error(`channels.yml にチャンネルが ${ids.length} 個ある——引数で 1 つ選んでください: ${ids.join(" ")}`);
  return ids.length === 1 ? ids[0] : undefined;
}
let dotenv;
try {
  dotenv = readDotEnv();
} catch (err) {
  // 読めない設定（フォルダ・権限）は NG（終了コード 1）と混ざらないように 2 で止める。パスとスタックは出さない。
  fail(`~/.config/slackbot/.env を読めない（${err?.code ?? err?.name ?? "不明"}）。`);
}
const token = process.env.SLACK_BOT_TOKEN || dotenv.SLACK_BOT_TOKEN;
let channel = channelArg || process.env.SLACK_TEST_CHANNEL || dotenv.SLACK_TEST_CHANNEL;
if (!channel) {
  try {
    channel = channelFromYml();
  } catch (err) {
    fail(`~/.config/slackbot/channels.yml を読めない（${err?.code ?? err?.name ?? "不明"}）。`);
  }
}
if (!token) fail("SLACK_BOT_TOKEN（環境変数か ~/.config/slackbot/.env）が要ります。--help を見てください。");
if (!channel) fail("チャンネルの ID（引数か SLACK_TEST_CHANNEL か channels.yml のチャンネル 1 つ）が要ります。--help を見てください。");

const resultJs = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "result.js");
if (!existsSync(resultJs)) fail("dist/result.js が無い——先に npm run build を走らせてください。");
// 読み込めない・古い形のビルド（escapeSummaryLine が無い）も、NG（終了コード 1）と混ざらないように 2 で止める。
let e;
let es;
try {
  ({ escapeSummaryLine: e, escapeSummaryLines: es } = await import(pathToFileURL(resultJs).href));
} catch (err) {
  fail(`dist/result.js を読めない（${err?.code ?? err?.name ?? "不明"}）——npm run build を走らせ直してください。`);
}
if (typeof e !== "function" || typeof es !== "function") fail("dist/result.js に escapeSummaryLine・escapeSummaryLines が無い——npm run build を走らせ直してください。");

// Slack の Web API。エラーは Slack の error の文字列だけを出す（トークンは見出しにだけ使い、出力に出さない）。
class SlackError extends Error {}
async function api(method, body, form = false) {
  let res;
  try {
    res = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json; charset=utf-8",
      },
      body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
    });
  } catch (err) {
    throw new SlackError(`${method}: 繋がらない（${err?.cause?.code ?? err?.name ?? "不明"}）`);
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new SlackError(`${method}: 応答が JSON でない（HTTP ${res.status}）`);
  }
  if (!json.ok) throw new SlackError(`${method}: ${json.error}`);
  return json;
}

async function main() {
  const botUser = (await api("auth.test", {})).user_id;
  const L = "<https://example.com|https://github.com/o/r/pull/1>";

  // [組, 番号, 説明, 送る markdown_text, 期待]
  // 期待の項目（どれも満たせば OK）:
  //   link: リンクの要素があるか ／ misleadingLink: 見える文字と行き先の違うリンクがあるか（素の URL の自動リンクは見える文字＝行き先なので数えない）
  //   mention: broadcast・user・channel・usergroup の要素があるか
  //   visible: 見える文字（text・link の要素の文字をつないで前後の空白を除いたもの）と同じか
  //   visibleIncludes: 見える文字に含むか ／ bold: 太字の要素の文字に含むか ／ code: コードの要素の文字に含むか
  // null は記録だけ（判定しない）。陽性対照は、その組の観測点が動いていることを見る（壊れていれば NG に数える）。
  // 逃がさない <!channel> は送らない（チャンネルの全員に知らせが飛ぶ）。メンションの陽性対照は bot 自身とこのチャンネルの参照で取る。
  const all = [
    ["f320", "F3-20a", "a < b && **太字**", e("a < b && **太字**"), { visible: "a < b && 太字", bold: "太字" }],
    ["f320", "F3-20b", "`Map<K, V>` のコード", e("`Map<K, V>` のコード"), { visible: "Map<K, V> のコード", code: "Map<K, V>" }],
    ["f320", "F3-20c", "\\<x の逆斜線", e("\\<x の逆斜線"), { visible: "\\<x の逆斜線" }],
    // #209: 太字の中で < の直後が &・\・_・` でも < が見える（\* は Markdown の逃がしなので * に見える）。
    ["f320", "F3-20d", "太字の中の <&x と <\\*x", e("**<&x** と **<\\*x**"), { visible: "<&x と <*x", bold: "<&x" }],
    ["f320", "F3-20e", "太字の中の <_x と <`a`", e("**<_x** と **<`a`**"), { visible: "<_x と <a", bold: "<_x" }],
    // フェンス・字下げのコードの中は \< のまま（&lt; は字のまま見える）。行をまたぐので escapeSummaryLines で逃がす。
    // フェンスの中の \& と \@ は \ が見える（#168 からの振る舞い。2026-12-16 の実機で「Vec<\&str> と <\@U…>」）。ここでは < が &lt; の字にならないことだけを見る。
    ["f320", "F3-20f", "フェンスの中の Vec<str> と <@bot>", es(["```", `Vec<str> と <@${botUser}>`, "```"]).join("\n\n"), { mention: false, visibleIncludes: "Vec<str> と <" }],
    ["f320", "F3-20g", "字下げのコードの中の <x>", es(["    a <x> b"])[0], { visibleIncludes: "a <x> b" }],
    ["f320", "F3-20h", "空白＋タブの字下げのコードの中の <x>", es(["  \ta <x> b"])[0], { visibleIncludes: "a <x> b" }],
    // 箇条の後の字下げの行は、Slack では入れ子の箇条・続きの段落になる（コードでない）。太字の中でも < が見える。
    ["f320", "F3-20i", "箇条の続きの太字の中の <_x", es(["- 親", "    **<_x>** 続き"]).join("\n\n"), { visibleIncludes: "<_x> 続き", bold: "<_x>" }],
    // 4 桁以上の字下げの ``` はフェンスを閉じない（中身）。その後の行もコードの中なので \< のまま。
    ["f320", "F3-20k", "4 桁字下げの ``` の後もフェンスの中の Vec<str>", es(["```", "    ```", "Vec<str>", "```"]).join("\n\n"), { visibleIncludes: "Vec<str>" }],
    ["f320", "F3-20j", "箇条の続きの段落の後の太字の中の <_x（#209 の L1）", es(["- a", "  b", "    **<_x>** c"]).join("\n\n"), { visibleIncludes: "<_x> c", bold: "<_x>" }],
    ["f320", "F3-20p", "陽性対照: 逃がさない \\<x（\\ が逃がしに使われて見えない）", "\\<x の逆斜線", { visible: "<x の逆斜線" }],
    ["f323", "F3-23a", "3 行の 2 行目に <!channel>", es(["1 行目の要約", "<!channel> に知らせる", "3 行目の要約"]).join("\n\n"), { mention: false, visibleIncludes: "<!channel> に知らせる" }],
    // broadcast・usergroup の要素の陽性対照は送らない（全員・グループに知らせが飛ぶ）。代わりに、送った文が要素でなく文字のまま見えることを見る。
    ["f323", "F3-23b", "<!here>", e("<!here> に知らせる"), { mention: false, visibleIncludes: "<!here> に知らせる" }],
    ["f323", "F3-23c", "<!everyone>", e("<!everyone> に知らせる"), { mention: false, visibleIncludes: "<!everyone> に知らせる" }],
    ["f323", "F3-23d", "<!channel|channel>（ラベル付き）", e("<!channel|channel> に知らせる"), { mention: false, visibleIncludes: "<!channel|channel> に知らせる" }],
    ["f323", "F3-23e", "<@bot>（利用者の参照）", e(`<@${botUser}> へ`), { mention: false, visibleIncludes: `<@${botUser}> へ` }],
    ["f323", "F3-23f", "<#このチャンネル>（チャンネルの参照）", e(`<#${channel}> で`), { mention: false, visibleIncludes: `<#${channel}> で` }],
    ["f323", "F3-23g", "<!subteam^S0>（グループの参照）", e("<!subteam^S00000000> へ"), { mention: false, visibleIncludes: "<!subteam^S00000000> へ" }],
    // h〜k: 太字・斜体の中で \< の直後に逃がしや _・*・` が続くと Slack が < を落とした（#209）。逃がし方はコードの外の < を &lt; で書く。
    ["f323", "F3-23h", "太字・箇条の中の <!channel>", e("- **<!channel>** に知らせる"), { mention: false, visibleIncludes: "<!channel> に知らせる", bold: "<!channel>" }],
    ["f323", "F3-23i", "斜体の中の <@bot>", e(`*<@${botUser}>* へ`), { mention: false, visibleIncludes: `<@${botUser}> へ` }],
    ["f323", "F3-23j", "太字の途中の <#このチャンネル>", e(`**で <#${channel}>** へ`), { mention: false, visibleIncludes: `で <#${channel}> へ`, bold: `<#${channel}>` }],
    ["f323", "F3-23l", "入れ子の箇条の太字の中の <!channel>", es(["- 親", "    - **<!channel>** 子"]).join("\n\n"), { mention: false, visibleIncludes: "<!channel> 子", bold: "<!channel>" }],
    ["f323", "F3-23k", "コードの中の <!here>（\\< のまま）", e("`<!here>` と書く"), { mention: false, code: "<!here>" }],
    ["f323", "F3-23p1", "陽性対照: 逃がさない <@bot>", `<@${botUser}> へ`, { mention: true }],
    ["f323", "F3-23p2", "陽性対照: 逃がさない <#このチャンネル>", `<#${channel}> で`, { mention: true }],
    ["177", "177-1a", "<https://…|…>・段落", e(L), { link: false }],
    ["177", "177-1b", "<https://…|…>・コードの中", e("`" + L + "`"), { link: false }],
    ["177", "177-1c", "<https://…|…>・太字", e("**" + L + "**"), { link: false }],
    ["177", "177-1d", "<https://…|…>・箇条", e("- " + L), { link: false }],
    ["177", "177-2", "陽性対照: 直す前の形（< だけ逃がす）", "\\<https://example.com|https://github.com/o/r/pull/1>", { link: true, misleadingLink: true }],
    // 3a は https://example.com|x が素の URL として自動リンクになる（見える文字＝行き先。#177 の記録）。見せる文字と違う行き先にならないことを見る。
    ["177", "177-3a", "< の後に空白", e("< https://example.com|x>"), { misleadingLink: false }],
    ["177", "177-3b", "www. の形", e("<www.example.com|x>"), { link: false }],
    ["177", "177-3c", "scheme の無い形", e("<example.com>"), { link: false }],
    ["177", "177-4a", "mailto", e("<mailto:a@example.com|x>"), null],
    ["177", "177-4b", "コードの中の \\:", e("`<https://example.com>`"), null],
  ];
  const cases = all.filter(([g]) => !only || only.includes(g)).map(([, ...rest]) => rest);

  const MENTION = new Set(["broadcast", "user", "channel", "usergroup"]);
  function walk(node, out) {
    if (Array.isArray(node)) node.forEach((n) => walk(n, out));
    else if (node && typeof node === "object") {
      if (node.type === "link") {
        out.links.push(node.url);
        if (typeof node.text === "string" && node.text !== "" && bare(node.text) !== bare(node.url)) out.misleading.push(`${node.text} → ${node.url}`);
      }
      if (MENTION.has(node.type)) out.mentions.push(`${node.type}:${node.range ?? node.user_id ?? node.channel_id ?? node.usergroup_id ?? ""}`);
      if (typeof node.text === "string" && (node.type === "text" || node.type === "link")) {
        out.text += node.text;
        if (node.style?.bold) out.bold.push(node.text);
        if (node.style?.code) out.code.push(node.text);
      }
      for (const k of ["elements", "blocks"]) if (node[k]) walk(node[k], out);
    }
  }
  function bare(u) {
    return u.trim().replace(/^[a-z][a-z0-9+.-]*:(\/\/)?/i, "").replace(/\/$/, "");
  }
  function judge(expect, out) {
    if (expect === null) return { verdict: "（記録）", failed: [] };
    const failed = [];
    const visible = out.visible;
    if ("link" in expect && out.links.length > 0 !== expect.link) failed.push(`link ${expect.link ? "あるはず" : "無いはず"}`);
    if ("misleadingLink" in expect && out.misleading.length > 0 !== expect.misleadingLink) failed.push(`見える文字と違う行き先のリンク ${expect.misleadingLink ? "あるはず" : "無いはず"}`);
    if ("mention" in expect && out.mentions.length > 0 !== expect.mention) failed.push(`メンション・参照 ${expect.mention ? "あるはず" : "無いはず"}`);
    if ("visible" in expect && visible !== expect.visible) failed.push(`見える文字が ${JSON.stringify(expect.visible)} でない`);
    if ("visibleIncludes" in expect && !visible.includes(expect.visibleIncludes)) failed.push(`見える文字に ${JSON.stringify(expect.visibleIncludes)} が無い`);
    if ("bold" in expect && !out.bold.join("").includes(expect.bold)) failed.push(`太字に ${JSON.stringify(expect.bold)} が無い`);
    if ("code" in expect && !out.code.join("").includes(expect.code)) failed.push(`コードに ${JSON.stringify(expect.code)} が無い`);
    return { verdict: failed.length === 0 ? "OK" : "NG", failed };
  }

  const parent = await api("chat.postMessage", { channel, text: `要約の見え方の確かめ（${only ? only.join(",") : "全部"}・${new Date().toISOString()}）` });
  const sent = [];
  for (const [id, , md] of cases) {
    // 番号の行と本文の間を空行にして、本文を別の段落にする（番号が見える文字に混ざらないように 2 つ目以降の段落だけを見る）。
    sent.push(await api("chat.postMessage", { channel, thread_ts: parent.ts, markdown_text: `${id}\n\n${md}` }));
  }
  await new Promise((r) => setTimeout(r, 2000));
  // 保存された blocks は conversations.replies で読む（channels:history か groups:history が要る）。
  // 権限が無ければ chat.postMessage の応答の message.blocks で代える（保存された物ではないので、画面でも見て確かめる）。
  const byTs = new Map();
  let source = "conversations.replies";
  try {
    const replies = await api("conversations.replies", { channel, ts: parent.ts, limit: "100" }, true);
    for (const m of replies.messages) byTs.set(m.ts, m);
  } catch (err) {
    // 代えるのは権限が足りないときだけ。ほかの失敗（ratelimited など）は API の失敗として 2 で止める。
    if (!(err instanceof SlackError) || !/: (missing_scope|not_allowed_token_type)$/.test(err.message)) throw err;
    source = `chat.postMessage の応答（${err.message}。保存された blocks ではない——画面でも見て確かめる）`;
    for (const r of sent) byTs.set(r.ts, r.message);
  }
  console.log(`チャンネル: ${channel}\nblocks の出所: ${source}\n`);

  let ng = 0;
  cases.forEach(([id, label, md, expect], i) => {
    const m = byTs.get(sent[i].ts);
    if (!Array.isArray(m?.blocks) || m.blocks.length === 0) {
      // 読み直しに無い・blocks が無い場面は、何も見ていないので NG に数える（否定の期待が空振りで OK にならないように）。
      ng++;
      console.log(`NG\t${id}\t${label}\n\t送った: ${md}\n\t食い違い: ${m ? "blocks が無い" : "読み直しにこの返信が無い"}`);
      return;
    }
    const out = { links: [], misleading: [], mentions: [], text: "", bold: [], code: [] };
    walk(m?.blocks ?? [], out);
    // 送った markdown_text は「番号\n\n本文」。見える文字の先頭の番号の行を外して本文だけを比べる（番号が無ければ全部を本文とみなす）。
    const t = out.text.trim();
    out.visible = (t.startsWith(id) ? t.slice(id.length) : t).trim();
    const { verdict, failed } = judge(expect, out);
    // 本文の見える文字が 1 文字も無い場面は、本文を観測していない（番号の段落しか無い・知らない形の blocks）。否定の期待が空振りで OK にならないように NG に数える。
    if (expect !== null && out.visible === "" && verdict === "OK") {
      failed.push("本文の見える文字が無い（本文を観測できていない）");
    }
    const v = failed.length === 0 ? verdict : "NG";
    if (v === "NG") ng++;
    console.log(
      [
        `${v}\t${id}\t${label}`,
        `\t送った: ${md}`,
        `\tlink: ${out.links.length > 0 ? out.links.join(" ") : "なし"}${out.misleading.length > 0 ? `（見える文字と違う行き先: ${out.misleading.join(" ")}）` : ""}`,
        `\t参照・メンションの要素: ${out.mentions.length > 0 ? out.mentions.join(" ") : "なし"}`,
        `\t見える文字: ${out.visible}`,
        `\t太字: ${out.bold.join("｜") || "なし"} ／ コード: ${out.code.join("｜") || "なし"}`,
        ...(failed.length > 0 ? [`\t食い違い: ${failed.join("・")}`] : []),
      ].join("\n"),
    );
  });
  console.log(`\nスレッド: channel=${channel} ts=${parent.ts}  場面=${cases.length}  NG=${ng}`);
  return ng;
}

try {
  const ng = await main();
  process.exit(ng === 0 ? 0 : 1);
} catch (err) {
  // NG（終了コード 1）と混ざらないように、思わぬ失敗も 2 で終える。
  fail(err instanceof SlackError ? `Slack の API が失敗した: ${err.message}` : `思わぬ失敗: ${err?.stack ?? err}`);
}

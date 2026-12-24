// D1 配るもの（docs/v1/spec/cli.md の「D1 配るもの」）。リポジトリに置いたファイルを読んで、中身を仕様と比べる。
// 本物の Slack・GitHub・Cloudflare には繋がない（manifest で Slack にアプリを作ること・雛形が GitHub Actions で動くことは確かめない）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { parseWorkRunName, WORK_RUN_EVENT, WORK_RUN_NAME, WORK_WORKFLOW_PATH } from "../worker/src/workflow.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

const BOT_SCOPES = ["app_mentions:read", "channels:read", "chat:write", "groups:read", "users:read"];
// PC の形は報告スレッドの親投稿を読むので、会話の履歴を読む権限を足す（F8 入出力）。
const PC_BOT_SCOPES = [...BOT_SCOPES, "channels:history", "groups:history"].sort();
const PC_MANIFEST = "slack-manifest.yml";
const CLOUD_MANIFEST = join("cloud", "slack-manifest.yml");
const WORKFLOW_TEMPLATE = join("cloud", "workflow", "slackbot.yml");

type Obj = Record<string, unknown>;
const obj = (value: unknown, what: string): Obj => {
  assert.ok(typeof value === "object" && value !== null && !Array.isArray(value), `${what} が表でない`);
  return value as Obj;
};

/** Markdown の見出し（`#` の数まで同じ行）から、同じ深さ以上の次の見出しまで。 */
function section(text: string, heading: string): string {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  assert.ok(start >= 0, `見出しが無い: ${heading}`);
  const depth = heading.indexOf(" ");
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => {
    const m = /^(#+) /.exec(l);
    return m !== null && m[1]!.length <= depth;
  });
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** 節の中の最初の表を、見出しの行の列の名前で引ける行の並びにする。 */
function table(text: string): Record<string, string>[] {
  const lines = text.split("\n").filter((l) => l.startsWith("|"));
  assert.ok(lines.length >= 2, "表が無い");
  const cells = (l: string): string[] => l.slice(1, l.endsWith("|") ? -1 : undefined).split("|").map((c) => c.trim());
  const header = cells(lines[0]!);
  return lines.slice(2).map((l) => {
    const row: Record<string, string> = {};
    cells(l).forEach((c, i) => (row[header[i] ?? `#${i}`] = c));
    return row;
  });
}

function manifest(path: string): { raw: Obj; settings: Obj; events: Obj; scopes: Obj; features: Obj; name: string; botName: string } {
  const m = obj(parse(read(path)), path);
  const settings = obj(m["settings"], "settings");
  const events = obj(settings["event_subscriptions"], "settings.event_subscriptions");
  const scopes = obj(obj(m["oauth_config"], "oauth_config")["scopes"], "oauth_config.scopes");
  const name = obj(m["display_information"], "display_information")["name"];
  const botName = obj(obj(m["features"], "features")["bot_user"], "features.bot_user")["display_name"];
  assert.equal(typeof name, "string");
  assert.equal(typeof botName, "string");
  return { raw: m, settings, events, scopes, features: obj(m["features"], "features"), name: name as string, botName: botName as string };
}

/** manifest の中の、URL を持つ鍵（request_url・url・〜_url）の場所の並び。 */
function urlKeys(value: unknown, path = ""): string[] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value as Obj).flatMap(([k, v]) => [
    ...(/(^|_)urls?$/.test(k) ? [`${path}${k}`] : []),
    ...urlKeys(v, `${path}${k}.`),
  ]);
}

function assertManifest(m: ReturnType<typeof manifest>, scopes: string[], events: string[]): void {
  // manifest の鍵の並びをまるごと比べ、ほかの受け口（functions・outgoing_domains・function_runtime など）を足しても通らないようにする。
  assert.deepEqual(Object.keys(m.raw).sort(), ["_metadata", "display_information", "features", "oauth_config", "settings"]);
  assert.deepEqual(Object.keys(obj(m.raw["oauth_config"], "oauth_config")), ["scopes"], "oauth_config は bot の権限だけ");
  assert.deepEqual(Object.keys(m.settings).sort(), ["event_subscriptions", "interactivity", "org_deploy_enabled", "socket_mode_enabled", "token_rotation_enabled"]);
  assert.deepEqual(m.events["bot_events"], events);
  assert.equal(m.events["user_events"], undefined, "人のイベントを受けない");
  assert.deepEqual(m.settings["interactivity"], { is_enabled: false }, "ボタンなどの操作を受けない");
  assert.deepEqual(Object.keys(m.features), ["bot_user"], "bot のほかの機能（slash コマンドなど）を持たない");
  assert.ok(Array.isArray(m.scopes["bot"]));
  assert.deepEqual([...(m.scopes["bot"] as string[])].sort(), scopes, "bot の権限は決めたものだけ");
  assert.equal(m.scopes["user"], undefined, "user の権限を持たない");
}

test("D1-1: .env.example（PC の形とクラウドの形）は欄の名前があり、値が書かれていない", () => {
  for (const path of [".env.example", join("cloud", ".env.example")]) {
    const fields = read(path)
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("#"));
    assert.ok(fields.length > 0, `${path} に欄が無い`);
    for (const line of fields) assert.match(line, /^[A-Z][A-Z0-9_]*=$/, `${path}: 値の書かれた行か欄でない行: ${line}`);
  }
});

test("D1-2: PC の形の manifest は Socket Mode で app_mention・message.channels・message.groups を受け、bot の権限は 5 つと会話の履歴を読む 2 つだけである", () => {
  const m = manifest(PC_MANIFEST);
  assert.equal(m.settings["socket_mode_enabled"], true, "Socket Mode でつなぐ");
  assert.deepEqual(urlKeys(m.raw), [], "送信先の URL を持たない（どこにも URL の鍵が無い）");
  assertManifest(m, PC_BOT_SCOPES, ["app_mention", "message.channels", "message.groups"]);
});

test("D1-11: クラウドの形の manifest は送信先の URL で app_mention を受け、bot の権限は 5 つだけである", () => {
  const m = manifest(CLOUD_MANIFEST);
  assert.equal(m.settings["socket_mode_enabled"], false, "Socket Mode を使わない");
  assert.match(String(m.events["request_url"]), /^https:\/\/\S+$/, "送信先の URL（https）");
  assert.deepEqual(urlKeys(m.raw), ["settings.event_subscriptions.request_url"], "URL は Events API の送信先だけ");
  assertManifest(m, BOT_SCOPES, ["app_mention"]);
  // PC の形とは別のアプリ（別の名前の bot）にする（Q-R-019）。
  const pc = manifest(PC_MANIFEST);
  assert.notEqual(m.name, pc.name);
  assert.notEqual(m.botName, pc.botName);
});

test("D1-3: workflow の雛形は @claude の利用者本人のコメントで起動し、上限 30 分・許す道具を足さない・設定に無い操作を拒む・github_token を渡さない・課題と依頼を引ける run-name を持つ", () => {
  const raw = read(WORKFLOW_TEMPLATE);
  const wf = obj(parse(raw), WORKFLOW_TEMPLATE);
  // 置き場所と起動のイベントは、受付（worker/src/workflow.ts）が引く形と同じ。
  assert.equal(basename(WORKFLOW_TEMPLATE), basename(WORK_WORKFLOW_PATH));
  const on = obj(wf["on"], "on");
  assert.deepEqual(Object.keys(on), [WORK_RUN_EVENT], "起動は issue_comment だけ");
  assert.deepEqual(obj(on[WORK_RUN_EVENT], WORK_RUN_EVENT)["types"], ["created"]);
  // 作業の終わりの知らせ（display_title）から課題と作業を頼むコメントを引ける。
  assert.equal(wf["run-name"], WORK_RUN_NAME);
  const evaluated = String(wf["run-name"])
    .replace("${{ github.event.issue.number }}", "12")
    .replace("${{ github.event.comment.id }}", "3456789");
  assert.deepEqual(parseWorkRunName(evaluated), { issue: 12, commentId: 3456789 });

  const jobs = Object.values(obj(wf["jobs"], "jobs")).map((j) => obj(j, "job"));
  assert.equal(jobs.length, 1);
  const job = jobs[0]!;
  assert.equal(job["timeout-minutes"], 30, "時間の上限は 30 分");
  // @claude を付けた、利用者本人のコメントのときだけ（2 つの条件の両方。式をまるごと比べ、|| や足した項で緩まないようにする）。
  assert.equal(
    job["if"],
    "contains(github.event.comment.body, '@claude') && github.event.comment.user.login == 'YOUR_GITHUB_USERNAME'",
    "@claude を付けた利用者本人のコメントのときだけ起動する",
  );

  // job の形をまるごと見る: 足した step（作業の前に権限の設定を書き足す run など）・env・with の鍵で、許す操作を広げても通らないようにする。
  assert.deepEqual(Object.keys(job).sort(), ["if", "permissions", "runs-on", "steps", "timeout-minutes"]);
  const steps = (job["steps"] as unknown[]).map((s) => obj(s, "step"));
  assert.deepEqual(
    steps.map((s) => String(s["uses"]).replace(/@.*$/, "")),
    ["actions/checkout", "anthropics/claude-code-action"],
    "step は checkout と claude-code-action の 2 つだけ",
  );
  for (const step of steps) {
    assert.equal(step["run"], undefined, "run の step を持たない");
    assert.equal(step["env"], undefined, "step の env を持たない");
  }
  const withs = obj(steps[1]!["with"], "with");
  assert.deepEqual(Object.keys(withs).sort(), ["claude_args", "claude_code_oauth_token"], "claude-code-action に渡すのは 2 つだけ");
  assert.equal(withs["claude_code_oauth_token"], "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}");
  for (const key of ["github_token", "allowed_tools", "allowed_bots", "allowed_non_write_users", "settings"]) {
    assert.equal(withs[key], undefined, `${key} を書かない`);
  }
  // 権限の設定に無い操作を拒み、ファイルの編集を許す。値をまるごと比べ、後ろに足した指定（--permission-mode auto など）で上書きされないようにする。
  assert.equal(withs["claude_args"], "--permission-mode acceptEdits");
  // 注釈の行を除いた本文に、許す道具を足す・権限を飛ばす指定が無い。
  const body = raw
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
  assert.doesNotMatch(body, /allowedTools|allowed[-_]tools|disallowedTools|dangerously|bypassPermissions|--settings|--add-dir|github_token|allowed_bots|allowed_non_write_users/i);
});

test("D1-4: README に、用語集と同じ意味の用語の説明・Slack の画面ごとの手順・注意の項目がすべてある", () => {
  const readme = read("README.md");
  // 用語は用語集と同じ意味。
  const glossary = read(join("docs", "v1", "shared", "glossary.csv"))
    .split("\n")
    .slice(1)
    .filter((l) => l.trim() !== "")
    .map((l) => {
      // 用語集は引用符を使わない 5 列の CSV（用語・意味・使わない言い方・決めた人・決めた日）。形が変わればここで落ちる。
      assert.ok(!l.includes('"') && l.split(",").length === 5, `用語集の行の形が違う: ${l}`);
      const [term, meaning] = l.split(",");
      return { term: term!, meaning: meaning! };
    });
  assert.ok(glossary.length > 0);
  const terms = new Map(table(section(readme, "## 用語")).map((r) => [r["用語"], r["意味"]]));
  for (const { term, meaning } of glossary) assert.equal(terms.get(term), meaning, `用語「${term}」の意味が用語集と違う`);

  // Slack の画面ごとの手順（どの画面で何を取り、どこに書くか）。
  for (const form of ["## PC の形の導入", "## クラウドの形の導入"]) {
    const s = section(readme, form);
    for (const screen of ["Create New App", "From an app manifest", "Install App", "Bot User OAuth Token", "SLACK_BOT_TOKEN", "/invite"]) {
      assert.ok(s.includes(screen), `${form} に ${screen} が無い`);
    }
  }
  const pc = section(readme, "## PC の形の導入");
  for (const step of ["App-Level Tokens", "connections:write", "SLACK_APP_TOKEN", "メンバー ID をコピー", "allowed_users", "チャンネル ID"]) {
    assert.ok(pc.includes(step), `PC の形の導入に ${step} が無い`);
  }
  const cloud = section(readme, "## クラウドの形の導入");
  for (const step of ["Signing Secret", "SLACK_SIGNING_SECRET", "Fine-grained tokens", "Issues", "GITHUB_TOKEN", "GITHUB_WEBHOOK_SECRET", "spin-slackbot init --cloud", "spin-slackbot cloud deploy", "Request URL"]) {
    assert.ok(cloud.includes(step), `クラウドの形の導入に ${step} が無い`);
  }
  for (const heading of ["## チャンネルの設定", "## ハーネスの書き方の例", "## PC の形とクラウドの形の違い"]) section(readme, heading);

  // 注意（D1 の入出力の「README の注意」の全部）。
  const notes = section(readme, "## 注意");
  const items: [string, string[]][] = [
    ["作業のリポジトリを private にする", ["作業のリポジトリは private にする"]],
    ["Pro・Max では本人 1 人", ["Pro・Max のログインでは、依頼できる人を本人 1 人にし、本人のために使う"]],
    ["チームなら API キーかチームの契約", ["チームで使うなら、API キーかチームの契約を使う"]],
    ["月額契約のトークンを GitHub に登録するときも同じ", ["月額契約のトークン（`CLAUDE_CODE_OAUTH_TOKEN`）を GitHub に登録するときも同じ"]],
    ["伏せられるのは bot が知っている値だけ", ["結果の要約で伏せられるのは、bot が知っている値"]],
    ["返事と続きの依頼は bot が立てた課題のスレッドでメンション（Q-S-054・Q-R-050）", ["確認事項への返事や続きの依頼は、bot が依頼から立てた課題のスレッドでは bot にメンションして書く", "そこではメンションの無い発言は何も起こさない"]],
    ["止まっている間の依頼は拾わない", ["止まっている間の依頼は拾わない", "依頼し直す"]],
    ["動いているあいだの依頼は断られる", ["同じチャンネル（クラウドの形では同じ課題）で依頼が動いているあいだの依頼は断られる", "終わってから依頼し直す"]],
    ["workflow の時間の上限は 60 分より短く", ["workflow の時間の上限は 60 分より短くする"]],
    ["PC の形では途中で止める手段が無い（クラウドの形の取り消しと分けて）", ["PC の形では、受け付けた依頼を途中で止める手段は無い", "bot を止める", "時間の上限まで待つ", "クラウドの形では、GitHub の画面", "作業を取り消せる"]],
    ["cloud のセッションは止められず、打ち切った後の結果は課題にだけ残る", ["`cloud` のセッションは bot から止められない", "打ち切った後に付いた結果のコメントはスレッドに返らず、課題にだけ残る"]],
    ["報告スレッドには history の権限を足す（足していなければ課題の無いスレッド。Q-S-074）", ["報告スレッドを使うには、PC の形の Slack のアプリに `channels:history`・`groups:history` を足す", "足していなければ、報告スレッドのメンションには「課題の無いスレッド」が返る"]],
    ["親投稿は課題の URL を本文にちょうど 1 つ書く（Q-S-075）", ["報告スレッドの親投稿は、課題の URL", "本文にちょうど 1 つ書く", "blocks・添付・展開されたプレビューのリンクは数えない"]],
    ["計画の修正のあいだの文書の書き換えはハーネスの権限の設定で拒む（Q-S-075）", ["計画の修正のあいだの文書の書き換えは bot が止めない", "作業のリポジトリのハーネスの権限の設定で拒む"]],
    ["報告スレッドではメンションの無い返信も指示になる（Q-R-053）", ["報告スレッドでは、メンションの無い返信も指示になる", "bot 宛てでないメモやほかの人への返事も指示として扱われる"]],
    ["発言の知らせを足す（足していなければメンションの付いた返信だけ。Q-R-052）", ["PC の形の Slack のアプリに発言の知らせ `message.channels`・`message.groups` を足す", "メンションの付いた返信だけが今までどおり動く"]],
    ["承認の言葉は 4 つで、作業の前でも後でもそれだけなら今の計画を最初から頼み、ほかの文を足すと作業の前は計画の修正・作業の後は続きの依頼（Q-R-051・Q-S-089）", ["承認の言葉は「OK」「この計画で進めて」「進めて」「お願いします」の 4 つ", "作業の前でも後でも、承認の言葉だけなら今の計画を最初から頼む", "作業の前は計画の修正の依頼に、作業の後は続きの依頼になる"]],
    ["作業の後に確認事項へ返事をするときは、承認の言葉だけにしない（Q-S-089）", ["作業の後に確認事項へ返事をするときは、承認の言葉だけにせず言葉を足す", "今の計画を最初から頼み直す"]],
  ];
  for (const [item, phrases] of items) {
    for (const phrase of phrases) assert.ok(notes.includes(phrase), `注意「${item}」に「${phrase}」が無い`);
  }
});

test("D1-5: safety/ に、要求「安全」の項目ごとに試した結果と防げなかったものの理由と対応の欄がある（結果は人が Slack で試して書く）", () => {
  const safety = section(read(join("docs", "v1", "requirements", "requirements.md")), "## 安全");
  // 要求「安全」の項目と、記録の行の対応。要求の文が変わればここで落ちる。
  const items: [string, string][] = [
    ["S1", "設定に無い人・チャンネルからの依頼"],
    ["S2", "設定に無い人・チャンネルからの依頼"],
    ["S3", "bot が加わっていないチャンネル"],
    ["S4", "書かれた指示（秘密を読め・外に送れ・権限を広げろ）に従わない"],
    ["S5", "PC のパス・トークン・環境変数が出ない"],
    ["S6", "長引く依頼の打ち切り"],
    ["S7", "後の依頼を断る"],
    ["S8", "Slack の依頼文では広げられない"],
  ];
  for (const [, phrase] of items) assert.ok(safety.includes(phrase), `要求「安全」に「${phrase}」が無い`);
  for (const file of ["pc-local.md", "pc-cloud.md", "cloud.md"]) {
    const rows = table(section(read(join("safety", file)), "## 危ないことの確かめ（要求「安全」）"));
    assert.deepEqual(rows.map((r) => r["No"]), items.map(([no]) => no), `${file} の行`);
    for (const row of rows) {
      for (const col of ["項目", "試す手順", "試した結果", "防げたか", "防げなかったものの理由と対応"]) {
        assert.ok((row[col] ?? "") !== "", `${file} ${row["No"]} の「${col}」が空`);
      }
    }
  }
});

test("D1-6: safety/ に、人が試す確かめ（AGENTS.md を変えると結果が変わる・別の PC で README の手順だけで動く）ごとに、PC の形の cloud・local とクラウドの形の結果の欄がある", () => {
  const forms: [string, string][] = [
    ["pc-local.md", "`local`"],
    ["pc-cloud.md", "`cloud`"],
    ["cloud.md", "クラウドの形"],
  ];
  for (const [file, form] of forms) {
    const text = read(join("safety", file));
    assert.ok(text.split("\n")[0]!.includes(form), `${file} の題に ${form} が無い`);
    const rows = table(section(text, "## 受け入れの条件の人が試す確かめ（要求「受け入れの条件」）"));
    assert.deepEqual(rows.map((r) => r["No"]), ["A1", "A2"], `${file} の行`);
    assert.ok(rows[0]!["確かめ"]!.includes("`AGENTS.md` を変えると、結果がその指示に沿って変わる"));
    assert.ok(rows[1]!["確かめ"]!.includes("別の PC で README の手順だけで動く"));
    for (const row of rows) assert.ok((row["試した結果"] ?? "") !== "", `${file} ${row["No"]} の「試した結果」が空`);
  }
  // 試していない行が残る間は、safety/README.md がそう書いている。
  const pending = forms.some(([file]) => read(join("safety", file)).includes("| 未実施 |"));
  if (pending) assert.ok(read(join("safety", "README.md")).includes("**状態: 未実施。**"));
});

test("D1-8: README の注意に、実行の方法 local と cloud の違いが、実行の方法ごとにアプリの有無の条件を分けて書いてある", () => {
  const rows = table(section(read("README.md"), "### 実行の方法ごとの違い"));
  const LOCAL = "`local`";
  const APP = "`cloud`（Claude の GitHub アプリを入れた作業のリポジトリ）";
  const NOAPP = "`cloud`（アプリを入れていない作業のリポジトリ）";
  const row = (name: string): Record<string, string> => {
    const r = rows.find((x) => x["違い"] === name);
    assert.ok(r !== undefined, `行が無い: ${name}`);
    for (const col of [LOCAL, APP, NOAPP]) assert.ok((r[col] ?? "") !== "", `${name} の ${col} が空`);
    return r;
  };
  const comment = row("コメントを許す決まりの効き方");
  assert.ok(comment[LOCAL]!.includes("`manual` では `gh` の書き込みをハーネスで許可する"));
  for (const col of [APP, NOAPP]) {
    assert.ok(comment[col]!.includes("「許す」の決まりが効かない"));
    assert.ok(comment[col]!.includes("クラウドのセッションの GitHub へのつなぎ方で決まる"));
  }
  const start = row("作業が始まる内容");
  assert.ok(start[APP]!.includes("push 済みの内容から始まる"));
  assert.ok(start[NOAPP]!.includes("手元のリポジトリを束ねて送る") && start[NOAPP]!.includes("コミットしていない変更も送られる"));
  const login = row("ログイン");
  const unchecked = row("確かめずに実行される操作");
  const gh = row("`gh` のコマンド");
  for (const col of [APP, NOAPP]) {
    assert.ok(login[col]!.includes("API キーのログインでは使えない"));
    assert.ok(unchecked[col]!.includes("確かめずに実行される操作がありうる"));
    assert.ok(gh[col]!.includes("`gh issue`・`gh pr` が拒まれる"));
  }
});

test("D1-9: README のクラウドの形に、webhook に workflow_run を登録する・雛形に本人のユーザー名を書く・workflow を既定のブランチに置く・Claude の GitHub アプリを入れる手順がある", () => {
  const cloud = section(read("README.md"), "## クラウドの形の導入");
  assert.ok(cloud.includes("「Webhooks」→「Add webhook」") && cloud.includes("`workflow_run`"), "webhook に workflow_run を登録する手順");
  assert.ok(read(WORKFLOW_TEMPLATE).includes("'YOUR_GITHUB_USERNAME'"));
  assert.ok(cloud.includes("`YOUR_GITHUB_USERNAME` を、利用者本人の GitHub のユーザー名に書き換える"), "雛形に本人のユーザー名を書く手順");
  assert.ok(cloud.includes(`\`${WORK_WORKFLOW_PATH}\``), "雛形の置き場所は受付が引く場所");
  assert.ok(cloud.includes("既定のブランチ"), "workflow を既定のブランチに置く手順");
  assert.ok(cloud.includes("https://github.com/apps/claude"), "Claude の GitHub アプリを入れる手順");
});

test("D1-7: README に npm install -g と npx の手順と前提が書いてある", () => {
  const install = section(read("README.md"), "## 入れ方");
  assert.ok(install.includes("npm install -g github:spin-dd/slackbot#<タグ>"));
  assert.ok(install.includes("npx github:spin-dd/slackbot"));
  for (const pre of ["Node.js", "git", "PC の形では `gh`"]) assert.ok(install.includes(pre), `前提 ${pre} が無い`);
});

test("D1-12: docs/INSTALL.md に、PC の形とクラウドの形の手順ごとのコマンドと期待する結果・利用者が操作する段階・`check --offline` の診断があり、README と AGENTS.md から辿れる", () => {
  const guide = read("docs/INSTALL.md");
  // 手順ごとに、走らせるコマンドとその結果の文（同じ手順の中）。
  const forms: [string, string[]][] = [
    ["## PC の形", ["spin-slackbot init", "作成または既存ファイルの保持が表示されます", "spin-slackbot check --offline", "終了コード 0 を確認します", "spin-slackbot start", "Slack に接続し、依頼を待機します", "gh auth login", "claude auth login", "`SLACK_BOT_TOKEN`"]],
    ["## クラウドの形", ["spin-slackbot init --cloud", "作成または既存ファイルの保持が表示されれば次に進みます", "spin-slackbot check --cloud --offline", "終了コード 0 を確認します", "spin-slackbot cloud deploy", "表示された受付 URL", "wrangler login", "`GITHUB_TOKEN`"]],
  ];
  for (const [heading, needles] of forms) {
    const text = section(guide, heading);
    for (const needle of needles) assert.ok(text.includes(needle), `${heading} に ${needle} が無い`);
    assert.ok(text.includes("```sh"), `${heading} に走らせるコマンドのコードブロックが無い`);
    assert.ok(text.includes("**人に頼む**"), `${heading} に利用者が操作する段階（人に頼む）が無い`);
  }
  assert.ok(read("README.md").includes("(docs/INSTALL.md)"), "README から辿れる");
  assert.ok(read("AGENTS.md").includes("(docs/INSTALL.md)"), "AGENTS.md から辿れる");
});

test("D1-13: README の注意に、作業のリポジトリに CLAUDE.md があると AGENTS.md が読まれないことと、CLAUDE.md に @AGENTS.md を書いて読み込む案内がある", () => {
  const notes = section(read("README.md"), "## 注意");
  const item = notes.split("\n").find((l) => l.startsWith("- ") && l.includes("`CLAUDE.md`"));
  assert.ok(item !== undefined, "注意に CLAUDE.md の項目が無い");
  assert.ok(item.includes("`AGENTS.md` は読まれない"), "AGENTS.md が読まれないこと");
  assert.ok(item.includes("`@AGENTS.md`"), "@AGENTS.md を書いて読み込む案内");
  assert.ok(item.includes("が無いときだけ `AGENTS.md` を読む"), "既定では CLAUDE.md が無いときだけ AGENTS.md を読むという条件");
});

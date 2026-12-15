import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EXIT_USAGE, main } from "../src/cli.js";
import { TEMPLATES, createNodeInitFs, createTemplates, nodeInitFs, type InitFs } from "../src/init.js";

// .build/test/init.test.js から見たリポジトリの根。
const root = fileURLToPath(new URL("../..", import.meta.url));

function tempHome(t: { after(fn: () => void): void }): string {
  const home = mkdtempSync(join(tmpdir(), "slackbot-init-"));
  t.after(() => {
    chmodTree(home);
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}

// 書けなくしたフォルダも消せるように、持ち主の権限を戻す。
function chmodTree(dir: string): void {
  try {
    chmodSync(dir, 0o700);
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) chmodTree(join(dir, e.name));
  } catch {
    // 無ければよい
  }
}

function run(argv: string[], home: string, initFs?: InitFs) {
  let stdout = "";
  let stderr = "";
  const env = initFs ? { home, initFs } : { home };
  const code = main(argv, { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) }, env);
  return { code, stdout, stderr };
}

/** フォルダの中を、相対パスの並びにする（中身の比べ用）。 */
function listTree(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
}

const pcDir = (home: string) => join(home, ".config", "slackbot");
const cloudDir = (home: string) => join(home, ".config", "slackbot", "cloud");

test("C1-1: 設定のフォルダが無ければ、フォルダと .env・channels.yml を作り、場所を表示して 0 で終わる", (t) => {
  const home = tempHome(t);
  assert.equal(existsSync(join(home, ".config")), false);
  const result = run(["init"], home);
  assert.equal(result.code, 0);
  assert.equal(statSync(pcDir(home)).isDirectory(), true);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), TEMPLATES.pc.env);
  assert.equal(readFileSync(join(pcDir(home), "channels.yml"), "utf8"), TEMPLATES.pc.channels);
  for (const p of [pcDir(home), join(pcDir(home), ".env"), join(pcDir(home), "channels.yml")]) {
    assert.ok(result.stdout.includes(p), `場所が表示されていない: ${p}\n${result.stdout}`);
  }
  assert.equal(result.stderr, "");
  // 秘密を書くファイルは持ち主だけが読み書きできる。
  assert.equal(statSync(join(pcDir(home), ".env")).mode & 0o077, 0);
});

test("C1-2: .env に秘密を書いてあれば、.env を変えずに残したことを表示して 0 で終わる", (t) => {
  const home = tempHome(t);
  mkdirSync(pcDir(home), { recursive: true });
  const secret = "SLACK_BOT_TOKEN=xoxb-written-secret\nSLACK_APP_TOKEN=xapp-written-secret\nTIME_LIMIT_MINUTES=45\n";
  writeFileSync(join(pcDir(home), ".env"), secret);
  const result = run(["init"], home);
  assert.equal(result.code, 0);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), secret);
  assert.match(result.stdout, /残した/);
  assert.ok(result.stdout.includes(join(pcDir(home), ".env")));
  // 秘密の値を表示しない。
  assert.doesNotMatch(result.stdout + result.stderr, /written-secret/);
});

test("C1-3: .env だけがあれば、channels.yml だけを作る", (t) => {
  const home = tempHome(t);
  mkdirSync(pcDir(home), { recursive: true });
  writeFileSync(join(pcDir(home), ".env"), "SLACK_BOT_TOKEN=x\n");
  const result = run(["init"], home);
  assert.equal(result.code, 0);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), "SLACK_BOT_TOKEN=x\n");
  assert.equal(readFileSync(join(pcDir(home), "channels.yml"), "utf8"), TEMPLATES.pc.channels);
  assert.deepEqual(listTree(pcDir(home)), [".env", "channels.yml"]);
  assert.match(result.stdout, new RegExp(`作った: ${escape(join(pcDir(home), "channels.yml"))}`));
  assert.doesNotMatch(result.stdout, new RegExp(`作った: ${escape(join(pcDir(home), ".env"))}`));
});

test("C1-4: 入れ直した後も、設定は ~/.config/slackbot/ に残り、入れた先のフォルダには何も置かれない", (t) => {
  const home = tempHome(t);
  const work = mkdtempSync(join(tmpdir(), "slackbot-install-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const cwd = join(work, "cwd");
  mkdirSync(cwd);
  const built = join(root, ".build", "src");
  // 入れる: ビルドした物を、入れた先のフォルダ（dist/）として置く。
  const install = () => {
    const dest = join(work, "installed");
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest);
    writeFileSync(join(dest, "package.json"), JSON.stringify({ name: "slackbot", type: "module", bin: { "spin-slackbot": "dist/bin.js" } }));
    cpSync(built, join(dest, "dist"), { recursive: true });
    return dest;
  };
  const runBin = (dest: string) =>
    spawnSync(process.execPath, [join(dest, "dist", "bin.js"), "init"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home },
    });

  let dest = install();
  const first = runBin(dest);
  assert.equal(first.status, 0, first.stderr);
  // 利用者が秘密を書いた。
  const secret = "SLACK_BOT_TOKEN=xoxb-kept\nSLACK_APP_TOKEN=xapp-kept\nTIME_LIMIT_MINUTES=30\n";
  writeFileSync(join(pcDir(home), ".env"), secret);
  const installedFiles = listTree(dest);

  dest = install(); // 入れ直す（入れた先のフォルダは置き換わる）
  const again = runBin(dest);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), secret);
  assert.equal(readFileSync(join(pcDir(home), "channels.yml"), "utf8"), TEMPLATES.pc.channels);
  assert.deepEqual(listTree(dest), installedFiles, "入れた先のフォルダに何かが置かれた");
  for (const name of [".env", "channels.yml"]) {
    assert.equal(listTree(dest).some((p) => p.endsWith(name)), false, `入れた先に ${name} がある`);
  }
  assert.deepEqual(listTree(cwd), [], "cwd に何かが置かれた");
});

test("C1-5: spin-slackbot init --cloud は cloud/ に .env・channels.yml を作り、channels.yml に実行の方法の欄が無い", (t) => {
  const home = tempHome(t);
  const result = run(["init", "--cloud"], home);
  assert.equal(result.code, 0);
  assert.equal(readFileSync(join(cloudDir(home), ".env"), "utf8"), TEMPLATES.cloud.env);
  const channels = readFileSync(join(cloudDir(home), "channels.yml"), "utf8");
  assert.equal(channels, TEMPLATES.cloud.channels);
  const keys = yamlKeys(channels);
  assert.equal(keys.includes("mode"), false, `実行の方法の欄がある: ${keys.join(", ")}`);
  assert.equal(keys.includes("workdir"), false, `作業フォルダの欄がある: ${keys.join(", ")}`);
  assert.doesNotMatch(channels, /実行の方法:/);
  // PC の形の雛形は作らない。
  assert.deepEqual(listTree(pcDir(home)), ["cloud", join("cloud", ".env"), join("cloud", "channels.yml")].sort());
  assert.ok(result.stdout.includes(cloudDir(home)));
});

test("C1-6: channels.yml の雛形の先頭に、許可リストの欄とその説明がある（PC の形とクラウドの形）", (t) => {
  const home = tempHome(t);
  assert.equal(run(["init"], home).code, 0);
  assert.equal(run(["init", "--cloud"], home).code, 0);
  for (const dir of [pcDir(home), cloudDir(home)]) {
    const lines = readFileSync(join(dir, "channels.yml"), "utf8").split("\n");
    assert.match(lines[0] ?? "", /^# 許可リスト: .*メンバー ID/, `${dir}: 1 行目が許可リストの説明でない`);
    assert.equal(lines[1], "allowed_users:", `${dir}: 2 行目が許可リストの欄でない`);
    assert.equal(yamlKeys(lines.join("\n"))[0], "allowed_users");
  }
});

test("C1-7: 雛形の欄の名前が、.env.example と README の欄の名前と、PC の形とクラウドの形のそれぞれで同じ", () => {
  const readme = readFileSync(join(root, "README.md"), "utf8");
  const forms = [
    { form: "pc" as const, example: ".env.example", heading: "### PC の形" },
    { form: "cloud" as const, example: join("cloud", ".env.example"), heading: "### クラウドの形" },
  ];
  for (const { form, example, heading } of forms) {
    const templateEnv = envNames(TEMPLATES[form].env);
    const exampleEnv = envNames(readFileSync(join(root, example), "utf8"));
    const section = readmeSection(readme, heading);
    const readmeEnv = readmeTableNames(section, "`.env`");
    assert.ok(templateEnv.length > 0);
    assert.deepEqual(exampleEnv, templateEnv, `${form}: .env.example と雛形の .env`);
    assert.deepEqual(readmeEnv, templateEnv, `${form}: README と雛形の .env`);
    // channels.yml の欄は .env.example に無いので、雛形と README で比べる。
    const templateKeys = [...new Set(yamlKeys(TEMPLATES[form].channels))].sort();
    const readmeKeys = readmeTableNames(section, "`channels.yml`");
    assert.ok(templateKeys.length > 0);
    assert.deepEqual(readmeKeys, templateKeys, `${form}: README と雛形の channels.yml`);
  }
});

test("C1-8: ~/.config/ に書き込めなければ、知らせて 0 以外で終わり、ファイルもフォルダも作らない", (t) => {
  const home = tempHome(t);
  const config = join(home, ".config");
  mkdirSync(config);
  chmodSync(config, 0o555);
  const before = listTree(home);
  for (const argv of [["init"], ["init", "--cloud"]]) {
    const result = run(argv, home);
    assert.notEqual(result.code, 0);
    assert.notEqual(result.code, EXIT_USAGE);
    assert.match(result.stderr, /書けない/);
    assert.ok(result.stderr.includes(pcDir(home)), result.stderr);
    assert.equal(result.stdout, "");
    assert.deepEqual(listTree(home), before);
  }
});

test("C1-8: フォルダを作れた後でファイルが書けなくても、この実行で作ったものを全部消して 0 以外で終わる", (t) => {
  const home = tempHome(t);
  // 本物の open で channels.yml を作り、書く段で失敗させる（1 つ目の .env は書ける）。
  let calls = 0;
  const failing = createNodeInitFs({
    write(fd, text) {
      calls += 1;
      if (calls === 2) throw Object.assign(new Error("no space"), { code: "ENOSPC" });
      writeSync(fd, text);
    },
  });
  const result = run(["init", "--cloud"], home, failing);
  assert.equal(calls, 2);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /ENOSPC/);
  assert.deepEqual(listTree(home), [], "作ったファイルかフォルダが残った");
});

test("C1-1: 見た後で他が同じフォルダを作っても（同時の init）、それを使って雛形を作り 0 で終わる", (t) => {
  const home = tempHome(t);
  // ~/.config を「無い」と見た後、mkdir の直前に他が作る。
  const racing: InitFs = {
    ...nodeInitFs,
    mkdir(path) {
      if (path === join(home, ".config")) mkdirSync(path);
      nodeInitFs.mkdir(path);
    },
  };
  const result = run(["init"], home, racing);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readFileSync(join(pcDir(home), "channels.yml"), "utf8"), TEMPLATES.pc.channels);
});

test("C1-8: 同時の init の片方が書けずに止まっても、もう片方が作ったファイルとフォルダは消さず、手で消すよう案内しない", (t) => {
  const home = tempHome(t);
  let other: ReturnType<typeof createTemplates> | undefined;
  // A が .env を書いている途中で B（ふつうの init）が走り切り、その後で A の書く段が失敗する。
  const failingA = createNodeInitFs({
    write() {
      other = createTemplates(home, "pc");
      throw Object.assign(new Error("no space"), { code: "ENOSPC" });
    },
  });
  const a = run(["init"], home, failingA);
  assert.notEqual(a.code, 0);
  assert.doesNotMatch(a.stderr, /手で消す/);
  // B は書きかけの .env を見ず、2 つとも作った。A の巻き戻しはそれを消していない。
  assert.ok(other?.ok);
  assert.deepEqual(other.ok ? other.kept : undefined, []);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), TEMPLATES.pc.env);
  assert.equal(readFileSync(join(pcDir(home), "channels.yml"), "utf8"), TEMPLATES.pc.channels);
  assert.deepEqual(listTree(pcDir(home)), [".env", "channels.yml"]);
});

test("C1-8: 2 つ目のファイルを書いている間に同時の init が走り切っても、止まった側はもう片方のファイルを消さない", (t) => {
  const home = tempHome(t);
  let other: ReturnType<typeof createTemplates> | undefined;
  let calls = 0;
  // A は .env を書き切り、channels.yml を書く段で、B（ふつうの init）が走り切ってから失敗する。
  const failingA = createNodeInitFs({
    write(fd, text) {
      calls += 1;
      if (calls === 2) {
        other = createTemplates(home, "pc");
        throw Object.assign(new Error("no space"), { code: "ENOSPC" });
      }
      writeSync(fd, text);
    },
  });
  const a = run(["init"], home, failingA);
  assert.equal(calls, 2);
  assert.notEqual(a.code, 0);
  assert.ok(other?.ok);
  // A はまだ何も置いていなかったので、B は 2 つとも作り、A の巻き戻しはそれを消さない。
  assert.deepEqual(other.ok ? [other.created.length, other.kept] : undefined, [2, []]);
  assert.deepEqual(listTree(pcDir(home)), [".env", "channels.yml"]);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), TEMPLATES.pc.env);
});

test("C1-1: 雛形は置けたが一時のファイルを消せなければ、作ったと言わずに、それを手で消すよう知らせる", (t) => {
  const home = tempHome(t);
  const stuck = createNodeInitFs({
    unlink(path) {
      if (path.endsWith(".tmp")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      rmSync(path);
    },
  });
  const result = run(["init"], home, stuck);
  assert.equal(result.code, 0);
  assert.deepEqual(listTree(pcDir(home)).filter((p) => !p.endsWith(".tmp")), [".env", "channels.yml"]);
  const tmps = listTree(pcDir(home)).filter((p) => p.endsWith(".tmp"));
  assert.equal(tmps.length, 2);
  for (const tmp of tmps) {
    assert.ok(result.stdout.includes(`手で消す: ${join(pcDir(home), tmp)}`), result.stdout);
    assert.doesNotMatch(result.stdout, new RegExp(`作った: ${escape(join(pcDir(home), tmp))}`));
  }
});

test("C1-8: 書けなくても、前からあったファイルとフォルダは消さない", (t) => {
  const home = tempHome(t);
  mkdirSync(pcDir(home), { recursive: true });
  writeFileSync(join(pcDir(home), ".env"), "SLACK_BOT_TOKEN=x\n");
  const failing: InitFs = {
    ...nodeInitFs,
    prepare(path, text, onTmp) {
      if (path.endsWith("channels.yml")) throw Object.assign(new Error("denied"), { code: "EACCES" });
      nodeInitFs.prepare(path, text, onTmp);
    },
  };
  const result = run(["init"], home, failing);
  assert.notEqual(result.code, 0);
  assert.deepEqual(listTree(home), [".config", join(".config", "slackbot"), join(".config", "slackbot", ".env")].sort());
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), "SLACK_BOT_TOKEN=x\n");
});

test("C1-8: 前からある .env を残した後で、2 つ目のファイルを置けなくても（EEXIST 以外）、巻き戻しで .env を消さない", (t) => {
  const home = tempHome(t);
  mkdirSync(pcDir(home), { recursive: true });
  const secret = "SLACK_BOT_TOKEN=xoxb-kept-secret\n";
  writeFileSync(join(pcDir(home), ".env"), secret);
  // .env は置く段で EEXIST（残した）になり、channels.yml は置く段で EEXIST 以外の失敗にする。
  const published: string[] = [];
  const failing: InitFs = {
    ...nodeInitFs,
    publish(tmp, path) {
      published.push(path);
      if (path.endsWith("channels.yml")) throw Object.assign(new Error("i/o error"), { code: "EIO" });
      nodeInitFs.publish(tmp, path);
    },
  };
  const result = run(["init"], home, failing);
  // 2 つとも置く段まで来た（.env を残した後で、channels.yml で止まった）。
  assert.deepEqual(published, [join(pcDir(home), ".env"), join(pcDir(home), "channels.yml")]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /EIO/);
  assert.equal(readFileSync(join(pcDir(home), ".env"), "utf8"), secret);
  assert.deepEqual(listTree(home), [".config", join(".config", "slackbot"), join(".config", "slackbot", ".env")].sort());
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** .env の欄の名前（cli.md の読み方: export を無視し、# の行と空行を読み飛ばす）。 */
function envNames(text: string): string[] {
  const names = new Set<string>();
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    assert.ok(eq > 0, `= の無い行: ${raw}`);
    names.add(line.slice(0, eq).trim());
  }
  return [...names].sort();
}

/** channels.yml の欄の名前（コメントを除いた、行頭の `名前:` と並びの項目の `- 名前:`）。 */
function yamlKeys(text: string): string[] {
  const keys: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(?:-\s+)?([A-Za-z_][A-Za-z0-9_]*):(?:\s|$)/.exec(line);
    if (m && !line.trim().startsWith("#")) keys.push(m[1] as string);
  }
  return keys;
}

/** README の、見出しから次の同じか上の見出しまで。 */
function readmeSection(readme: string, heading: string): string {
  const lines = readme.split("\n");
  const start = lines.indexOf(heading);
  assert.ok(start >= 0, `README に見出しが無い: ${heading}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,3} /.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** 節の中の、`label` で始まる行から次のラベル（`で始まる行）までの、表の本文の行の第 1 列の名前。名前の取れない行は落とす。 */
function readmeTableNames(section: string, label: string): string[] {
  const lines = section.split("\n");
  const start = lines.findIndex((l) => l.startsWith(label));
  assert.ok(start >= 0, `README の節に ${label} の表が無い`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith("`"));
  const names: string[] = [];
  for (const line of end < 0 ? rest : rest.slice(0, end)) {
    if (!line.startsWith("|")) continue;
    const first = (line.split("|")[1] ?? "").trim();
    if (first === "欄" || /^:?-+:?$/.test(first)) continue; // 見出しの行と区切りの行
    const name = first.replace(/^`(.*)`$/, "$1");
    assert.match(name, /^[A-Za-z_][A-Za-z0-9_]*$/, `README の ${label} の表の行から欄の名前が取れない: ${line}`);
    names.push(name);
  }
  return names.sort();
}

// 設定と秘密のフォルダ（~/.config/slackbot/）を読む口。中身（雛形・項目）は機能の Issue（C1）が作る。
// 入れた先のフォルダ（npm が置いた dist/ の隣）と cwd には置かないし、そこから読まない。
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

/** ホームのフォルダから、設定のフォルダの絶対パスを作る。 */
export function configDir(home: string): string {
  if (home === "") throw new Error("ホームのフォルダが分からないので、設定のフォルダを決められない");
  return join(home, ".config", "slackbot");
}

export interface ConfigStore {
  /** 設定のフォルダの絶対パス。 */
  readonly dir: string;
  /** 設定のフォルダの中のファイルを読む。無ければ undefined。 */
  read(name: string): Promise<string | undefined>;
}

export interface ConfigStoreOptions {
  home?: string;
  readText?: (path: string) => Promise<string>;
}

export function createConfigStore(options: ConfigStoreOptions = {}): ConfigStore {
  const dir = configDir(options.home ?? homedir());
  const readText = options.readText ?? ((path: string) => readFile(path, "utf8"));
  return {
    dir,
    async read(name) {
      if (name === "" || basename(name) !== name || name === "." || name === "..") {
        throw new Error(`設定のファイルの名前が正しくない: ${name}`);
      }
      try {
        return await readText(join(dir, name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
  };
}

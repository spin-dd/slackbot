// 設定と秘密のフォルダ（~/.config/slackbot/）を読む口。中身（雛形・項目）は機能の Issue（C1）が作る。
// 入れた先のフォルダ（npm が置いた dist/ の隣）と cwd には置かないし、そこから読まない。
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
/** ホームのフォルダから、設定のフォルダの絶対パスを作る。 */
export function configDir(home) {
    if (home === "" || !isAbsolute(home)) {
        throw new Error(`ホームのフォルダが絶対パスでないので、設定のフォルダを決められない: ${JSON.stringify(home)}`);
    }
    return join(home, ".config", "slackbot");
}
export function createConfigStore(options = {}) {
    const dir = configDir(options.home ?? homedir());
    const readText = options.readText ?? ((path) => readFile(path, "utf8"));
    return {
        dir,
        async read(name) {
            const path = resolve(dir, name);
            const rel = relative(dir, path);
            if (name === "" || isAbsolute(name) || rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
                throw new Error(`設定のフォルダの中のファイルを指していない: ${name}`);
            }
            try {
                return await readText(path);
            }
            catch (error) {
                if (error.code === "ENOENT")
                    return undefined;
                throw error;
            }
        },
    };
}

import { execFile } from "node:child_process";

export type WindowsCommand = (program: string, args: string[]) => Promise<string>;

export const runWindowsCommand: WindowsCommand = (program, args) =>
  new Promise((resolve, reject) => {
    execFile(program, args, { timeout: 5_000, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

export async function windowsStartedAt(run: WindowsCommand, pid: number): Promise<Date | undefined> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
  try {
    const stdout = await run("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      "(Get-Process -Id " + pid + " -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')",
    ]);
    const date = new Date(stdout.trim());
    return Number.isNaN(date.getTime()) ? undefined : date;
  } catch {
    return undefined;
  }
}

export async function stopWindowsTree(run: WindowsCommand, pid: number): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return;
  await run("taskkill.exe", ["/PID", String(pid), "/T", "/F"]);
}

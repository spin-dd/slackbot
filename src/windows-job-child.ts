import { spawn } from "node:child_process";
import { WINDOWS_JOB_REQUEST } from "./windows-job.js";

const request = process.env[WINDOWS_JOB_REQUEST];
delete process.env[WINDOWS_JOB_REQUEST];

if (request === undefined) process.exit(1);

const { command, args } = JSON.parse(Buffer.from(request, "base64").toString("utf8")) as {
  command: string;
  args: string[];
};

function runCommand(): void {
  const child = spawn(command, args, { stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
  child.stdin.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") {
      console.error(error.message);
      process.exit(1);
    }
  });
  child.once("exit", (code) => process.exit(code ?? 1));
  child.once("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  process.stdin.pipe(child.stdin);
}

const utf8Bom = [0xef, 0xbb, 0xbf];
let bomBytes = 0;

function resumeAfterAssignment(): void {
  let byte: Buffer | null;
  while ((byte = process.stdin.read(1) as Buffer | null) !== null) {
    if (byte[0] === 1 && (bomBytes === 0 || bomBytes === utf8Bom.length)) {
      process.stdin.off("readable", resumeAfterAssignment);
      runCommand();
      return;
    }
    if (bomBytes === utf8Bom.length || byte[0] !== utf8Bom[bomBytes]) process.exit(1);
    bomBytes++;
  }
}

process.stdin.on("readable", resumeAfterAssignment);

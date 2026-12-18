import { win32 } from "node:path";
import { fileURLToPath } from "node:url";

export const WINDOWS_POWERSHELL = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
export const WINDOWS_JOB_REQUEST = "SPIN_SLACKBOT_WINDOWS_JOB";

const supervisor = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

public static class SlackbotJob {
    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
        public ulong ReadOperations, WriteOperations, OtherOperations;
        public ulong ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int category, ref Limits limits, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool QueryInformationJobObject(IntPtr job, int category, out Accounting data, uint size, IntPtr written);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr job, uint code);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);

    const int BasicAccountingInformation = 1;
    const int ExtendedLimitInformation = 9;
    const uint KillOnJobClose = 0x2000;

    public static int Run(string node, string bridge) {
        Stream input = Console.OpenStandardInput();
        BinaryReader reader = new BinaryReader(input);
        byte[] header = reader.ReadBytes(sizeof(int));
        if (header.Length == 0) return 1;
        int size = BitConverter.ToInt32(header, 0);
        byte[] prompt = reader.ReadBytes(size);
        if (prompt.Length != size) return 1;

        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        try {
            Limits limits = new Limits { Flags = KillOnJobClose };
            if (!SetInformationJobObject(job, ExtendedLimitInformation, ref limits, (uint)Marshal.SizeOf(typeof(Limits))))
                throw new Win32Exception();
            return RunBridge(job, node, bridge, prompt, input);
        } finally {
            CloseHandle(job);
        }
    }

    static int RunBridge(IntPtr job, string node, string bridge, byte[] prompt, Stream input) {
        ProcessStartInfo start = new ProcessStartInfo(node, "\"" + bridge + "\"") {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using (Process child = Process.Start(start))
        using (EventWaitHandle finished = new EventWaitHandle(false, EventResetMode.ManualReset)) {
            finished.SafeWaitHandle = new Microsoft.Win32.SafeHandles.SafeWaitHandle(child.Handle, false);
            ManualResetEvent cancelled = new ManualResetEvent(false);
            Stream toChild = child.StandardInput.BaseStream;
            if (!AssignProcessToJobObject(job, child.Handle)) {
                int error = Marshal.GetLastWin32Error();
                toChild.Close();
                throw new Win32Exception(error);
            }

            Task output = child.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
            Task errors = child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
            Task.Factory.StartNew(delegate {
                try { input.ReadByte(); }
                catch (IOException) { }
                cancelled.Set();
            }, TaskCreationOptions.LongRunning);
            Task writePrompt = Task.Factory.StartNew(delegate {
                try {
                    using (toChild) {
                        if (cancelled.WaitOne(0)) return;
                        toChild.WriteByte(1);
                        toChild.Write(prompt, 0, prompt.Length);
                    }
                } catch (IOException) { }
            }, TaskCreationOptions.LongRunning);

            int result = WaitHandle.WaitAny(new WaitHandle[] { cancelled, finished });
            int code = result == 0 ? 1 : child.ExitCode;
            if (!TerminateJobObject(job, 1)) throw new Win32Exception();
            WaitUntilEmpty(job);
            Task.WaitAll(output, errors, writePrompt);
            return code;
        }
    }

    static void WaitUntilEmpty(IntPtr job) {
        uint size = (uint)Marshal.SizeOf(typeof(Accounting));
        while (true) {
            Accounting data;
            if (!QueryInformationJobObject(job, BasicAccountingInformation, out data, size, IntPtr.Zero))
                throw new Win32Exception();
            if (data.ActiveProcesses == 0) return;
            Thread.Sleep(10);
        }
    }
}
'@
$request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:SPIN_SLACKBOT_WINDOWS_JOB)) | ConvertFrom-Json
try {
    $status = [SlackbotJob]::Run($request.node, $request.bridge)
    exit $status
} catch {
    [Console]::Error.WriteLine($_.Exception.ToString())
    exit 1
}
`;

export const windowsJobArgs = ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(supervisor, "utf16le").toString("base64")];

export function windowsJobRequest(command: string, args: readonly string[]): string {
  const bridge = fileURLToPath(new URL("./windows-job-child.js", import.meta.url));
  const request = { node: process.execPath, bridge, command, args };
  return Buffer.from(JSON.stringify(request), "utf8").toString("base64");
}

export function writeWindowsJobInput(input: NodeJS.WritableStream, prompt: string): void {
  const body = Buffer.from(prompt);
  const size = Buffer.alloc(4);
  size.writeInt32LE(body.length);
  input.write(Buffer.concat([size, body]));
}

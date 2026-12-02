import { execFile, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const TOOL_TIMEOUT_MS = 10_000;
// WMI (Get-CimInstance) was given up on: in tests it stalled for over a minute under load. A
// Toolhelp snapshot compiled through Add-Type takes about half a second and needs no service.
const LIST_TIMEOUT_MS = 30_000;
const TERM_GRACE_MS = 2000;
const EXIT_TIMEOUT_MS = 5000;

const isWindows = process.platform === 'win32';
// Absolute paths, so a planted taskkill.exe in the working directory or PATH is never run.
const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const TASKKILL = path.join(system32, 'taskkill.exe');
const POWERSHELL = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const LIST_PROCESSES_SOURCE = `
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class PulseProcessList {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public uint Size, Usage, Pid;
    public IntPtr HeapId;
    public uint ModuleId, Threads, ParentPid;
    public int PriorityBase;
    public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string ExeFile;
  }

  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  // One line per process: pid, parent pid, creation time in Unix ms (0 when it cannot be read).
  public static string List() {
    IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
    if (snapshot == new IntPtr(-1)) throw new InvalidOperationException("no process snapshot");
    var lines = new StringBuilder();
    try {
      var entry = new Entry();
      entry.Size = (uint)Marshal.SizeOf(typeof(Entry));
      for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) {
        long createdMs = 0;
        IntPtr process = OpenProcess(0x1000, false, entry.Pid);
        if (process != IntPtr.Zero) {
          long created, exited, kernel, user;
          if (GetProcessTimes(process, out created, out exited, out kernel, out user) && created > 0) {
            createdMs = (created - 116444736000000000L) / 10000;
          }
          CloseHandle(process);
        }
        lines.Append(entry.Pid).Append(' ').Append(entry.ParentPid).Append(' ').Append(createdMs).AppendLine();
      }
    } finally {
      CloseHandle(snapshot);
    }
    return lines.ToString();
  }
}
`;
// Encoded, because powershell.exe mangles double quotes inside a -Command argument.
const LIST_PROCESSES = Buffer.from(
  `Add-Type -TypeDefinition @'${LIST_PROCESSES_SOURCE}'@\n[PulseProcessList]::List()`,
  'utf16le'
).toString('base64');

interface ProcessRow {
  pid: number;
  ppid: number;
  createdAt: number;
}

/**
 * Descendants of a process that already exited. Children must be younger than `rootStartedAt`; if
 * the root pid is in use again its children cannot be told apart, so nothing is returned.
 */
export function orphansOf(rows: readonly ProcessRow[], rootPid: number, rootStartedAt: number): number[] {
  if (rows.some((row) => row.pid === rootPid)) return [];
  const childrenOf = new Map<number, number[]>();
  for (const { pid, ppid, createdAt } of rows) {
    if (createdAt < rootStartedAt) continue;
    const siblings = childrenOf.get(ppid);
    if (siblings) siblings.push(pid);
    else childrenOf.set(ppid, [pid]);
  }
  const found = new Set<number>();
  const pending = [rootPid];
  for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
    for (const child of childrenOf.get(pid) ?? []) {
      if (found.has(child)) continue;
      found.add(child);
      pending.push(child);
    }
  }
  return [...found];
}

/** False when some tree was not killed, for example because its root had already exited. */
async function taskkill(pids: readonly number[]): Promise<boolean> {
  if (pids.length === 0) return true;
  const args = [...pids.flatMap((pid) => ['/PID', String(pid)]), '/T', '/F'];
  try {
    await execFileAsync(TASKKILL, args, { windowsHide: true, timeout: TOOL_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
  }
}

export function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    child.once('exit', onExit);
  });
}

/**
 * Kills a child and its descendants; on POSIX the child must lead its own process group. Throws
 * when the child is still running afterwards. False means the child had exited first, so what it
 * left behind needs killOrphans().
 */
export async function killTree(child: ChildProcess): Promise<boolean> {
  const { pid } = child;
  if (pid === undefined) return true;
  let complete = true;
  if (isWindows) {
    complete = !hasExited(child) && (await taskkill([pid]));
  } else {
    signalGroup(pid, 'SIGTERM');
    await waitForExit(child, TERM_GRACE_MS);
    signalGroup(pid, 'SIGKILL');
  }
  if (!(await waitForExit(child, EXIT_TIMEOUT_MS))) throw new Error(`Process ${pid} could not be stopped.`);
  return complete;
}

/** Cleans up what a process left behind when it exited on its own. */
export async function killOrphans(rootPid: number, rootStartedAt: number): Promise<void> {
  if (!isWindows) {
    signalGroup(rootPid, 'SIGKILL');
    return;
  }
  const { stdout } = await execFileAsync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', LIST_PROCESSES], {
    windowsHide: true,
    timeout: LIST_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
  });
  const rows = stdout
    .split(/\r?\n/)
    .map((line) => line.trim().split(' ').map(Number))
    .filter((cells) => cells.length === 3 && cells.every(Number.isFinite))
    .map(([pid = 0, ppid = 0, createdAt = 0]) => ({ pid, ppid, createdAt }));
  if (rows.length === 0) throw new Error('process list was empty');
  await taskkill(orphansOf(rows, rootPid, rootStartedAt));
}

/** For process 'exit' handlers, where only synchronous work runs. */
export function killTreeSync(pid: number): void {
  if (isWindows) spawnSync(TASKKILL, ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  else signalGroup(pid, 'SIGKILL');
}

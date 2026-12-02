import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import type { FocusStatus, KeyboardStatus } from '../../shared/library/state.js';

/** A helper that stopped reading must not buffer without limit. */
const MAX_PENDING_BYTES = 64 * 1024;
const EXIT_GRACE_MS = 1000;

export interface KeyboardBridgeOptions {
  scriptsDir: string;
  pythonBin?: string;
  /** Report keys instead of injecting them. */
  dryRun?: boolean;
  onChange?: () => void;
  /** Dry run only: what would have been injected. */
  onDryRunKey?: (key: string, down: boolean) => void;
}

/** Key names keyboard_bridge.py accepts; both sides read scripts/keyboard_keys.json. */
export function loadKeyVocabulary(scriptsDir: string): ReadonlySet<string> {
  const keys: unknown = JSON.parse(fs.readFileSync(path.join(scriptsDir, 'keyboard_keys.json'), 'utf8'));
  if (typeof keys !== 'object' || keys === null) throw new Error('keyboard_keys.json is not an object');
  return new Set(Object.keys(keys));
}

/** Node side of scripts/keyboard_bridge.py: key injection into, and focus of, one target process. */
export class KeyboardBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private currentStatus: KeyboardStatus = 'off';
  private currentFocus: FocusStatus | null = null;
  private error: string | null = null;
  private targetPid: number | null = null;
  private closed = false;
  private readonly lastKeys = new Map<number, readonly string[]>();

  constructor(private readonly options: KeyboardBridgeOptions) {}

  get status(): KeyboardStatus {
    return this.currentStatus;
  }

  get focus(): FocusStatus | null {
    return this.currentFocus;
  }

  get errorMessage(): string | null {
    return this.error;
  }

  start(): void {
    if (this.proc || this.closed) return;
    if (process.platform !== 'win32' && !this.options.dryRun) {
      this.update('unsupported', 'Keyboard injection is only implemented on Windows.');
      return;
    }
    const candidates = this.options.pythonBin
      ? [this.options.pythonBin]
      : process.platform === 'win32'
        ? ['py', 'python']
        : ['python3'];
    this.update('starting', null);
    this.spawnFirst(candidates);
  }

  /** Focuses the process's window and limits key injection to it; null releases everything. */
  setTarget(pid: number | null): void {
    this.targetPid = pid;
    this.lastKeys.clear();
    this.currentFocus = pid !== null && this.proc ? 'pending' : null;
    this.write({ target: pid });
  }

  /** `keys` is the complete sorted set the slot holds. */
  setKeys(slot: number, keys: readonly string[]): void {
    if ((this.lastKeys.get(slot) ?? []).join(' ') === keys.join(' ')) return;
    this.lastKeys.set(slot, keys);
    this.write({ slot, keys });
  }

  async close(): Promise<void> {
    this.closed = true;
    const proc = this.proc;
    this.proc = null;
    this.currentStatus = 'off';
    this.currentFocus = null;
    if (!proc) return;
    // Ending stdin makes the helper release its keys and exit; kill only if it hangs.
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => proc.kill(), EXIT_GRACE_MS);
      proc.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
      proc.stdin.end();
    });
  }

  private spawnFirst(candidates: readonly string[]): void {
    const [command, ...rest] = candidates;
    if (!command) {
      this.update('error', 'Python was not found; keyboard games and window focus are unavailable.');
      return;
    }
    const args = [path.join(this.options.scriptsDir, 'keyboard_bridge.py')];
    if (this.options.dryRun) args.push('--dry-run');
    const proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true });
    this.proc = proc;
    proc.stderr.resume();
    // Broken pipes are reported by 'close'; without a listener they would be uncaught exceptions.
    proc.stdin.on('error', () => undefined);
    readline.createInterface({ input: proc.stdout }).on('line', (line) => this.onLine(proc, line));
    proc.once('error', (err: NodeJS.ErrnoException) => {
      if (this.proc !== proc) return;
      this.proc = null;
      if (err.code === 'ENOENT') this.spawnFirst(rest);
      else this.update('error', err.message);
    });
    proc.once('close', () => {
      if (this.proc !== proc) return;
      this.proc = null;
      if (this.currentStatus === 'unsupported') return;
      this.update('error', this.error ?? 'The keyboard helper stopped.');
    });
  }

  private onLine(proc: ChildProcessWithoutNullStreams, line: string): void {
    let message: { status?: string; error?: string; type?: string; ok?: boolean; key?: string; down?: boolean };
    try {
      message = JSON.parse(line);
    } catch {
      return; // not a protocol line (Python warnings)
    }
    if (message.type === 'key' && message.key !== undefined) {
      // Also while closing, when the helper releases its keys.
      this.options.onDryRunKey?.(message.key, message.down === true);
    } else if (this.proc !== proc) {
      return;
    } else if (message.type === 'focus') {
      if (this.targetPid === null) return; // late message about the previous game
      this.currentFocus = message.ok ? 'focused' : 'click-the-game';
      this.options.onChange?.();
    } else if (message.status === 'ready') {
      this.update('ready', null);
      // Replays what was set while the helper was starting.
      if (this.targetPid !== null) this.write({ target: this.targetPid });
      for (const [slot, keys] of this.lastKeys) this.write({ slot, keys });
    } else if (message.status === 'unsupported') {
      this.update('unsupported', message.error ?? null);
    } else if (message.type === 'warning') {
      // The helper keeps running and must still get key releases.
      this.error = message.error ?? null;
      this.options.onChange?.();
    }
  }

  private update(status: KeyboardStatus, error: string | null): void {
    this.currentStatus = status;
    this.error = error;
    if (status === 'error' || status === 'unsupported') this.currentFocus = null;
    this.options.onChange?.();
  }

  private write(message: object): void {
    const stdin = this.proc?.stdin;
    if (!stdin?.writable || this.currentStatus !== 'ready') return;
    if (stdin.writableLength > MAX_PENDING_BYTES) {
      this.proc?.kill();
      return;
    }
    stdin.write(`${JSON.stringify(message)}\n`);
  }
}

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '../..'
);

export type BridgeStatus = 'ready' | 'monitor-only' | 'error';

export class WindowsGamepadBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private status: BridgeStatus = 'monitor-only';
  private message =
    'Monitor-only mode (to drive native PC AAA games like MK1/SF6/Tekken 8, install ViGEmBus v1.22.0 + `pip install vgamepad`).';

  start(): void {
    if (this.proc) return;
    if (process.platform !== 'win32') {
      this.status = 'monitor-only';
      this.message = 'Virtual Xbox driver bridge requires Windows host; running in live input monitor mode.';
      return;
    }

    const scriptPath = path.join(PROJECT_ROOT, 'scripts', 'vigem_bridge.py');
    if (!fs.existsSync(scriptPath)) {
      this.status = 'monitor-only';
      this.message = 'Bridge script missing; running in live input monitor mode.';
      return;
    }

    try {
      const proc = spawn('python', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = proc;

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk: string) => {
        for (const line of chunk.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as { status?: string; message?: string; error?: string };
            if (parsed.status === 'ready') {
              this.status = 'ready';
              this.message = parsed.message ?? 'ViGEmBus Xbox 360 Virtual Controllers Active';
            } else if (parsed.status === 'missing_vgamepad' || parsed.status === 'driver_error') {
              this.status = 'monitor-only';
              this.message = parsed.error ?? this.message;
            }
          } catch {
            // Ignore non-JSON log lines
          }
        }
      });

      proc.on('error', () => {
        this.status = 'monitor-only';
        this.message = 'Python not found on PATH; running live input monitor mode.';
        this.proc = null;
      });

      proc.on('exit', () => {
        this.proc = null;
      });
    } catch {
      this.status = 'monitor-only';
      this.proc = null;
    }
  }

  sendSlotState(payload: {
    slot: number;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
    buttons: Record<string, boolean>;
  }): void {
    if (!this.proc || this.status !== 'ready' || !this.proc.stdin.writable) return;
    try {
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch {
      // Ignore broken pipe on shutdown
    }
  }

  getStatus(): { driverStatus: BridgeStatus; driverMessage: string } {
    return { driverStatus: this.status, driverMessage: this.message };
  }

  close(): void {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // Ignore kill error
      }
      this.proc = null;
    }
  }
}

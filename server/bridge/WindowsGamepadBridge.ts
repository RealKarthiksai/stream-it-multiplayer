import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GamepadBridgeBackend, GamepadBridgePlatform } from '../../shared/types/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDefaultResourcesRoot(): string {
  if (process.env.PULSE_RESOURCES_DIR?.trim()) {
    return path.resolve(process.env.PULSE_RESOURCES_DIR.trim());
  }
  return path.resolve(
    __dirname,
    __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '../..'
  );
}

export type BridgeStatus = 'ready' | 'monitor-only' | 'error';

export interface GamepadSink {
  start(): void;
  sendSlotState(payload: {
    slot: number;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
    buttons: Record<string, boolean>;
  }): void;
  getStatus(): {
    driverStatus: BridgeStatus;
    driverMessage: string;
    platform: GamepadBridgePlatform;
    backend: GamepadBridgeBackend;
  };
  close(): void;
}

export interface GamepadBridgeOptions {
  platform?: NodeJS.Platform;
  resourcesDir?: string;
  pythonBin?: string;
}

export function normalizeBridgePlatform(platform: NodeJS.Platform): GamepadBridgePlatform {
  if (platform === 'win32' || platform === 'linux' || platform === 'darwin') {
    return platform;
  }
  return 'other';
}

export function getBridgeCapabilitySummary(rawPlatform: NodeJS.Platform = process.platform): {
  platform: GamepadBridgePlatform;
  backend: GamepadBridgeBackend;
  scriptName: string | null;
  defaultMessage: string;
  setupHint: string;
} {
  const platform = normalizeBridgePlatform(rawPlatform);
  if (platform === 'win32') {
    return {
      platform,
      backend: 'vigembus',
      scriptName: 'vigem_bridge.py',
      defaultMessage:
        'Monitor-only mode (to drive native PC games on Windows, install ViGEmBus v1.22.0 + `pip install vgamepad`).',
      setupHint: 'pip install vgamepad',
    };
  }
  if (platform === 'linux') {
    return {
      platform,
      backend: 'uinput',
      scriptName: 'uinput_bridge.py',
      defaultMessage:
        'Monitor-only mode (to drive native Linux games via /dev/uinput, enable uinput module + `pip install evdev`).',
      setupHint: 'pip install evdev',
    };
  }
  if (platform === 'darwin') {
    return {
      platform,
      backend: 'monitor-only',
      scriptName: null,
      defaultMessage:
        'macOS restricts unsigned virtual HID drivers without Apple DriverKit entitlements; running in Live Monitor & Web Arena mode.',
      setupHint: 'MONITOR ONLY',
    };
  }
  return {
    platform: 'other',
    backend: 'monitor-only',
    scriptName: null,
    defaultMessage: `Virtual controller kernel drivers are unavailable on ${rawPlatform}; running in Live Monitor mode.`,
    setupHint: 'MONITOR ONLY',
  };
}

export class WindowsGamepadBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private status: BridgeStatus = 'monitor-only';
  private readonly rawPlatform: NodeJS.Platform;
  private readonly platform: GamepadBridgePlatform;
  private readonly backend: GamepadBridgeBackend;
  private readonly scriptName: string | null;
  private readonly resourcesDir: string;
  private readonly pythonBin?: string;
  private message: string;

  constructor(options: GamepadBridgeOptions = {}) {
    this.rawPlatform = options.platform ?? process.platform;
    this.resourcesDir = options.resourcesDir ?? resolveDefaultResourcesRoot();
    this.pythonBin = options.pythonBin;

    const summary = getBridgeCapabilitySummary(this.rawPlatform);
    this.platform = summary.platform;
    this.backend = summary.backend;
    this.scriptName = summary.scriptName;
    this.message = summary.defaultMessage;
  }

  start(): void {
    if (this.proc) return;
    if (!this.scriptName) {
      this.status = 'monitor-only';
      return;
    }

    const scriptPath = path.join(this.resourcesDir, 'scripts', this.scriptName);
    if (!fs.existsSync(scriptPath)) {
      this.status = 'monitor-only';
      this.message = `Bridge script (${this.scriptName}) missing; running in live input monitor mode.`;
      return;
    }

    const pythonCmd = this.pythonBin ?? (this.platform === 'linux' ? 'python3' : 'python');

    try {
      const proc = spawn(pythonCmd, [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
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
              this.message =
                parsed.message ??
                (this.platform === 'linux'
                  ? 'Linux /dev/uinput Virtual Gamepad bridge active'
                  : 'ViGEmBus Xbox 360 Virtual Controllers Active');
            } else if (
              parsed.status === 'missing_vgamepad' ||
              parsed.status === 'missing_evdev' ||
              parsed.status === 'driver_error'
            ) {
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
        this.message = `${pythonCmd} not found on PATH; running live input monitor mode.`;
        if (this.proc === proc) this.proc = null;
      });

      proc.on('exit', () => {
        if (this.proc === proc) this.proc = null;
      });

      // Without a listener a broken pipe would be an uncaught exception.
      proc.stdin.on('error', () => {
        if (this.proc === proc) this.proc = null;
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

  getStatus(): {
    driverStatus: BridgeStatus;
    driverMessage: string;
    platform: GamepadBridgePlatform;
    backend: GamepadBridgeBackend;
  } {
    return {
      driverStatus: this.status,
      driverMessage: this.message,
      platform: this.platform,
      backend: this.status === 'ready' ? this.backend : 'monitor-only',
    };
  }

  close(): void {
    if (this.proc) {
      const proc = this.proc;
      this.proc = null;
      // Ending stdin lets the script apply the last pad states and exit; kill only if it hangs.
      proc.stdin.end();
      setTimeout(() => proc.kill(), 500).unref();
    }
  }
}

export { WindowsGamepadBridge as CrossPlatformGamepadBridge };

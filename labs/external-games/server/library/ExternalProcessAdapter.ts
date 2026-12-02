import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { HapticEventId } from '../../../../shared/haptics.js';
import type { AdapterCapabilities, GameAdapter, LaunchPlayer } from '../../shared/library/adapter.js';
import type { InputFrame } from '../../../../shared/library/inputFrame.js';
import { hasExited, killOrphans, killTree, killTreeSync } from './processTree.js';
import type { VirtualPadAdapter } from './VirtualPadAdapter.js';

export const MAX_RESTARTS = 2;
const RESTART_DELAY_MS = 500;

export type ProcessPhase = 'idle' | 'launching' | 'running' | 'restarting' | 'stopping' | 'stopped';
export type EndReason = 'quit' | 'crashed' | 'stopped';

/** From the host's games/local.json only. */
export interface ProcessSpec {
  exe: string;
  args: readonly string[];
  cwd: string;
}

export interface ExternalProcessOptions {
  id: string;
  spec: ProcessSpec;
  pads: VirtualPadAdapter;
  onPhase?: () => void;
  /** The game ended on its own, or after a teardown() that had failed; everything is cleaned up. */
  onEnded?: (reason: EndReason) => void;
  onWarning?: (message: string) => void;
}

interface GameRun {
  child: ChildProcess;
  pid: number;
  startedAt: number;
}

/** Supervises one native game: restart on crash, kill its whole tree on teardown. Single use. */
export class ExternalProcessAdapter implements GameAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  /** Set until the run's whole process tree is known to be gone. */
  private run: GameRun | null = null;
  private currentPhase: ProcessPhase = 'idle';
  private restartCount = 0;
  private recovery: Promise<void> = Promise.resolve();
  private tearingDown: Promise<void> | null = null;
  private readonly abort = new AbortController();

  constructor(private readonly options: ExternalProcessOptions) {
    this.id = options.id;
    this.capabilities = options.pads.capabilities;
  }

  get phase(): ProcessPhase {
    return this.currentPhase;
  }

  get restarts(): number {
    return this.restartCount;
  }

  async launch(players: readonly LaunchPlayer[]): Promise<void> {
    if (this.currentPhase !== 'idle') throw new Error('This adapter was already launched.');
    this.setPhase('launching');
    try {
      await this.options.pads.launch(players);
      await this.spawnGame();
    } catch (err) {
      await this.teardown();
      throw err;
    }
  }

  onInput(playerId: string, frame: InputFrame): void {
    this.options.pads.onInput(playerId, frame);
  }

  onHaptic(playerId: string, eventId: HapticEventId, intensity?: number): void {
    this.options.pads.onHaptic(playerId, eventId, intensity);
  }

  teardown(): Promise<void> {
    this.tearingDown ??= this.stop().catch((err: unknown) => {
      // The game is still running: the caller may try again, and its own exit also ends it.
      this.tearingDown = null;
      const child = this.run?.child;
      if (child && hasExited(child)) this.endAfterFailedTeardown();
      else child?.once('exit', () => this.endAfterFailedTeardown());
      throw err;
    });
    return this.tearingDown;
  }

  private async stop(): Promise<void> {
    this.setPhase('stopping');
    this.abort.abort();
    try {
      // A crash being handled may still be cleaning up; it cannot spawn after the abort.
      await this.recovery;
      const { run } = this;
      if (run) {
        if (!(await killTree(run.child))) await this.sweep(run);
        this.run = null;
      }
    } finally {
      await this.finish();
    }
  }

  private async finish(): Promise<void> {
    await this.options.pads.teardown();
    this.setPhase('stopped');
  }

  private endAfterFailedTeardown(): void {
    this.teardown().then(
      () => this.options.onEnded?.('stopped'),
      (err: unknown) => this.options.onWarning?.(`${this.id}: ${String(err)}`)
    );
  }

  /** Kills what an exited root left behind. */
  private async sweep(run: GameRun): Promise<void> {
    try {
      await killOrphans(run.pid, run.startedAt);
    } catch (err) {
      this.options.onWarning?.(`${this.id}: could not check for leftover processes: ${String(err)}`);
    }
  }

  private async spawnGame(): Promise<void> {
    this.abort.signal.throwIfAborted();
    const { exe, args, cwd } = this.options.spec;
    const startedAt = Date.now();
    const child = spawn(exe, [...args], {
      cwd,
      shell: false,
      windowsHide: false,
      stdio: 'ignore',
      // POSIX: own process group, so the whole tree can be signalled.
      detached: process.platform !== 'win32',
    });
    const { pid } = child;
    if (pid === undefined) {
      const [err] = (await once(child, 'error')) as [Error];
      throw err;
    }
    const run: GameRun = { child, pid, startedAt };
    this.run = run;
    child.on('error', (err) => this.options.onWarning?.(`${this.id}: ${err.message}`));
    const killOnServerExit = () => killTreeSync(pid);
    process.once('exit', killOnServerExit);
    child.once('exit', (code) => {
      process.off('exit', killOnServerExit);
      this.options.pads.setTarget(null);
      if (this.abort.signal.aborted) return;
      // From here recover() owns what the run left behind.
      if (this.run === run) this.run = null;
      this.recovery = this.recover(run, code);
    });
    this.options.pads.setTarget(pid);
    this.setPhase('running');
  }

  private async recover(run: GameRun, code: number | null): Promise<void> {
    const canRestart = code !== 0 && this.restartCount < MAX_RESTARTS;
    if (canRestart) {
      this.restartCount += 1;
      this.setPhase('restarting');
    }
    // The sweep only touches the old root's descendants, so the restart need not wait for it
    // (listing processes starts PowerShell and compiles a helper, about half a second).
    const swept = this.sweep(run);
    const restarted = canRestart && (await this.restart());
    await swept;
    if (restarted || this.abort.signal.aborted) return;
    await this.finish();
    // teardown() called from here on finds nothing left to do.
    this.options.onEnded?.(code === 0 ? 'quit' : 'crashed');
  }

  private async restart(): Promise<boolean> {
    try {
      await delay(RESTART_DELAY_MS, undefined, { signal: this.abort.signal });
      await this.spawnGame();
      return true;
    } catch (err) {
      if (!this.abort.signal.aborted) this.options.onWarning?.(`${this.id}: restart failed: ${String(err)}`);
      return false;
    }
  }

  private setPhase(phase: ProcessPhase): void {
    this.currentPhase = phase;
    this.options.onPhase?.();
  }
}

export interface PadState {
  lx: number;
  ly: number;
  rx?: number;
  ry?: number;
  /** u16 mask, see BUTTON_BITS in shared/library/inputFrame.ts */
  buttons: number;
}

export type PadSendResult = 'lossy' | 'reliable' | 'dropped';

export const NEUTRAL_PAD: Readonly<PadState> = { lx: 0, ly: 0, buttons: 0 };

const FRAME_INTERVAL_MS = 1000 / 60;
/** rAF timestamps jitter around the vsync period; without slack a 60 Hz phone would send at 30 Hz. */
const FRAME_JITTER_MS = 1;
const NEUTRAL_SENDS = 3;
const EDGE_SENDS = 2;
const HELD_KEEPALIVE_MS = 220;
const MAX_QUEUED_EDGES = 8;

/** Neutral as it appears on the wire, where an axis is round(v * 127). */
function isNeutral(state: PadState): boolean {
  return (
    state.buttons === 0 &&
    Math.abs(state.lx) * 127 < 0.5 &&
    Math.abs(state.ly) * 127 < 0.5 &&
    Math.abs(state.rx ?? 0) * 127 < 0.5 &&
    Math.abs(state.ry ?? 0) * 127 < 0.5
  );
}

/**
 * Paces pad states for an unreliable channel: at most 60 a second, every button edge in its own
 * frame and sent twice in order (a same-button frame counts as the copy), the neutral state
 * repeated so a lost packet cannot leave a stick held, then silence.
 */
export class PadFrameSender {
  private queue: PadState[] = [];
  private current: PadState | null = null;
  private resendsLeft = 0;
  private edgeCopyDue = false;
  private lastSentAt = 0;
  private nextDueAt = 0;

  constructor(private readonly send: (state: PadState) => PadSendResult) {}

  submit(state: PadState): void {
    const tail = this.queue[this.queue.length - 1];
    if (tail) {
      if (tail.buttons === state.buttons) {
        this.queue[this.queue.length - 1] = state;
        return;
      }
    } else if (
      this.current &&
      this.current.lx === state.lx &&
      this.current.ly === state.ly &&
      (this.current.rx ?? 0) === (state.rx ?? 0) &&
      (this.current.ry ?? 0) === (state.ry ?? 0) &&
      this.current.buttons === state.buttons
    ) {
      return;
    }
    this.queue.push(state);
    if (this.queue.length > MAX_QUEUED_EDGES) this.queue.shift();
  }

  /** Call once per animation frame while it returns true, and again after each submit. */
  tick(now: number): boolean {
    if (now + FRAME_JITTER_MS >= this.nextDueAt) {
      const keepalive = this.isHeld() && now - this.lastSentAt >= HELD_KEEPALIVE_MS;
      if (this.queue.length > 0 || this.resendsLeft > 0 || keepalive) this.sendNext(now);
    }
    return this.queue.length > 0 || this.resendsLeft > 0 || this.isHeld();
  }

  /** Sends everything pending without pacing, for when animation frames have stopped. */
  flush(now: number): void {
    while (this.queue.length > 0 || this.resendsLeft > 0) this.sendNext(now);
  }

  /** Repeats the last state once, after the transport changed. */
  resync(): void {
    if (this.current) this.resendsLeft = Math.max(this.resendsLeft, 1);
  }

  private isHeld(): boolean {
    return this.current !== null && !isNeutral(this.current);
  }

  private sendNext(now: number): void {
    const held = this.current?.buttons ?? 0;
    const next = this.queue[0];
    if (next && !(this.edgeCopyDue && next.buttons !== held)) {
      this.queue.shift();
      this.edgeCopyDue = next.buttons !== held;
      this.resendsLeft = isNeutral(next) ? NEUTRAL_SENDS : this.edgeCopyDue ? EDGE_SENDS : 1;
      this.current = next;
    } else {
      this.edgeCopyDue = false;
    }
    if (!this.current) return;
    const reliable = this.send(this.current) === 'reliable';
    this.resendsLeft = reliable ? 0 : Math.max(0, this.resendsLeft - 1);
    if (reliable) this.edgeCopyDue = false;
    this.lastSentAt = now;
    // A late animation frame must not push back the ones after it, so half an interval is credited.
    this.nextDueAt = Math.max(this.nextDueAt + FRAME_INTERVAL_MS, now + FRAME_INTERVAL_MS / 2);
  }
}

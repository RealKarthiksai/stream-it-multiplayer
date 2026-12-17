export interface MotionControllerSocket {
  emit(event: string, payload: unknown, ack?: (res: unknown) => void): void;
  on(event: string, handler: (...args: unknown[]) => void): void;
  connected: boolean;
}

export interface MotionSenderOptions {
  /** Target emit cadence in ms. */
  emitIntervalMs?: number;
  /** How often to send an explicit RTT probe packet. */
  probeIntervalMs?: number;
}

export interface MotionSenderState {
  connected: boolean;
  lastSeq: number;
  lastEmitAtMs: number | null;
  rttMs: number | null;
}

export class ControllerNetwork {
  private readonly socket: MotionControllerSocket;
  private readonly emitIntervalMs: number;
  private readonly probeIntervalMs: number;
  private seq = 0;
  private state: MotionSenderState = {
    connected: false,
    lastSeq: 0,
    lastEmitAtMs: null,
    rttMs: null,
  };
  private timer: ReturnType<typeof setInterval> | null = null;
  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private pendingAcks = new Map<number, { sentAt: number }>();

  constructor(socket: MotionControllerSocket, options: MotionSenderOptions = {}) {
    this.socket = socket;
    this.emitIntervalMs = options.emitIntervalMs ?? 16;
    this.probeIntervalMs = options.probeIntervalMs ?? 600;

    this.socket.on('connect', () => this.setState(true));
    this.socket.on('disconnect', () => this.setState(false));

    this.socket.on('player:motion_ack', (args: unknown) => {
      const parsed = (args as { seq?: unknown; ackAt?: unknown }) ?? {};
      const seq = typeof parsed.seq === 'number' ? parsed.seq : undefined;
      const ackAt = typeof parsed.ackAt === 'number' ? parsed.ackAt : undefined;
      if (seq == null || ackAt == null) return;
      const ackEntry = this.pendingAcks.get(seq);
      if (ackEntry == null) return;
      const rtt = Date.now() - ackEntry.sentAt;
      this.state.rttMs = rtt;
      this.pendingAcks.delete(seq);
    });
  }

  private setState(connected: boolean): void {
    this.state.connected = connected;
    if (connected) {
      this.start();
    } else {
      this.stop();
    }
  }

  private start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), this.emitIntervalMs);
    this.probeTimer = setInterval(() => this.probe(), this.probeIntervalMs);
  }

  private stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.probeTimer) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    this.pendingAcks.clear();
  }

  private tick(): void {
    if (!this.state.connected) return;
    const now = Date.now();
    const payload = {
      seq: this.nextSeq(),
      timestamp: now,
      latencyMs: this.state.rttMs ?? null,
    };
    this.socket.emit('player:motion', payload, (res: unknown) => {
      if (res && typeof res === 'object' && 'ok' in res && !(res as { ok: boolean }).ok) {
        // Server rejected: keep sending but do not treat as fatal.
      }
    });
  }

  private probe(): void {
    if (!this.state.connected) return;
    const now = Date.now();
    const seq = this.nextSeq();
    this.pendingAcks.set(seq, { sentAt: now });
    this.socket.emit('player:motion', {
      seq,
      timestamp: now,
      probe: true,
      latencyMs: null,
    });
  }

  private nextSeq(): number {
    const next = ++this.seq;
    this.state.lastSeq = next;
    return next;
  }

  /** Send one motion packet immediately (used when a gesture or sensor update arrives). */
  sendMotion(packet: {
    seq: number;
    timestamp: number;
    latencyMs: number | null;
    orientation: { x: number; y: number; z: number; w: number };
    rawOrientation: { alpha: number; beta: number; gamma: number };
    angularVelocity: { x: number; y: number; z: number };
    acceleration: { x: number; y: number; z: number };
    gesture: string;
  }): void {
    if (!this.state.connected) return;
    this.socket.emit('player:motion', packet);
  }

  getState(): MotionSenderState {
    return { ...this.state };
  }

  destroy(): void {
    this.stop();
    this.pendingAcks.clear();
  }
}

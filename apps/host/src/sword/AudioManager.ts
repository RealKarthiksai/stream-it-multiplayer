/**
 * Stage 5 procedural Web Audio sound manager for Sword Duel.
 *
 * Every sound is synthesised from oscillators / noise at call time; there are
 * no asset fetches. All methods are safe when AudioContext is unavailable,
 * locked (suspended), muted, or already disposed.
 */

export interface AudioManagerOptions {
  /** Optional constructor override (used by tests). */
  audioContextCtor?: typeof AudioContext | null;
  /** Start muted. */
  initialMuted?: boolean;
  /** Master volume 0..1 (default 0.55). */
  masterVolume?: number;
}

type AudioContextCtorType = new () => AudioContext;

function resolveAudioContextCtor(override?: typeof AudioContext | null): AudioContextCtorType | null {
  if (override !== undefined) return (override as AudioContextCtorType | null) ?? null;
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextCtorType;
    webkitAudioContext?: AudioContextCtorType;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 0.5));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic LCG so tests and offline renders repeat.
  let seed = 0x2f6e2b1;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted: boolean;
  private disposed = false;
  private readonly ctor: AudioContextCtorType | null;
  private readonly masterVolume: number;

  constructor(options: AudioManagerOptions = {}) {
    this.ctor = resolveAudioContextCtor(options.audioContextCtor);
    this.muted = options.initialMuted ?? false;
    this.masterVolume = Math.max(0, Math.min(1, options.masterVolume ?? 0.55));
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) {
      try {
        this.master.gain.value = muted ? 0 : this.masterVolume;
      } catch {
        // Ignore locked / closed audio params.
      }
    }
  }

  /** Toggle mute. Returns the new muted state. */
  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  get hasContext(): boolean {
    return this.ctx !== null;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctor) return null;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        try {
          void this.ctx.resume().catch(() => undefined);
        } catch {
          // Locked by autoplay policy; sounds are skipped silently.
        }
      }
      return this.ctx;
    }
    try {
      const ctx = new this.ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.masterVolume;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      try {
        this.noise = makeNoiseBuffer(ctx);
      } catch {
        this.noise = null;
      }
      return ctx;
    } catch {
      this.ctx = null;
      this.master = null;
      return null;
    }
  }

  private ready(): AudioContext | null {
    if (this.muted || this.disposed) return null;
    if (this.ctx === null && !this.ctor) return null;
    return this.ensureContext();
  }

  private noiseSource(ctx: AudioContext): AudioBufferSourceNode | null {
    if (!this.noise) return null;
    try {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      return src;
    } catch {
      return null;
    }
  }

  private playBlip(
    ctx: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startOffset: number,
    duration: number,
    peak: number
  ): void {
    try {
      const t0 = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, startFreq), t0);
      if (endFreq !== startFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + Math.min(0.015, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      if (this.master) gain.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
    } catch {
      // Ignore audio scheduling failures.
    }
  }

  private playFilteredNoise(
    ctx: AudioContext,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    startOffset: number,
    duration: number,
    peak: number,
    q = 1
  ): void {
    const src = this.noiseSource(ctx);
    if (!src) return;
    try {
      const t0 = ctx.currentTime + startOffset;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(Math.max(40, startFreq), t0);
      if (endFreq !== startFreq) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
      }
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter);
      filter.connect(gain);
      if (this.master) gain.connect(this.master);
      src.start(t0);
      src.stop(t0 + duration + 0.03);
    } catch {
      // Ignore audio scheduling failures.
    }
  }

  /** Whoosh for a blade swing. Heavy blades are lower and longer. */
  playSwing(weaponId: string = 'arming-sword'): void {
    const ctx = this.ready();
    if (!ctx) return;
    const heavy = weaponId === 'heavy-blade';
    const duration = heavy ? 0.34 : 0.22;
    this.playFilteredNoise(ctx, 'bandpass', heavy ? 520 : 1100, heavy ? 180 : 320, 0, duration, heavy ? 0.32 : 0.22, 1.4);
    this.playBlip(ctx, 'triangle', heavy ? 190 : 320, heavy ? 70 : 120, 0, duration * 0.8, 0.08);
  }

  /** Impact thud + slash for a landing hit. */
  playHit(heavy: boolean = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const thumpPeak = heavy ? 0.6 : 0.4;
    this.playBlip(ctx, 'sine', heavy ? 130 : 165, heavy ? 42 : 58, 0, heavy ? 0.34 : 0.22, thumpPeak);
    this.playFilteredNoise(ctx, 'lowpass', heavy ? 1600 : 2400, 380, 0, heavy ? 0.24 : 0.16, heavy ? 0.42 : 0.28, 0.8);
  }

  /** Shield thump for a blocked hit. */
  playBlock(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playBlip(ctx, 'sine', 96, 62, 0, 0.24, 0.5);
    this.playFilteredNoise(ctx, 'lowpass', 700, 240, 0, 0.14, 0.26, 0.9);
  }

  /** Bright metallic ring for a parry. */
  playParry(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playBlip(ctx, 'triangle', 1480, 1420, 0, 0.55, 0.26);
    this.playBlip(ctx, 'sine', 2220, 2140, 0.01, 0.45, 0.16);
    this.playFilteredNoise(ctx, 'highpass', 3200, 4200, 0, 0.12, 0.16, 0.8);
  }

  /** Blade-on-blade clash ring. */
  playClash(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playBlip(ctx, 'sawtooth', 1840, 1760, 0, 0.32, 0.16);
    this.playBlip(ctx, 'triangle', 2740, 2650, 0.015, 0.38, 0.14);
    this.playFilteredNoise(ctx, 'bandpass', 4200, 3000, 0, 0.18, 0.2, 2.2);
  }

  /** Low chime for a stagger / posture break. */
  playStagger(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playBlip(ctx, 'sine', 246, 228, 0, 0.7, 0.26);
    this.playBlip(ctx, 'sine', 370, 344, 0.05, 0.6, 0.14);
    this.playBlip(ctx, 'sine', 110, 82, 0, 0.4, 0.3);
  }

  /** Short fanfare (victory) or descending lament (defeat). */
  playOutcome(victory: boolean): void {
    const ctx = this.ready();
    if (!ctx) return;
    if (victory) {
      const notes: Array<[number, number]> = [
        [523.25, 0],
        [659.25, 0.12],
        [783.99, 0.24],
        [1046.5, 0.38],
      ];
      for (const [freq, offset] of notes) {
        this.playBlip(ctx, 'triangle', freq, freq, offset, 0.5, 0.22);
        this.playBlip(ctx, 'sine', freq * 2, freq * 2, offset, 0.34, 0.08);
      }
    } else {
      const notes: Array<[number, number]> = [
        [392.0, 0],
        [329.63, 0.18],
        [261.63, 0.36],
        [196.0, 0.58],
      ];
      for (const [freq, offset] of notes) {
        this.playBlip(ctx, 'sine', freq, freq * 0.98, offset, 0.6, 0.22);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.noise = null;
    if (ctx) {
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        // Ignore close failures.
      }
    }
  }
}

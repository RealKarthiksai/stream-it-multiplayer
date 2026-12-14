/**
 * Procedural arcade SFX for the host screen.
 *
 * Everything is synthesised with WebAudio, so the arena ships with sound and no
 * audio files. The context only starts after a user gesture (the host clicking
 * anything), which browsers require.
 */
import type { JetpackWeaponId } from '../../../../shared/types/index.js';

type Ctx = AudioContext;

class HostSfx {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private muted = false;
  private lastShotAt = 0;
  private lastHitAt = 0;

  get enabled(): boolean {
    return !this.muted && this.ctx !== null;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) {
      this.master.gain.value = muted ? 0 : 0.85;
    }
  }

  /** Call from a click/keydown so the browser lets audio start. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const scope = window as Window & { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext ?? scope.webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.85;
    master.connect(ctx.destination);

    // One second of white noise reused by every percussive sound
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    this.ctx = ctx;
    this.master = master;
    this.noise = buffer;
    if (ctx.state === 'suspended') void ctx.resume();
  }

  private tone(params: {
    type: OscillatorType;
    from: number;
    to: number;
    duration: number;
    gain: number;
    delay?: number;
  }): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.muted) return;
    const start = ctx.currentTime + (params.delay ?? 0);
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = params.type;
    osc.frequency.setValueAtTime(params.from, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, params.to), start + params.duration);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(params.gain, start + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, start + params.duration);
    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(start + params.duration + 0.02);
  }

  private burst(params: {
    duration: number;
    gain: number;
    filterFrom: number;
    filterTo: number;
    delay?: number;
  }): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noise || this.muted) return;
    const start = ctx.currentTime + (params.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(params.filterFrom, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, params.filterTo), start + params.duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(params.gain, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + params.duration);
    src.connect(filter);
    filter.connect(env);
    env.connect(master);
    src.start(start);
    src.stop(start + params.duration + 0.02);
  }

  shot(weapon: JetpackWeaponId): void {
    if (!this.ctx || this.muted) return;
    const now = performance.now();
    if (now - this.lastShotAt < 45) return;
    this.lastShotAt = now;

    if (weapon === 'sniper') {
      this.tone({ type: 'square', from: 320, to: 70, duration: 0.22, gain: 0.16 });
      this.burst({ duration: 0.16, gain: 0.2, filterFrom: 5200, filterTo: 700 });
      return;
    }
    if (weapon === 'shotgun') {
      this.burst({ duration: 0.2, gain: 0.26, filterFrom: 3600, filterTo: 380 });
      return;
    }
    if (weapon === 'rocket') {
      this.tone({ type: 'sawtooth', from: 180, to: 420, duration: 0.28, gain: 0.14 });
      this.burst({ duration: 0.24, gain: 0.16, filterFrom: 2400, filterTo: 500 });
      return;
    }
    if (weapon === 'minigun') {
      this.burst({ duration: 0.06, gain: 0.13, filterFrom: 4200, filterTo: 1200 });
      return;
    }
    if (weapon === 'smg') {
      this.burst({ duration: 0.07, gain: 0.12, filterFrom: 4800, filterTo: 1400 });
      return;
    }
    this.burst({ duration: 0.1, gain: 0.15, filterFrom: 4000, filterTo: 900 });
  }

  explosion(size = 1): void {
    this.burst({ duration: 0.45, gain: 0.3, filterFrom: 1800, filterTo: 180 });
    this.tone({ type: 'sine', from: 120 * Math.min(1.6, size), to: 40, duration: 0.4, gain: 0.22 });
  }

  hit(): void {
    if (!this.ctx || this.muted) return;
    const now = performance.now();
    if (now - this.lastHitAt < 60) return;
    this.lastHitAt = now;
    this.tone({ type: 'triangle', from: 760, to: 380, duration: 0.07, gain: 0.08 });
  }

  knockout(): void {
    this.tone({ type: 'square', from: 220, to: 880, duration: 0.16, gain: 0.15 });
    this.tone({ type: 'square', from: 880, to: 160, duration: 0.24, gain: 0.12, delay: 0.12 });
    this.burst({ duration: 0.3, gain: 0.16, filterFrom: 3000, filterTo: 300, delay: 0.05 });
  }

  pickup(): void {
    this.tone({ type: 'sine', from: 660, to: 990, duration: 0.12, gain: 0.12 });
    this.tone({ type: 'sine', from: 990, to: 1480, duration: 0.12, gain: 0.1, delay: 0.09 });
  }

  countdown(): void {
    this.tone({ type: 'square', from: 520, to: 520, duration: 0.09, gain: 0.1 });
  }

  win(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((freq, index) => {
      this.tone({
        type: 'triangle',
        from: freq,
        to: freq,
        duration: 0.22,
        gain: 0.15,
        delay: index * 0.14,
      });
    });
  }
}

export const hostSfx = new HostSfx();

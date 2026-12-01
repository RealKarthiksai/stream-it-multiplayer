export class HostSoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private getCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(params: {
    freq: number;
    endFreq?: number;
    durationSec: number;
    type?: OscillatorType;
    gain?: number;
  }): void {
    const ctx = this.getCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = params.type ?? 'triangle';
    osc.frequency.setValueAtTime(params.freq, now);
    if (params.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, params.endFreq), now + params.durationSec);
    }

    const vol = params.gain ?? 0.14;
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + params.durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + params.durationSec);
  }

  playHit(heavy = false): void {
    if (heavy) {
      this.tone({ freq: 185, endFreq: 42, durationSec: 0.18, type: 'sawtooth', gain: 0.22 });
      this.tone({ freq: 95, endFreq: 35, durationSec: 0.2, type: 'square', gain: 0.16 });
    } else {
      this.tone({ freq: 240, endFreq: 75, durationSec: 0.09, type: 'triangle', gain: 0.14 });
    }
  }

  playBlock(): void {
    this.tone({ freq: 340, endFreq: 190, durationSec: 0.07, type: 'square', gain: 0.08 });
  }

  playParry(): void {
    this.tone({ freq: 880, endFreq: 1420, durationSec: 0.18, type: 'sine', gain: 0.18 });
    this.tone({ freq: 620, endFreq: 1180, durationSec: 0.14, type: 'triangle', gain: 0.12 });
  }

  playSuper(): void {
    this.tone({ freq: 220, endFreq: 880, durationSec: 0.28, type: 'sawtooth', gain: 0.18 });
  }

  playFatality(): void {
    this.tone({ freq: 140, endFreq: 28, durationSec: 0.55, type: 'sawtooth', gain: 0.26 });
    this.tone({ freq: 440, endFreq: 110, durationSec: 0.4, type: 'square', gain: 0.15 });
  }

  playPickup(): void {
    this.tone({ freq: 520, endFreq: 940, durationSec: 0.14, type: 'sine', gain: 0.12 });
  }
}

export const hostSoundEngine = new HostSoundEngine();

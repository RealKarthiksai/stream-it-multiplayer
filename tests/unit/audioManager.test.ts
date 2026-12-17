import { describe, expect, it, vi } from 'vitest';
import { AudioManager } from '../../apps/host/src/sword/AudioManager.js';

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}

class FakeNode {
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  Q = new FakeParam();
  frequency = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  start = vi.fn();
  stop = vi.fn();
}

class FakeBuffer {
  private data: Float32Array;
  constructor(
    public channels: number,
    public length: number,
    public sampleRate: number
  ) {
    this.data = new Float32Array(length);
  }
  getChannelData() {
    return this.data;
  }
}

class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  start = vi.fn();
  stop = vi.fn();
}

class FakeAudioContext {
  sampleRate = 48000;
  currentTime = 0;
  state: AudioContextState = 'suspended';
  destination = new FakeNode();
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
  oscillators: FakeOscillator[] = [];
  sources: FakeSource[] = [];

  createGain() {
    return new FakeGain();
  }
  createBiquadFilter() {
    return new FakeFilter();
  }
  createOscillator() {
    const osc = new FakeOscillator();
    this.oscillators.push(osc);
    return osc;
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new FakeBuffer(channels, length, sampleRate);
  }
  createBufferSource() {
    const src = new FakeSource();
    this.sources.push(src);
    return src;
  }
}

function createFakeCtor() {
  const contexts: FakeAudioContext[] = [];
  class Ctor {
    constructor() {
      const ctx = new FakeAudioContext();
      contexts.push(ctx);
      return ctx as unknown as Ctor;
    }
  }
  return {
    ctor: Ctor as unknown as typeof AudioContext,
    contexts,
  };
}

describe('AudioManager', () => {
  it('is safe without an AudioContext implementation', () => {
    const manager = new AudioManager({ audioContextCtor: null });
    expect(() => {
      manager.playSwing();
      manager.playHit(true);
      manager.playBlock();
      manager.playParry();
      manager.playClash();
      manager.playStagger();
      manager.playOutcome(true);
      manager.playOutcome(false);
      manager.dispose();
    }).not.toThrow();
    expect(manager.hasContext).toBe(false);
    expect(manager.isMuted()).toBe(false);
  });

  it('toggles mute and does not create a context while muted', () => {
    const { ctor, contexts } = createFakeCtor();
    const manager = new AudioManager({ audioContextCtor: ctor });
    expect(manager.isMuted()).toBe(false);
    expect(manager.setMuted(true)).toBeUndefined();
    expect(manager.isMuted()).toBe(true);

    manager.playSwing();
    expect(contexts).toHaveLength(0);
    expect(manager.hasContext).toBe(false);

    expect(manager.toggleMute()).toBe(false);
    manager.playSwing();
    expect(contexts).toHaveLength(1);
    expect(manager.hasContext).toBe(true);
    expect(contexts[0]?.state).toBe('suspended');
    manager.playSwing();
    expect(contexts[0]?.resume).toHaveBeenCalled();
  });

  it('plays every sound with synthesised nodes when unmuted', () => {
    const { ctor, contexts } = createFakeCtor();
    const manager = new AudioManager({ audioContextCtor: ctor });

    manager.playSwing('arming-sword');
    const afterSwing = contexts[0]?.oscillators.length ?? 0;
    manager.playSwing('heavy-blade');
    expect(contexts[0]?.oscillators.length ?? 0).toBeGreaterThan(afterSwing);

    manager.playHit(false);
    manager.playHit(true);
    manager.playBlock();
    manager.playParry();
    manager.playClash();
    manager.playStagger();
    manager.playOutcome(true);
    manager.playOutcome(false);

    const ctx = contexts[0];
    expect(ctx).toBeDefined();
    expect(ctx!.oscillators.length).toBeGreaterThan(10);
    expect(ctx!.sources.length).toBeGreaterThan(3);
    expect(ctx!.oscillators[0]?.start).toHaveBeenCalled();
    expect(ctx!.sources[0]?.start).toHaveBeenCalled();
  });

  it('mutes the master gain and disposes the context', () => {
    const { ctor, contexts } = createFakeCtor();
    const manager = new AudioManager({ audioContextCtor: ctor, masterVolume: 0.4 });
    manager.playSwing();
    const ctx = contexts[0]!;

    manager.setMuted(true);
    expect(manager.isMuted()).toBe(true);
    manager.setMuted(false);
    expect(manager.isMuted()).toBe(false);

    manager.dispose();
    expect(ctx.close).toHaveBeenCalled();
    expect(manager.hasContext).toBe(false);

    manager.playSwing();
    expect(contexts).toHaveLength(1);
  });
});

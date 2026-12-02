import { describe, expect, it } from 'vitest';
import {
  NEUTRAL_PAD,
  PadFrameSender,
  type PadSendResult,
  type PadState,
} from '../../apps/controller/src/utils/PadFrameSender.js';
import { SeqWidener } from '../../server/net/SeqWidener.js';

const A = 1;

function rig(result: PadSendResult = 'lossy') {
  const sent: { at: number; state: PadState }[] = [];
  let now = 1000;
  const sender = new PadFrameSender((state) => {
    sent.push({ at: now, state });
    return result;
  });
  const run = (ms: number, hz = 60, each?: () => void) => {
    const end = now + ms;
    let busy = false;
    while (now < end) {
      each?.();
      busy = sender.tick(now);
      now += 1000 / hz;
    }
    return busy;
  };
  return { sender, sent, run, now: () => now };
}

describe('PadFrameSender', () => {
  it.each([
    [60, 118],
    [90, 85],
    [120, 118],
    [144, 90],
  ])('sends at most 60/s, without stalling, on a %i Hz display', (hz, atLeast) => {
    const { sender, sent, run } = rig();
    let i = 0;
    run(2000, hz, () => sender.submit({ lx: 0.5 + (i++ % 2) * 0.1, ly: 0, buttons: A * (i % 2) }));
    expect(sent.length).toBeLessThanOrEqual(121);
    expect(sent.length).toBeGreaterThanOrEqual(atLeast);
  });

  it('does not halve its rate when animation frames arrive late', () => {
    let sends = 0;
    const sender = new PadFrameSender(() => {
      sends += 1;
      return 'lossy';
    });
    for (let i = 0; i < 120; i++) {
      sender.submit({ lx: 0.5 + (i % 2) * 0.1, ly: 0, buttons: 0 });
      sender.tick(1000 + i * (1000 / 60) + (i % 3) * 2);
    }
    expect(sends).toBeGreaterThanOrEqual(115);
  });

  it('keeps taps shorter than one frame as separate edges', () => {
    const { sender, sent, run } = rig();
    sender.submit({ lx: 0, ly: 0, buttons: A });
    sender.submit({ lx: 0, ly: 0, buttons: 0 });
    sender.submit({ lx: 0, ly: 0, buttons: A });
    sender.submit({ lx: 0.2, ly: 0, buttons: A });
    sender.submit({ lx: 0, ly: 0, buttons: 0 });
    run(500);
    expect(sent.map((s) => s.state.buttons)).toEqual([A, A, 0, 0, A, A, 0, 0, 0]);
    expect(sent[4]!.state.lx).toBe(0.2);
  });

  it('delivers every edge, in order, whichever single packet is lost or late', () => {
    const { sender, sent, run } = rig();
    for (const buttons of [A, 0, A, 2, 0]) {
      sender.submit({ lx: 0, ly: 0, buttons });
      run(5);
    }
    run(500);
    const frames = sent.map((s, i) => ({ raw: i + 1, buttons: s.state.buttons }));
    const edges = (arrivals: typeof frames) => {
      const widener = new SeqWidener();
      const seen: number[] = [];
      let floor = 0;
      for (const frame of arrivals) {
        const seq = widener.widen(frame.raw, floor);
        if (seq === null) continue;
        floor = seq;
        if (frame.buttons !== (seen.at(-1) ?? 0)) seen.push(frame.buttons);
      }
      return seen;
    };
    for (let lost = 0; lost < frames.length; lost++) {
      const others = frames.filter((_, i) => i !== lost);
      expect(edges(others)).toEqual([A, 0, A, 2, 0]);
      expect(edges([...others, frames[lost]!])).toEqual([A, 0, A, 2, 0]);
    }
  });

  it('sends a held press twice, then only keepalives', () => {
    const { sender, sent, run } = rig();
    sender.submit({ lx: 0, ly: 0, buttons: A });
    run(200);
    expect(sent).toHaveLength(2);
  });

  it('sends neutral 3 times about 16 ms apart, then nothing', () => {
    const { sender, sent, run } = rig();
    sender.submit({ lx: 1, ly: 0, buttons: 0 });
    run(50);
    sent.length = 0;
    sender.submit(NEUTRAL_PAD);
    expect(run(1000)).toBe(false);
    expect(sent).toHaveLength(3);
    expect(sent[1]!.at - sent[0]!.at).toBeCloseTo(1000 / 60, 0);
    expect(sent[2]!.at - sent[1]!.at).toBeCloseTo(1000 / 60, 0);
  });

  it('drops neutral repeats as soon as the pad is used again', () => {
    const { sender, sent, run } = rig();
    sender.submit({ lx: 1, ly: 0, buttons: 0 });
    run(20);
    sender.submit(NEUTRAL_PAD);
    run(20);
    sender.submit({ lx: 1, ly: 0, buttons: 0 });
    run(60);
    expect(sent.at(-1)!.state.lx).toBe(1);
  });

  it('repeats a held state every 220 ms so a lost edge heals', () => {
    const { sender, sent, run } = rig();
    sender.submit({ lx: 0, ly: 0, buttons: A });
    run(1000);
    expect(sent).toHaveLength(6);
  });

  it('does not repeat neutral on a reliable transport', () => {
    const { sender, sent, run } = rig('reliable');
    sender.submit({ lx: 1, ly: 0, buttons: 0 });
    run(20);
    sender.submit(NEUTRAL_PAD);
    run(500);
    expect(sent).toHaveLength(2);
  });

  it('flushes pending edges and the release at once when frames stop', () => {
    const { sender, sent, now } = rig();
    sender.submit({ lx: 1, ly: 0, buttons: A });
    sender.submit(NEUTRAL_PAD);
    sender.flush(now());
    expect(sent.map((s) => s.state.buttons)).toEqual([A, A, 0, 0, 0]);
  });
});

describe('SeqWidener', () => {
  it('drops duplicates and reordered frames', () => {
    const w = new SeqWidener();
    expect(w.widen(10, 0)).toBe(10);
    expect(w.widen(12, 10)).toBe(12);
    expect(w.widen(11, 12)).toBeNull();
    expect(w.widen(12, 12)).toBeNull();
  });

  it('keeps counting across u16 wrap, including reorder around it', () => {
    const w = new SeqWidener();
    expect(w.widen(65534, 0)).toBe(65534);
    expect(w.widen(1, 65534)).toBe(65537);
    expect(w.widen(65535, 65537)).toBeNull();
    expect(w.widen(2, 65537)).toBe(65538);
  });

  it('accepts the first frame of a new channel whatever its raw seq', () => {
    expect(new SeqWidener().widen(40000, 0)).toBe(40000);
    expect(new SeqWidener().widen(70010 & 0xffff, 70000)).toBe(70010);
  });

  it('follows the Socket.IO fallback when it ran ahead, but not a late frame', () => {
    const w = new SeqWidener();
    expect(w.widen(70000 & 0xffff, 0)).toBe(4464);
    expect(w.widen(70001 & 0xffff, 70002)).toBeNull();
    expect(w.widen(70003 & 0xffff, 70002)).toBe(70003);
  });
});

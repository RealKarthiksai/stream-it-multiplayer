import { describe, expect, it } from 'vitest';
import { HapticGate, HAPTIC_EVENTS, isHapticEventId, patternFor, rumble } from '../../shared/haptics.js';

function gateWithClock() {
  const clock = { t: 1000 };
  return { clock, gate: new HapticGate({ now: () => clock.t }) };
}

describe('haptic patterns', () => {
  it('scales vibrate segments by intensity and keeps pauses', () => {
    expect(patternFor('ko')).toEqual([80, 40, 120]);
    expect(patternFor('ko', 0.5)).toEqual([40, 40, 60]);
    expect(patternFor('tap', 0.01)).toEqual([1]);
    expect(patternFor('ko', 0)).toEqual([]);
  });

  it('rumble is a short pulse train, at most 200 ms, silent at zero', () => {
    for (const level of [0.1, 0.5, 1]) {
      const total = rumble(level).reduce((a, b) => a + b, 0);
      expect(total).toBeLessThanOrEqual(200);
      expect(total).toBeGreaterThan(0);
    }
    expect(rumble(0)).toEqual([]);
    expect(rumble(1)[0]).toBeGreaterThan(rumble(0.1)[0]!);
    expect(rumble(Number.NaN)).toEqual(rumble(1));
  });

  it('only accepts known ids', () => {
    expect(isHapticEventId('death')).toBe(true);
    expect(isHapticEventId('toString')).toBe(false);
    expect(Object.keys(HAPTIC_EVENTS)).toContain('rumble');
  });
});

describe('HapticGate', () => {
  it('keeps 4 of the 20 plays per second for high-priority cues', () => {
    const { clock, gate } = gateWithClock();
    let played = 0;
    for (let i = 0; i < 40; i++) {
      clock.t = 1000 + i * 20; // 50/s offered, each 6 ms pattern has finished
      if (gate.request('coin').play) played++;
    }
    expect(played).toBe(16);
    clock.t = 1800;
    expect(gate.request('coin')).toEqual({ play: false, reason: 'rate' });
    expect(gate.request('ko')).toMatchObject({ play: true });
    clock.t = 2301; // the window has slid past the coin burst
    expect(gate.request('coin').play).toBe(true);
  });

  it('never exceeds 20 plays per second, even for high-priority cues', () => {
    const { clock, gate } = gateWithClock();
    for (let i = 0; i < 16; i++) {
      clock.t = 1000 + i * 20;
      gate.request('coin');
    }
    const results: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      clock.t = 1350 + i * 50; // each 40 ms hit_heavy has finished
      results.push(gate.request('hit_heavy').play);
    }
    expect(results).toEqual([true, true, true, true, false, false]);
  });

  it('drops equal and lower priority while active, lets a higher one pre-empt', () => {
    const { clock, gate } = gateWithClock();
    expect(gate.request('hit_taken')).toMatchObject({ play: true, preempted: false });
    clock.t += 10;
    expect(gate.request('hit_taken')).toEqual({ play: false, reason: 'priority' });
    expect(gate.request('coin')).toEqual({ play: false, reason: 'priority' });
    clock.t += 5;
    expect(gate.request('ko')).toMatchObject({ play: true, preempted: true, pattern: [80, 40, 120] });
    clock.t += 241; // ko lasts 240 ms
    expect(gate.request('coin')).toMatchObject({ play: true, preempted: false });
  });

  it('treats an expired pattern as inactive', () => {
    const { clock, gate } = gateWithClock();
    gate.request('death'); // 160 ms
    clock.t += 160;
    expect(gate.request('tap').play).toBe(true);
  });

  it('does not play muted cues or count them against the rate', () => {
    const gate = new HapticGate({ now: () => 1000, maxPerSecond: 1, reservedForHigh: 0 });
    expect(gate.request('ko', 0)).toEqual({ play: false, reason: 'muted' });
    expect(gate.request('tap').play).toBe(true);
  });

  it('plays a rumble burst at lowest priority', () => {
    const { clock, gate } = gateWithClock();
    const first = gate.request('rumble', 0.5);
    expect(first.play && first.pattern.length).toBeGreaterThan(1);
    expect(gate.request('rumble', 0.5)).toEqual({ play: false, reason: 'priority' });
    clock.t += 5;
    expect(gate.request('tap').play).toBe(true);
  });
});

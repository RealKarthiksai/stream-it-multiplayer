// Haptic cue table (docs/archive/GAME_LIBRARY_SPEC.md phases 4-5) and the single rate/priority gate.
// Patterns are ms, alternating vibrate/pause, starting with a vibrate segment.

export type HapticPriority = 0 | 1 | 2 | 3 | 4;

interface HapticDef {
  priority: HapticPriority;
  pattern: readonly number[];
}

export const HAPTIC_EVENTS = {
  // Core
  tap: { priority: 1, pattern: [8] },
  confirm: { priority: 1, pattern: [15] },
  hit_light: { priority: 1, pattern: [12] },
  hit_heavy: { priority: 3, pattern: [40] },
  hit_taken: { priority: 3, pattern: [25, 20, 25] },
  success: { priority: 2, pattern: [30, 40, 30] },
  fail: { priority: 3, pattern: [60, 40, 60] },
  ko: { priority: 4, pattern: [80, 40, 120] },
  countdown_tick: { priority: 1, pattern: [10] },
  go: { priority: 2, pattern: [40] },
  // Platformer
  jump: { priority: 1, pattern: [8] },
  land: { priority: 1, pattern: [15] },
  coin: { priority: 1, pattern: [6] },
  stomp: { priority: 2, pattern: [20] },
  power_up: { priority: 2, pattern: [30, 30, 30] },
  damage: { priority: 3, pattern: [40] },
  death: { priority: 4, pattern: [50, 30, 80] },
  // Kart
  boost: { priority: 2, pattern: [40] },
  item_hit: { priority: 3, pattern: [60, 30, 60] },
  item_get: { priority: 1, pattern: [15] },
  bump: { priority: 1, pattern: [20] },
  finish: { priority: 4, pattern: [30, 40, 30, 40, 80] },
  // Party
  place_bomb: { priority: 1, pattern: [15] },
  explosion_near: { priority: 3, pattern: [50] },
  pickup: { priority: 1, pattern: [10] },
  elimination: { priority: 4, pattern: [60, 40, 100] },
  // Continuous rumble is faked by callers repeating a short pattern; lowest priority.
  rumble: { priority: 0, pattern: [] },
} as const satisfies Record<string, HapticDef>;

export type HapticEventId = keyof typeof HAPTIC_EVENTS;

export function isHapticEventId(id: string): id is HapticEventId {
  return Object.hasOwn(HAPTIC_EVENTS, id);
}

/** One cue on the wire (`controller:haptic`); `v` is intensity 0..1, default 1. For `rumble`, v = 0 stops it. */
export interface HapticCue {
  id: HapticEventId;
  v?: number;
}

const RUMBLE_PULSES = 5;
const RUMBLE_PERIOD_MS = 40;

function clampIntensity(intensity: number): number {
  return Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 1;
}

/** One short burst (at most 200 ms) of pulses; callers repeat it for as long as the rumble lasts. */
export function rumble(intensity: number): number[] {
  const level = clampIntensity(intensity);
  if (level === 0) return [];
  const on = Math.round(8 + 22 * level);
  const pattern: number[] = [];
  for (let i = 0; i < RUMBLE_PULSES; i++) {
    pattern.push(on);
    if (i < RUMBLE_PULSES - 1) pattern.push(RUMBLE_PERIOD_MS - on);
  }
  return pattern;
}

/** Intensity scales the vibrate segments only; pauses keep the rhythm. Empty array = nothing to play. */
export function patternFor(id: HapticEventId, intensity = 1): number[] {
  const level = clampIntensity(intensity);
  if (id === 'rumble') return rumble(level);
  if (level === 0) return [];
  return HAPTIC_EVENTS[id].pattern.map((ms, i) => (i % 2 === 0 ? Math.max(1, Math.round(ms * level)) : ms));
}

export type HapticDecision =
  | { play: true; pattern: number[]; preempted: boolean }
  | { play: false; reason: 'muted' | 'priority' | 'rate' };

export interface HapticGateOptions {
  now: () => number;
  /** Hard cap per sliding second for all cues. Default 20. */
  maxPerSecond?: number;
  /** Part of the cap only high-priority cues may use, so a low-priority flood cannot drop a ko. Default 4. */
  reservedForHigh?: number;
}

const HIGH_PRIORITY: HapticPriority = 3;

/**
 * Per-phone gate: hard cap of `maxPerSecond` plays over a sliding 1 s window (the last
 * `reservedForHigh` are for priority 3+); while a pattern is still running, only a strictly higher
 * priority plays (and pre-empts it), the rest is dropped.
 */
export class HapticGate {
  private readonly now: () => number;
  private readonly maxPerSecond: number;
  private readonly reservedForHigh: number;
  private playedAt: number[] = [];
  private activeUntil = 0;
  private activePriority: HapticPriority = 0;

  constructor(options: HapticGateOptions) {
    this.now = options.now;
    this.maxPerSecond = options.maxPerSecond ?? 20;
    this.reservedForHigh = Math.min(options.reservedForHigh ?? 4, this.maxPerSecond);
  }

  request(id: HapticEventId, intensity = 1): HapticDecision {
    const pattern = patternFor(id, intensity);
    if (pattern.length === 0) return { play: false, reason: 'muted' };

    const t = this.now();
    const priority: HapticPriority = HAPTIC_EVENTS[id].priority;
    const active = t < this.activeUntil;
    if (active && priority <= this.activePriority) return { play: false, reason: 'priority' };

    const windowStart = t - 1000;
    this.playedAt = this.playedAt.filter((at) => at > windowStart);
    const limit = priority >= HIGH_PRIORITY ? this.maxPerSecond : this.maxPerSecond - this.reservedForHigh;
    if (this.playedAt.length >= limit) return { play: false, reason: 'rate' };

    this.playedAt.push(t);
    this.activeUntil = t + pattern.reduce((sum, ms) => sum + ms, 0);
    this.activePriority = priority;
    return { play: true, pattern, preempted: active };
  }

  reset(): void {
    this.playedAt = [];
    this.activeUntil = 0;
    this.activePriority = 0;
  }
}

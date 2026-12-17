import { describe, expect, it } from 'vitest';
import {
  ANIMATION_STATES,
  AnimationManager,
  JOINT_NAMES,
  clonePose,
  evaluateClip,
  lerpPose,
  type RigPose,
} from '../../apps/host/src/sword/AnimationManager.js';

function expectFinitePose(pose: RigPose) {
  for (const joint of JOINT_NAMES) {
    expect(Number.isFinite(pose[joint].x)).toBe(true);
    expect(Number.isFinite(pose[joint].y)).toBe(true);
    expect(Number.isFinite(pose[joint].z)).toBe(true);
  }
}

describe('AnimationManager', () => {
  it('lists all ten Stage 5 animation states', () => {
    expect(ANIMATION_STATES).toEqual([
      'idle',
      'approach',
      'windup',
      'attack',
      'guard',
      'hit',
      'parried',
      'staggered',
      'victory',
      'defeat',
    ]);
  });

  it('evaluates deterministic clips for every state', () => {
    for (const state of ANIMATION_STATES) {
      const a = evaluateClip(state, 0.37);
      const b = evaluateClip(state, 0.37);
      expect(a).toEqual(b);
      expectFinitePose(a);
    }
  });

  it('gives each state a distinct pose at the same time', () => {
    const idle = evaluateClip('idle', 0.25);
    const attack = evaluateClip('attack', 0.25);
    const guard = evaluateClip('guard', 0.25);
    const victory = evaluateClip('victory', 0.25);
    const defeat = evaluateClip('defeat', 0.25);
    expect(attack.shoulderSword.x).not.toBeCloseTo(idle.shoulderSword.x, 2);
    expect(guard.shoulderShield.x).not.toBeCloseTo(idle.shoulderShield.x, 2);
    expect(victory.root.y).toBeGreaterThan(defeat.root.y);
  });

  it('transitions state and crossfades from the sampled pose', () => {
    const manager = new AnimationManager('idle');
    expect(manager.getState()).toBe('idle');
    expect(manager.setState('idle')).toBe(false);

    manager.update(0.1);
    const beforeBlend = manager.getPose();
    expect(manager.setState('windup')).toBe(true);
    expect(manager.getState()).toBe('windup');
    expect(manager.getPreviousState()).toBe('idle');
    expect(manager.isBlending()).toBe(true);
    expect(manager.getBlend()).toBe(0);

    const first = manager.update(0.02);
    expect(manager.getBlend()).toBeGreaterThan(0);
    expect(manager.getBlend()).toBeLessThan(1);
    expect(first).not.toEqual(beforeBlend);

    manager.update(0.1);
    manager.update(0.1);
    expect(manager.isBlending()).toBe(false);
    expect(manager.getBlend()).toBe(1);
    const settled = manager.getPose();
    const expected = evaluateClip('windup', manager.getElapsedSeconds());
    expect(settled.torso.x).toBeCloseTo(expected.torso.x, 6);
    expect(settled.root.y).toBeCloseTo(expected.root.y, 6);
  });

  it('uses a faster blend for impact reactions', () => {
    const manager = new AnimationManager('idle', { blendSeconds: 0.3, fastBlendSeconds: 0.05 });
    manager.setState('hit');
    manager.update(0.05);
    expect(manager.isBlending()).toBe(false);
    expect(manager.getBlend()).toBe(1);

    manager.setState('guard');
    manager.update(0.05);
    expect(manager.isBlending()).toBe(true);
  });

  it('clamps invalid dt and ignores non-positive values', () => {
    const manager = new AnimationManager('idle');
    const before = manager.getElapsedSeconds();
    manager.update(0);
    manager.update(-1);
    manager.update(Number.NaN);
    expect(manager.getElapsedSeconds()).toBe(before);
    manager.update(5);
    expect(manager.getElapsedSeconds()).toBeLessThanOrEqual(0.1);
    expectFinitePose(manager.getPose());
  });

  it('resets cleanly to an initial state', () => {
    const manager = new AnimationManager('idle');
    manager.setState('attack');
    manager.update(0.2);
    manager.reset('victory');
    expect(manager.getState()).toBe('victory');
    expect(manager.getPreviousState()).toBe('victory');
    expect(manager.getElapsedSeconds()).toBe(0);
    expect(manager.getBlend()).toBe(0);
    expect(manager.getPose()).toEqual(evaluateClip('victory', 0));
  });

  it('clones and lerps poses without mutating inputs', () => {
    const from = evaluateClip('idle', 0.1);
    const to = evaluateClip('guard', 0.1);
    const snapshot = clonePose(from);
    const mid = lerpPose(from, to, 0.5);
    expect(from).toEqual(snapshot);
    expect(mid.shoulderShield.x).toBeCloseTo((from.shoulderShield.x + to.shoulderShield.x) / 2, 6);
    expect(lerpPose(from, to, 0)).toEqual(from);
    expect(lerpPose(from, to, 1)).toEqual(to);
  });
});

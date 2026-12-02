import { describe, expect, it } from 'vitest';
import {
  RematchLoop,
  computeComebackBonus,
  computeBakeOffScore,
  createInitialPracticeRound,
  getRoundArcState,
  rankBakeOffCandidates,
} from '../../shared/game/rematchLoop.js';

describe('Mega Arena rematch loop', () => {
  it('opens a five-second countdown on one-tap rematch and starts once at zero', () => {
    const loop = new RematchLoop();
    expect(loop.requestRematch('player-1', 'player')).toBe(true);
    expect(loop.requestRematch('player-1', 'player')).toBe(false);
    expect(loop.getCountdownSeconds()).toBe(5);
    loop.tick(4000);
    expect(loop.getCountdownSeconds()).toBe(1);
    expect(loop.consumeStart()).toBe(false);
    loop.tick(1000);
    expect(loop.getCountdownSeconds()).toBe(0);
    expect(loop.consumeStart()).toBe(true);
    expect(loop.consumeStart()).toBe(false);
  });

  it('allows any player or spectator to vote and retains spectator actions', () => {
    const loop = new RematchLoop();
    loop.registerParticipant('player-1', 'player');
    loop.registerParticipant('player-2', 'player');
    loop.registerParticipant('spectator-1', 'spectator');
    expect(loop.vote('player-2')).toBe(true);
    expect(loop.vote('spectator-1')).toBe(true);
    expect(loop.vote('spectator-1')).toBe(false);
    expect(loop.getCountdownSeconds()).toBe(5);
    expect(loop.canAct('spectator-1')).toBe(true);
  });

  it('uses observed evidence for bake-off ranking and median-fun tie breaks', () => {
    const candidateA = computeBakeOffScore({
      rematch5Rate: 0.8,
      firstFunSeconds: 18,
      phoneNativeValue: 0.9,
      participation: 0.85,
      clipWorthiness: 0.7,
      precisionTolerance: 0.75,
      buildCost: 0.6,
      uniqueness: 0.8,
    });
    const candidateB = computeBakeOffScore({
      rematch5Rate: 0.8,
      firstFunSeconds: 12,
      phoneNativeValue: 0.9,
      participation: 0.85,
      clipWorthiness: 0.7,
      precisionTolerance: 0.75,
      buildCost: 0.6,
      uniqueness: 0.8,
    });
    expect(rankBakeOffCandidates([
      { id: 'A', score: candidateA, medianTimeToFirstFunSeconds: 18 },
      { id: 'B', score: candidateB, medianTimeToFirstFunSeconds: 12 },
    ])[0]?.id).toBe('B');
  });

  it('adds a bounded comeback bonus and a bot-guided initial practice round', () => {
    expect(computeComebackBonus(1, 5)).toBe(0.16);
    expect(computeComebackBonus(5, 5)).toBe(0);
    expect(createInitialPracticeRound()).toEqual({
      practice: true,
      botGuided: true,
      durationTargetSeconds: 60,
    });
  });

  it('defines a 90–150 second round target with 30-second escalation hooks', () => {
    expect(getRoundArcState(29_999).targetWindow).toBe('warmup');
    expect(getRoundArcState(60_000).targetWindow).toBe('core');
    expect(getRoundArcState(120_000).inTargetWindow).toBe(true);
    expect(getRoundArcState(120_000).escalationCount).toBe(4);
  });
});

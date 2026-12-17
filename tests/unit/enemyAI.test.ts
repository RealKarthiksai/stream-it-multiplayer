import { describe, expect, it } from 'vitest';
import {
  ATTACK_DIRECTIONS,
  EnemyAI,
  type AttackDirection,
  type EnemyAIInput,
  type EnemyAIOutput,
  type EnemyPersonality,
} from '../../apps/host/src/sword/EnemyAI.js';

function step(ai: EnemyAI, input: Partial<EnemyAIInput> & { dtSeconds?: number } = {}): EnemyAIOutput {
  return ai.update({ dtSeconds: input.dtSeconds ?? 1 / 60, ...input });
}

function runFor(
  ai: EnemyAI,
  seconds: number,
  input: Partial<EnemyAIInput> = {},
  dtSeconds = 0.02
): EnemyAIOutput[] {
  const outputs: EnemyAIOutput[] = [];
  const steps = Math.max(1, Math.round(seconds / dtSeconds));
  for (let i = 0; i < steps; i++) {
    outputs.push(step(ai, { ...input, dtSeconds }));
  }
  return outputs;
}

describe('EnemyAI', () => {
  describe('deterministic state transitions', () => {
    it('produces identical outputs for the same personality and inputs', () => {
      const script: Array<Partial<EnemyAIInput>> = [];
      for (let i = 0; i < 600; i++) {
        script.push({
          dtSeconds: 0.02,
          playerAttacking: i > 120 && i < 180,
          playerAttackDirection: 'slash-right',
        });
      }

      for (const personality of ['aggressive', 'defensive', 'tactical'] as EnemyPersonality[]) {
        const a = new EnemyAI(personality);
        const b = new EnemyAI(personality);
        const outputsA = script.map((frame) => a.update({ dtSeconds: 0.02, ...frame }));
        const outputsB = script.map((frame) => b.update({ dtSeconds: 0.02, ...frame }));
        expect(outputsA).toEqual(outputsB);
      }
    });

    it('runs through windup -> attack -> recover with valid poses', () => {
      const ai = new EnemyAI('aggressive');
      const outputs = runFor(ai, 4);
      const states = new Set(outputs.map((o) => o.state));
      expect(states.has('windup')).toBe(true);
      expect(states.has('attack')).toBe(true);
      expect(states.has('recover')).toBe(true);

      const attack = outputs.find((o) => o.state === 'attack');
      expect(attack?.attacking).toBe(true);
      expect(attack?.pose.swinging).toBe(true);
      expect(attack?.attackDirection).toBeTruthy();
      expect(ATTACK_DIRECTIONS).toContain(attack?.attackDirection);

      for (const out of outputs) {
        expect(Number.isFinite(out.pose.position.x)).toBe(true);
        expect(Number.isFinite(out.pose.position.y)).toBe(true);
        expect(Number.isFinite(out.pose.position.z)).toBe(true);
        expect(Number.isFinite(out.pose.quaternion.x)).toBe(true);
        expect(Number.isFinite(out.pose.quaternion.w)).toBe(true);
        expect(out.pose.windupProgress).toBeGreaterThanOrEqual(0);
        expect(out.pose.windupProgress).toBeLessThanOrEqual(1);
      }
    });

    it('enters staggered on triggerStagger and recovers afterwards', () => {
      const ai = new EnemyAI('aggressive');
      ai.triggerStagger(300);
      const first = step(ai);
      expect(first.state).toBe('staggered');
      expect(first.guarding).toBe(false);

      let recovered = false;
      for (let i = 0; i < 80; i++) {
        const out = step(ai);
        if (out.state !== 'staggered') {
          recovered = true;
          break;
        }
      }
      expect(recovered).toBe(true);
    });

    it('enters staggered when the input reports enemyStaggered', () => {
      const ai = new EnemyAI('defensive');
      const out = step(ai, { enemyStaggered: true });
      expect(out.state).toBe('staggered');
      expect(out.pose.guarding).toBe(false);
    });
  });

  describe('aggressive personality', () => {
    it('approaches, attacks frequently and telegraphs with windupProgress', () => {
      const ai = new EnemyAI('aggressive');
      const outputs = runFor(ai, 5);
      const windups = outputs.filter((o) => o.state === 'windup');
      expect(windups.length).toBeGreaterThan(0);
      expect(windups.some((o) => o.pose.windupProgress > 0 && o.pose.windupProgress < 1)).toBe(true);

      let attackStarts = 0;
      let previousState = outputs[0]?.state ?? 'idle';
      for (const out of outputs) {
        if (out.state === 'attack' && previousState !== 'attack') attackStarts += 1;
        previousState = out.state;
      }
      expect(attackStarts).toBeGreaterThanOrEqual(2);
    });

    it('does not block the first incoming attack', () => {
      const ai = new EnemyAI('aggressive');
      // Advance toward the player for a moment first.
      runFor(ai, 0.4);
      const out = ai.update({
        dtSeconds: 1 / 60,
        playerAttacking: true,
        playerAttackDirection: 'slash-left',
      });
      expect(out.guarding).toBe(false);
    });

    it('attacks more often than the defensive personality', () => {
      const aggressive = new EnemyAI('aggressive');
      const defensive = new EnemyAI('defensive');
      const aggressiveAttacks = runFor(aggressive, 8).filter((o) => o.state === 'attack').length;
      const defensiveAttacks = runFor(defensive, 8).filter((o) => o.state === 'attack').length;
      expect(aggressiveAttacks).toBeGreaterThan(defensiveAttacks);
    });
  });

  describe('defensive personality', () => {
    it('guards or attempts a parry when the player swings', () => {
      const ai = new EnemyAI('defensive');
      const out = ai.update({
        dtSeconds: 1 / 60,
        playerAttacking: true,
        playerAttackDirection: 'slash-right',
      });
      expect(out.guarding).toBe(true);
      expect(['guard', 'parry_attempt']).toContain(out.state);
      expect(out.pose.guarding).toBe(true);
    });

    it('falls back from parry_attempt to guard, then counters after the swing ends', () => {
      const ai = new EnemyAI('defensive');
      const first = ai.update({
        dtSeconds: 0.02,
        playerAttacking: true,
        playerAttackDirection: 'slash-right',
      });
      expect(first.state).toBe('parry_attempt');

      let sawGuard = false;
      for (let i = 0; i < 12; i++) {
        const out = step(ai, {
          playerAttacking: true,
          playerAttackDirection: 'slash-right',
        });
        if (out.state === 'guard' && out.guarding) sawGuard = true;
      }
      expect(sawGuard).toBe(true);

      const counter = step(ai, { playerAttacking: false });
      expect(counter.state).toBe('counter');
      expect(counter.guarding).toBe(false);
      expect(counter.attackDirection).not.toBeNull();

      let attacked = false;
      for (let i = 0; i < 20; i++) {
        const out = step(ai, { playerAttacking: false });
        if (out.state === 'attack' && out.attacking) {
          attacked = true;
          break;
        }
      }
      expect(attacked).toBe(true);
    });
  });

  describe('tactical personality', () => {
    it('records the player recent attack directions', () => {
      const ai = new EnemyAI('tactical');
      const directions: AttackDirection[] = ['slash-left', 'thrust', 'slash-up'];
      for (const dir of directions) {
        step(ai, { playerAttacking: true, playerAttackDirection: dir });
        step(ai, { playerAttacking: false });
      }
      expect(ai.getPlayerAttackHistory()).toEqual(directions);
    });

    it('adapts defense when the player repeats a direction', () => {
      const ai = new EnemyAI('tactical');
      const first = step(ai, { playerAttacking: true, playerAttackDirection: 'slash-down' });
      expect(first.adapted).toBe(false);
      expect(first.guarding).toBe(false);

      step(ai, { playerAttacking: false });
      const repeated = step(ai, { playerAttacking: true, playerAttackDirection: 'slash-down' });
      expect(repeated.adapted).toBe(true);
      expect(repeated.guarding).toBe(true);
      expect(['guard', 'parry_attempt']).toContain(repeated.state);
    });

    it('does not adapt to a varied attack sequence', () => {
      const ai = new EnemyAI('tactical');
      const sequence: AttackDirection[] = ['slash-left', 'slash-right', 'thrust', 'slash-up'];
      let adapted = false;
      for (const dir of sequence) {
        const out = step(ai, { playerAttacking: true, playerAttackDirection: dir });
        if (out.adapted) adapted = true;
        step(ai, { playerAttacking: false });
      }
      expect(adapted).toBe(false);
    });

    it('varies its own attack patterns and never repeats the previous direction', () => {
      const ai = new EnemyAI('tactical');
      const directions: AttackDirection[] = [];
      let previousState = ai.getState();
      const outputs = runFor(ai, 14, {}, 0.03);
      for (const out of outputs) {
        if (out.state === 'attack' && previousState !== 'attack' && out.attackDirection) {
          directions.push(out.attackDirection);
        }
        previousState = out.state;
      }
      expect(directions.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < directions.length; i++) {
        expect(directions[i]).not.toBe(directions[i - 1]);
      }
    });
  });
});

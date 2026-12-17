import { describe, expect, it } from 'vitest';
import { CombatManager } from '../../apps/host/src/sword/CombatManager.js';
import {
  GameState,
  MAX_HP,
  MAX_POSTURE,
  MAX_STAMINA,
} from '../../apps/host/src/sword/GameState.js';
import { WEAPON_PRESETS } from '../../apps/host/src/sword/WeaponPhysics.js';
import type { HitContact } from '../../apps/host/src/sword/HitDetection.js';

function makeContact(overrides: Partial<HitContact> = {}): HitContact {
  return {
    kind: 'blade',
    weaponId: 'arming-sword',
    targetId: 'opponent',
    impactSpeed: 6,
    point: { x: 0, y: 1.5, z: -1.2 },
    normal: { x: 0, y: 0.1, z: 1 },
    ...overrides,
  };
}

function makeManager(options: ConstructorParameters<typeof CombatManager>[1] = {}) {
  return new CombatManager(new GameState(), options);
}

describe('CombatManager', () => {
  describe('health and hit reactions', () => {
    it('starts with full health and stamina', () => {
      const combat = makeManager();
      expect(combat.state.player.hp).toBe(MAX_HP);
      expect(combat.state.opponent.hp).toBe(MAX_HP);
      expect(combat.state.player.stamina).toBe(MAX_STAMINA);
      expect(combat.state.equippedWeapon).toBe('arming-sword');
    });

    it('applies blade damage, hit flash, reaction and records the event', () => {
      const combat = makeManager();
      const record = combat.applyContact(makeContact({ impactSpeed: 6 }), 100);

      expect(record).not.toBeNull();
      expect(record?.collider).toBe('blade');
      expect(record?.damage).toBeCloseTo(WEAPON_PRESETS['arming-sword'].baseDamage, 5);
      expect(combat.state.opponent.hp).toBeCloseTo(MAX_HP - record!.damage, 5);
      expect(combat.state.opponent.hitFlash).toBe(1);
      expect(combat.state.opponent.reaction).toBe('light');
      expect(combat.state.recentEvents).toHaveLength(1);
      expect(combat.state.recentEvents[0]?.impactSpeed).toBe(6);
      expect(combat.state.lastDamage).toBeCloseTo(record!.damage, 5);
    });

    it('deals less damage for handle contacts', () => {
      const combat = makeManager();
      const record = combat.applyContact(makeContact({ kind: 'handle', impactSpeed: 6 }), 100);
      expect(record?.collider).toBe('handle');
      expect(record?.damage).toBeCloseTo(
        WEAPON_PRESETS['arming-sword'].baseDamage *
          WEAPON_PRESETS['arming-sword'].handleDamageScale,
        5
      );
    });

    it('scales damage up with impact velocity and triggers heavy reactions', () => {
      const combat = makeManager();
      const record = combat.applyContact(makeContact({ impactSpeed: 12 }), 100);
      expect(record?.damage).toBeCloseTo(WEAPON_PRESETS['arming-sword'].baseDamage * 2, 5);
      expect(record?.reaction).toBe('heavy');
      expect(combat.state.opponent.reaction).toBe('heavy');
      expect(combat.state.opponent.reactionMs).toBeGreaterThan(0);
    });

    it('enforces the hit cooldown on repeated contacts', () => {
      const combat = makeManager();
      expect(combat.applyContact(makeContact(), 100)).not.toBeNull();
      expect(combat.applyContact(makeContact(), 200)).toBeNull();
      expect(combat.state.recentEvents).toHaveLength(1);
      expect(combat.applyContact(makeContact(), 500)).not.toBeNull();
      expect(combat.state.recentEvents).toHaveLength(2);
    });

    it('clamps health at zero and marks a winner', () => {
      const combat = makeManager();
      combat.applyDamage('opponent', 60);
      expect(combat.state.opponent.hp).toBe(40);
      expect(combat.state.opponent.defeated).toBe(false);
      combat.applyDamage('opponent', 100);
      expect(combat.state.opponent.hp).toBe(0);
      expect(combat.state.opponent.defeated).toBe(true);
      expect(combat.state.winner).toBe('player');
    });

    it('decays hit flash and reactions over time', () => {
      const combat = makeManager();
      combat.applyContact(makeContact({ impactSpeed: 6 }), 0);
      combat.update(0.1);
      expect(combat.state.opponent.hitFlash).toBeLessThan(1);
      expect(combat.state.opponent.hitFlash).toBeGreaterThan(0);
      expect(combat.state.opponent.reactionMs).toBeLessThan(220);

      for (let i = 0; i < 20; i++) combat.update(0.05);
      expect(combat.state.opponent.reaction).toBeNull();
      expect(combat.state.opponent.reactionMs).toBe(0);
      expect(combat.state.opponent.hitFlash).toBe(0);
    });
  });

  describe('stamina', () => {
    it('deducts swing cost and blocks swings when stamina is too low', () => {
      const combat = makeManager();
      const cost = WEAPON_PRESETS['arming-sword'].staminaCost;

      expect(combat.startSwing()).toBe(true);
      expect(combat.state.player.stamina).toBe(MAX_STAMINA - cost);

      for (let i = 0; i < 10; i++) combat.startSwing();
      expect(combat.state.player.stamina).toBe(0);
      expect(combat.startSwing()).toBe(false);
      expect(combat.canAffordSwing()).toBe(false);
    });

    it('uses the heavier weapon stamina cost', () => {
      const combat = makeManager();
      combat.switchWeapon();
      expect(combat.state.player.weapon).toBe('heavy-blade');
      const heavyCost = WEAPON_PRESETS['heavy-blade'].staminaCost;
      expect(combat.startSwing()).toBe(true);
      expect(combat.state.player.stamina).toBe(MAX_STAMINA - heavyCost);
    });

    it('regenerates stamina after the swing recovery delay', () => {
      const combat = makeManager();
      combat.startSwing();
      const afterSwing = combat.state.player.stamina;

      combat.update(0.1);
      combat.update(0.1);
      combat.update(0.1);
      combat.update(0.1);
      expect(combat.state.player.stamina).toBe(afterSwing);

      combat.update(0.1);
      expect(combat.state.player.stamina).toBeGreaterThan(afterSwing);

      for (let i = 0; i < 20; i++) combat.update(0.1);
      expect(combat.state.player.stamina).toBe(MAX_STAMINA);
    });

    it('cannot swing when unarmed', () => {
      const combat = makeManager();
      combat.dropWeapon();
      expect(combat.startSwing()).toBe(false);
    });
  });

  describe('knockback', () => {
    it('applies knockback velocity and displacement then recovers', () => {
      const combat = makeManager();
      const record = combat.applyContact(makeContact({ impactSpeed: 8 }), 0);
      expect(record).not.toBeNull();

      const opp = combat.state.opponent;
      expect(opp.knockbackVelocity.z).toBeGreaterThan(0);

      combat.update(0.1);
      expect(opp.knockbackOffset.z).toBeGreaterThan(0);

      const peak = opp.knockbackOffset.z;
      for (let i = 0; i < 80; i++) combat.update(0.05);
      expect(opp.knockbackOffset.z).toBeLessThan(peak);
      expect(Math.abs(opp.knockbackOffset.z)).toBeLessThan(0.05);
    });

    it('scales knockback with impact velocity', () => {
      const slow = makeManager();
      const fast = makeManager();
      slow.applyContact(makeContact({ impactSpeed: 6 }), 0);
      fast.applyContact(makeContact({ impactSpeed: 12 }), 0);
      expect(fast.state.opponent.knockbackVelocity.z).toBeGreaterThan(
        slow.state.opponent.knockbackVelocity.z
      );
    });
  });

  describe('guarding, parrying, blocking and clashes', () => {
    it('parries an incoming hit inside the 220ms window: 0 HP damage, attacker staggered', () => {
      const combat = makeManager();
      combat.setGuarding('player', true, 100);
      expect(combat.isInParryWindow('player', 200)).toBe(true);
      expect(combat.isInParryWindow('player', 320)).toBe(true);
      expect(combat.isInParryWindow('player', 321)).toBe(false);

      const record = combat.applyContact(
        makeContact({
          attacker: 'opponent',
          weaponId: 'heavy-blade',
          targetId: 'player',
          impactSpeed: 6,
          normal: { x: 0, y: 0.1, z: -1 },
        }),
        200
      );

      expect(record?.reaction).toBe('parried');
      expect(record?.damage).toBe(0);
      expect(combat.state.player.hp).toBe(MAX_HP);
      expect(combat.state.player.parryFlash).toBe(1);
      expect(combat.state.opponent.posture).toBeLessThan(MAX_POSTURE);
      expect(combat.state.opponent.staggeredMs).toBeGreaterThan(0);
      expect(combat.state.opponent.reaction).toBe('staggered');
    });

    it('blocks outside the parry window: reduces HP damage by 80%+ and drains stamina/posture', () => {
      const combat = makeManager();
      combat.setGuarding('opponent', true, 0);
      const rawDamage = WEAPON_PRESETS['arming-sword'].baseDamage;

      const record = combat.applyContact(makeContact({ impactSpeed: 6 }), 400);
      expect(record?.reaction).toBe('blocked');
      expect(record?.damage).toBeGreaterThan(0);
      expect(record?.damage).toBeLessThanOrEqual(rawDamage * 0.2 + 0.001);
      expect(combat.state.opponent.hp).toBeCloseTo(MAX_HP - record!.damage, 5);
      expect(combat.state.opponent.stamina).toBeLessThan(MAX_STAMINA);
      expect(combat.state.opponent.posture).toBeLessThan(MAX_POSTURE);
      expect(combat.state.opponent.guarding).toBe(true);
      expect(combat.state.opponent.reaction).toBe('blocked');
    });

    it('triggers staggered when blocking drains posture to 0', () => {
      const combat = makeManager();
      combat.setGuarding('opponent', true, 0);

      let record = combat.applyContact(makeContact({ impactSpeed: 6 }), 500);
      for (let i = 0; i < 6; i++) {
        if (combat.state.opponent.posture <= 0) break;
        record = combat.applyContact(makeContact({ impactSpeed: 6 }), 1000 + i * 500);
      }

      expect(combat.state.opponent.posture).toBe(0);
      expect(record?.reaction).toBe('staggered');
      expect(combat.state.opponent.staggeredMs).toBeGreaterThan(0);
      expect(combat.state.opponent.guarding).toBe(false);
    });

    it('resolves a weapon clash with 0 HP damage, mutual knockback and flash', () => {
      const combat = makeManager();
      const record = combat.applyClash(100, { x: 0, y: 1.3, z: -0.3 });

      expect(record?.reaction).toBe('clash');
      expect(record?.damage).toBe(0);
      expect(combat.state.player.hp).toBe(MAX_HP);
      expect(combat.state.opponent.hp).toBe(MAX_HP);
      expect(combat.state.player.knockbackVelocity.z).toBeGreaterThan(0);
      expect(combat.state.opponent.knockbackVelocity.z).toBeLessThan(0);
      expect(combat.state.player.parryFlash).toBe(1);
      expect(combat.state.opponent.parryFlash).toBe(1);
      expect(combat.state.player.reaction).toBe('clash');
      expect(combat.state.opponent.reaction).toBe('clash');

      // Clash cooldown prevents duplicate events in the same exchange.
      expect(combat.applyClash(200)).toBeNull();
      expect(combat.applyClash(700)).not.toBeNull();
    });

    it('supports opponent -> player hits that damage the player', () => {
      const combat = makeManager();
      const record = combat.applyContact(
        makeContact({
          attacker: 'opponent',
          weaponId: 'heavy-blade',
          targetId: 'player',
          impactSpeed: 6,
          normal: { x: 0, y: 0.1, z: -1 },
        }),
        100
      );
      expect(record).not.toBeNull();
      expect(record?.attacker).toBe('opponent');
      expect(record?.target).toBe('player');
      expect(combat.state.player.hp).toBeLessThan(MAX_HP);
      expect(combat.state.opponent.hp).toBe(MAX_HP);
      expect(combat.state.player.reaction).toBe('heavy');
    });

    it('ignores guard while staggered and decays parry flash over time', () => {
      const combat = makeManager();
      combat.setGuarding('opponent', true, 0);
      let t = 500;
      while (combat.state.opponent.staggeredMs <= 0 && t < 5000) {
        combat.applyContact(makeContact({ impactSpeed: 6 }), t);
        t += 500;
      }
      expect(combat.state.opponent.staggeredMs).toBeGreaterThan(0);
      combat.setGuarding('opponent', true, t);
      expect(combat.state.opponent.guarding).toBe(false);

      combat.state.player.parryFlash = 1;
      combat.update(0.1);
      expect(combat.state.player.parryFlash).toBeLessThan(1);
      expect(combat.state.player.parryFlash).toBeGreaterThan(0);
    });
  });

  describe('weapon drop, pickup and switch', () => {
    it('starts with a spare heavy blade on the arena floor', () => {
      const combat = makeManager();
      expect(combat.state.droppedWeapons).toHaveLength(1);
      expect(combat.state.droppedWeapons[0]?.weapon).toBe('heavy-blade');
    });

    it('drops the equipped weapon onto the floor and becomes unarmed', () => {
      const combat = makeManager();
      const dropped = combat.dropWeapon({ x: 0.4, y: 0, z: 0.2 });
      expect(dropped).not.toBeNull();
      expect(dropped?.weapon).toBe('arming-sword');
      expect(combat.state.player.weapon).toBeNull();
      expect(combat.state.equippedWeapon).toBeNull();
      expect(combat.state.droppedWeapons).toHaveLength(2);
      expect(dropped?.position.y).toBeGreaterThanOrEqual(0.14);
    });

    it('picks up the nearest dropped weapon within range', () => {
      const combat = makeManager();
      const dropped = combat.dropWeapon({ x: 0.3, y: 0.14, z: 0.3 });
      expect(dropped).not.toBeNull();

      const picked = combat.pickupWeapon({ x: 0.3, y: 0, z: 0.3 }, 1.5);
      expect(picked).toBe('arming-sword');
      expect(combat.state.player.weapon).toBe('arming-sword');
      expect(combat.state.equippedWeapon).toBe('arming-sword');
      expect(combat.state.droppedWeapons).toHaveLength(1);

      // Spare heavy blade is still on the floor out of reach of this point.
      expect(combat.state.droppedWeapons[0]?.weapon).toBe('heavy-blade');
    });

    it('refuses pickup when no floor weapon is in range', () => {
      const combat = makeManager();
      combat.dropWeapon({ x: 0.3, y: 0.14, z: 0.3 });
      expect(combat.pickupWeapon({ x: 10, y: 0, z: 10 }, 1)).toBeNull();
      expect(combat.state.player.weapon).toBeNull();
    });

    it('switches by swapping the equipped weapon with the floor weapon', () => {
      const combat = makeManager();
      expect(combat.state.equippedWeapon).toBe('arming-sword');
      expect(combat.state.droppedWeapons[0]?.weapon).toBe('heavy-blade');

      const switched = combat.switchWeapon();
      expect(switched).toBe('heavy-blade');
      expect(combat.state.player.weapon).toBe('heavy-blade');
      expect(combat.state.equippedWeapon).toBe('heavy-blade');
      expect(combat.state.droppedWeapons[0]?.weapon).toBe('arming-sword');

      const switchedAgain = combat.switchWeapon();
      expect(switchedAgain).toBe('arming-sword');
      expect(combat.state.droppedWeapons[0]?.weapon).toBe('heavy-blade');
    });

    it('toggles preset when there is no floor weapon to swap with', () => {
      const combat = new CombatManager(new GameState({ spareWeapon: null }));
      expect(combat.state.droppedWeapons).toHaveLength(0);
      expect(combat.switchWeapon()).toBe('heavy-blade');
      expect(combat.switchWeapon()).toBe('arming-sword');
    });

    it('picks up the spare when switching while unarmed', () => {
      const combat = makeManager();
      combat.dropWeapon({ x: 0.3, y: 0.14, z: 0.3 });
      expect(combat.state.player.weapon).toBeNull();
      const picked = combat.switchWeapon({ x: 0.3, y: 0, z: 0.3 });
      expect(picked).toBe('arming-sword');
      expect(combat.state.player.weapon).toBe('arming-sword');
    });

    it('E-key interact drops when armed and picks up when unarmed', () => {
      const combat = makeManager();
      const pos = { x: 0.3, y: 0, z: 0.3 };

      const drop = combat.handleInteract(pos);
      expect(drop.action).toBe('drop');
      expect(combat.state.player.weapon).toBeNull();

      const pickup = combat.handleInteract(pos);
      expect(pickup.action).toBe('pickup');
      expect(combat.state.player.weapon).not.toBeNull();
    });

    it('ignores stale contacts after a weapon is dropped', () => {
      const combat = makeManager();
      const stale = makeContact({ weaponId: 'arming-sword' });
      combat.dropWeapon();
      expect(combat.applyContact(stale, 100)).toBeNull();
      expect(combat.state.opponent.hp).toBe(MAX_HP);
    });

    it('resets duel state and weapons', () => {
      const combat = makeManager();
      combat.dropWeapon();
      combat.applyDamage('opponent', 40);
      combat.reset();
      expect(combat.state.opponent.hp).toBe(MAX_HP);
      expect(combat.state.player.weapon).toBe('arming-sword');
      expect(combat.state.droppedWeapons).toHaveLength(1);
      expect(combat.state.recentEvents).toHaveLength(0);
    });
  });
});

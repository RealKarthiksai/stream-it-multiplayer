import crypto from 'node:crypto';
import { getRaidClass, type RaidClassId } from '../../shared/game/rosters.js';
import type { PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  GameId,
  GameSnapshot,
  KombatFxEvent,
  ProjectilePublicState,
  RaidDeployable,
  RaidHazardZone,
  RaidHeroState,
  RaidSnapshotState,
  RoomPhase,
} from '../../shared/types/index.js';
import type { PlayerRegistry } from '../players/PlayerRegistry.js';
import { clamp, type GameSimulation, type SimulationStepResult } from './types.js';

const BOSS_RADIUS = 54;
const HERO_RADIUS = 20;

interface InternalHero extends RaidHeroState {
  isBot: boolean;
  dashActiveMs: number;
  dashDirX: number;
  dashDirY: number;
  invulnMs: number;
  attackCooldownMs: number;
  aiTimerMs: number;
}

interface InternalProj extends ProjectilePublicState {
  ttlMs: number;
  damage: number;
  fromBoss: boolean;
}

interface InternalHazard extends RaidHazardZone {
  ttlMs: number;
  maxTtlMs: number;
  tickDmgTimerMs: number;
}

export class RaidSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private tickCount = 0;
  private waveTimeSec = 0;
  private winnerId: string | null = null;
  private winnerName: string | null = null;

  private boss = {
    name: 'EL PATRÓN MECH-TITAN',
    controlledByPlayerId: null as string | null,
    x: 600,
    y: 200,
    vx: 0,
    vy: 0,
    angle: Math.PI / 2,
    hp: 2400,
    maxHp: 2400,
    phase: 1 as 1 | 2 | 3,
    stagger: 0,
    staggeredMs: 0,
    shielded: false,
    telegraphLabel: null as string | null,
    attackTimerMs: 1800,
    dashMs: 0,
    dashDirX: 0,
    dashDirY: 0,
    pylonsSpawnedPhase2: false,
    pylonsSpawnedPhase3: false,
  };

  private heroes: InternalHero[] = [];
  private hazards: InternalHazard[] = [];
  private deployables: Array<RaidDeployable & { fireTimerMs: number; ttlMs: number }> = [];
  private projectiles: InternalProj[] = [];
  private fx: KombatFxEvent[] = [];

  constructor(registry: PlayerRegistry, gameId: GameId = 'syndicate-raid') {
    this.registry = registry;
    this.gameId = gameId;
  }

  setGameId(gameId: GameId): void {
    this.gameId = gameId;
    this.registry.setGameId(gameId);
    this.resetPlayerPositions();
    this.resetTick();
  }

  getGameId(): GameId {
    return this.gameId;
  }

  getTick(): number {
    return this.tickCount;
  }

  getObstacles(): ArenaObstacle[] {
    return [];
  }

  getProjectiles(): ProjectilePublicState[] {
    return this.projectiles.map((p) => ({
      id: p.id,
      ownerId: p.ownerId,
      colorHex: p.colorHex,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      radius: p.radius,
      bouncesLeft: 0,
    }));
  }

  getRingInset(): number {
    return 0;
  }

  getWinner(): { winnerId: string | null; winnerName: string | null } {
    return { winnerId: this.winnerId, winnerName: this.winnerName };
  }

  resetTick(): void {
    this.tickCount = 0;
    this.waveTimeSec = 0;
    this.winnerId = null;
    this.winnerName = null;
    this.hazards = [];
    this.deployables = [];
    this.projectiles = [];
    this.fx = [];
  }

  setLoadout(playerId: string, loadoutId: string): boolean {
    const def = getRaidClass(loadoutId);
    const ok = this.registry.setLoadout(playerId, def.id);
    const hero = this.heroes.find((h) => h.playerId === playerId);
    if (hero) {
      hero.classId = def.id;
    }
    return ok;
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.winnerId = null;
    this.winnerName = null;
    this.waveTimeSec = 0;
    this.hazards = [];
    this.deployables = [];
    this.projectiles = [];
    this.fx = [];

    const players = this.registry.listActivePlayers();
    const bossPlayer = players.find((p) => p.loadoutId === 'boss');
    const squadPlayers = players.filter((p) => p.id !== bossPlayer?.id);

    const bossMaxHp = Math.max(1800, 1400 + squadPlayers.length * 420);
    this.boss = {
      name: bossPlayer ? `${bossPlayer.name} (TITAN)` : 'EL PATRÓN MECH-TITAN',
      controlledByPlayerId: bossPlayer?.id ?? null,
      x: 600,
      y: 210,
      vx: 0,
      vy: 0,
      angle: Math.PI / 2,
      hp: bossMaxHp,
      maxHp: bossMaxHp,
      phase: 1,
      stagger: 0,
      staggeredMs: 0,
      shielded: false,
      telegraphLabel: null,
      attackTimerMs: 1600,
      dashMs: 0,
      dashDirX: 0,
      dashDirY: 0,
      pylonsSpawnedPhase2: false,
      pylonsSpawnedPhase3: false,
    };

    this.heroes = squadPlayers.map((p, idx) => {
      const cls = getRaidClass(p.loadoutId);
      const angle = (idx / Math.max(1, squadPlayers.length)) * Math.PI + Math.PI * 0.12;
      return {
        playerId: p.id,
        name: p.name,
        classId: cls.id === 'boss' ? 'striker' : cls.id,
        colorHex: p.colorHex,
        x: 600 + Math.cos(angle) * 250,
        y: 520 + Math.sin(angle) * 75,
        vx: 0,
        vy: 0,
        angle: -Math.PI / 2,
        hp: cls.maxHp,
        maxHp: cls.maxHp,
        alive: true,
        downed: false,
        reviveProgress: 0,
        skillCooldownMs: 0,
        skillMaxCooldownMs: cls.id === 'vanguard' ? 5000 : cls.id === 'medic' ? 6500 : 5500,
        dashCooldownMs: 0,
        ultimateCharge: 0,
        shieldActiveMs: 0,
        damageDealt: 0,
        revives: 0,
        isBot: Boolean(p.isBot),
        dashActiveMs: 0,
        dashDirX: 0,
        dashDirY: 0,
        invulnMs: 900,
        attackCooldownMs: 0,
        aiTimerMs: 0,
      };
    });
  }

  applyInput(
    playerId: string,
    dx: number,
    dy: number,
    seq: number,
    sentAt?: number,
    receivedAt?: number
  ): boolean {
    return this.registry.updateInput(playerId, dx, dy, seq, sentAt, receivedAt);
  }

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const reg = this.registry.getInternalById(playerId);
    if (reg) {
      if (!reg.connected) return false;
      if (seq <= reg.lastActionSeq) return false;
      reg.lastActionSeq = seq;
    }

    // Player-controlled Boss actions!
    if (this.boss.controlledByPlayerId === playerId) {
      if (this.boss.staggeredMs > 0) return false;
      if (action === 'attack' || action === 'fire') {
        this.fireBossFan(5);
        return true;
      }
      if (action === 'special') {
        this.spawnBossMortars(3);
        return true;
      }
      if (action === 'dash') {
        const dx = reg?.inputDx ?? 0;
        const dy = reg?.inputDy ?? 1;
        const mag = Math.hypot(dx, dy) || 1;
        this.boss.dashDirX = dx / mag;
        this.boss.dashDirY = dy / mag;
        this.boss.dashMs = 360;
        return true;
      }
      if (action === 'super') {
        this.spawnBossLaser();
        return true;
      }
      return false;
    }

    const hero = this.heroes.find((h) => h.playerId === playerId);
    if (!hero || hero.downed || !hero.alive) return false;

    if (action === 'dash') {
      if (hero.dashCooldownMs > 0) return false;
      const dx = reg?.inputDx ?? Math.cos(hero.angle);
      const dy = reg?.inputDy ?? Math.sin(hero.angle);
      const mag = Math.hypot(dx, dy) || 1;
      hero.dashDirX = dx / mag;
      hero.dashDirY = dy / mag;
      hero.dashActiveMs = 190;
      hero.dashCooldownMs = 1100;
      hero.invulnMs = Math.max(hero.invulnMs, 240);
      return true;
    }

    if (action === 'attack' || action === 'fire') {
      if (hero.attackCooldownMs > 0) return false;
      this.performHeroPrimary(hero);
      return true;
    }

    if (action === 'special') {
      if (hero.skillCooldownMs > 0) return false;
      this.performHeroSkill(hero);
      return true;
    }

    if (action === 'super') {
      if (hero.ultimateCharge < 100) return false;
      hero.ultimateCharge = 0;
      this.performHeroUltimate(hero);
      return true;
    }

    return false;
  }

  private performHeroPrimary(hero: InternalHero): void {
    if (hero.classId === 'vanguard' || hero.classId === 'striker') {
      hero.attackCooldownMs = hero.classId === 'striker' ? 230 : 340;
      const dmg = hero.classId === 'striker' ? 44 : 32;
      const reach = hero.classId === 'striker' ? 115 : 105;
      if (Math.hypot(this.boss.x - hero.x, this.boss.y - hero.y) <= BOSS_RADIUS + reach) {
        this.damageBoss(hero, dmg, hero.classId === 'vanguard' ? 10 : 6);
      }
      for (const dep of this.deployables) {
        if (dep.kind === 'pylon' && Math.hypot(dep.x - hero.x, dep.y - hero.y) <= reach + 24) {
          dep.hp = Math.max(0, dep.hp - dmg * 1.4);
          this.pushFx('hit', dep.x, dep.y, '#2EC4B6');
        }
      }
      return;
    }

    // Ranged primary for Medic / Engineer
    hero.attackCooldownMs = hero.classId === 'engineer' ? 250 : 300;
    const angleToBoss = Math.atan2(this.boss.y - hero.y, this.boss.x - hero.x);
    hero.angle = angleToBoss;
    this.projectiles.push({
      id: crypto.randomUUID(),
      ownerId: hero.playerId,
      colorHex: hero.colorHex,
      x: hero.x + Math.cos(angleToBoss) * 26,
      y: hero.y + Math.sin(angleToBoss) * 26,
      vx: Math.cos(angleToBoss) * 720,
      vy: Math.sin(angleToBoss) * 720,
      radius: 7,
      bouncesLeft: 0,
      ttlMs: 1400,
      damage: hero.classId === 'engineer' ? 28 : 22,
      fromBoss: false,
    });
  }

  private performHeroSkill(hero: InternalHero): void {
    hero.skillCooldownMs = hero.skillMaxCooldownMs;
    if (hero.classId === 'vanguard') {
      hero.shieldActiveMs = 3400;
      this.pushFx('block', hero.x, hero.y, '#F5C542', 'AEGIS SHIELD');
    } else if (hero.classId === 'striker') {
      const ang = Math.atan2(this.boss.y - hero.y, this.boss.x - hero.x);
      hero.dashDirX = Math.cos(ang);
      hero.dashDirY = Math.sin(ang);
      hero.dashActiveMs = 210;
      if (Math.hypot(this.boss.x - hero.x, this.boss.y - hero.y) <= 220) {
        this.damageBoss(hero, 130, 14);
      }
    } else if (hero.classId === 'medic') {
      this.hazards.push({
        id: crypto.randomUUID(),
        kind: 'heal',
        x: hero.x,
        y: hero.y,
        radius: 115,
        progress: 1,
        ownerId: hero.playerId,
        ttlMs: 5500,
        maxTtlMs: 5500,
        tickDmgTimerMs: 0,
      });
      this.pushFx('crate', hero.x, hero.y, '#57CC5A', 'HEAL BEACON');
    } else if (hero.classId === 'engineer') {
      const ownedTurrets = this.deployables.filter((d) => d.kind === 'turret' && d.ownerId === hero.playerId);
      if (ownedTurrets.length >= 2) {
        const idx = this.deployables.findIndex((d) => d.id === ownedTurrets[0]!.id);
        if (idx >= 0) this.deployables.splice(idx, 1);
      }
      this.deployables.push({
        id: crypto.randomUUID(),
        kind: 'turret',
        ownerId: hero.playerId,
        x: hero.x,
        y: hero.y,
        hp: 100,
        maxHp: 100,
        colorHex: hero.colorHex,
        fireTimerMs: 400,
        ttlMs: 14000,
      });
      this.pushFx('crate', hero.x, hero.y, '#2EC4B6', 'TURRET ONLINE');
    }
  }

  private performHeroUltimate(hero: InternalHero): void {
    this.pushFx('super', hero.x, hero.y, hero.colorHex, getRaidClass(hero.classId).ultimateLabel);
    if (hero.classId === 'medic') {
      for (const mate of this.heroes) {
        mate.downed = false;
        mate.alive = true;
        mate.reviveProgress = 0;
        mate.hp = Math.min(mate.maxHp, mate.hp + 75);
      }
    } else if (hero.classId === 'engineer') {
      this.hazards.push({
        id: crypto.randomUUID(),
        kind: 'stasis',
        x: this.boss.x,
        y: this.boss.y,
        radius: 140,
        progress: 1,
        ownerId: hero.playerId,
        ttlMs: 3600,
        maxTtlMs: 3600,
        tickDmgTimerMs: 0,
      });
      this.damageBoss(hero, 150, 45);
    } else {
      if (Math.hypot(this.boss.x - hero.x, this.boss.y - hero.y) <= 260) {
        this.damageBoss(hero, 240, 35);
      }
    }
  }

  private damageBoss(attacker: InternalHero | null, rawDmg: number, staggerAdd: number): void {
    if (this.boss.shielded) {
      this.pushFx('block', this.boss.x, this.boss.y, '#2EC4B6', 'SHIELDED!');
      return;
    }
    const mult = this.boss.staggeredMs > 0 ? 1.85 : 1.0;
    const dmg = Math.round(rawDmg * mult);
    this.boss.hp = Math.max(0, this.boss.hp - dmg);
    if (attacker) {
      attacker.damageDealt += dmg;
      attacker.ultimateCharge = Math.min(100, attacker.ultimateCharge + 9);
      const reg = this.registry.getInternalById(attacker.playerId);
      if (reg) reg.score = Math.round(attacker.damageDealt / 10);
    }

    if (this.boss.staggeredMs <= 0) {
      this.boss.stagger = Math.min(100, this.boss.stagger + staggerAdd);
      if (this.boss.stagger >= 100) {
        this.boss.stagger = 0;
        this.boss.staggeredMs = 3800;
        this.boss.telegraphLabel = 'STAGGERED — BURST NOW!';
        this.pushFx('heavy', this.boss.x, this.boss.y, '#F5C542', 'STAGGER BREAK!');
      }
    }
    this.pushFx('hit', this.boss.x + (Math.random() - 0.5) * 36, this.boss.y, attacker?.colorHex ?? '#F5C542');
  }

  private fireBossFan(count: number): void {
    const baseAngle = this.boss.angle;
    const spread = 0.24;
    for (let i = 0; i < count; i++) {
      const ang = baseAngle + (i - (count - 1) / 2) * spread;
      this.projectiles.push({
        id: crypto.randomUUID(),
        ownerId: 'boss',
        colorHex: '#FF2A54',
        x: this.boss.x + Math.cos(ang) * (BOSS_RADIUS + 8),
        y: this.boss.y + Math.sin(ang) * (BOSS_RADIUS + 8),
        vx: Math.cos(ang) * 430,
        vy: Math.sin(ang) * 430,
        radius: 10,
        bouncesLeft: 0,
        ttlMs: 2600,
        damage: 24,
        fromBoss: true,
      });
    }
  }

  private spawnBossMortars(count: number): void {
    const aliveHeroes = this.heroes.filter((h) => !h.downed);
    for (let i = 0; i < count; i++) {
      const target = aliveHeroes[i % Math.max(1, aliveHeroes.length)];
      const x = target ? clamp(target.x + (Math.random() - 0.5) * 90, 90, 1110) : 200 + Math.random() * 800;
      const y = target ? clamp(target.y + (Math.random() - 0.5) * 90, 90, 630) : 160 + Math.random() * 440;
      this.hazards.push({
        id: crypto.randomUUID(),
        kind: 'mortar',
        x,
        y,
        radius: 95,
        progress: 0,
        ttlMs: 1350,
        maxTtlMs: 1350,
        tickDmgTimerMs: 0,
      });
    }
    this.boss.telegraphLabel = 'INCOMING MORTAR BARRAGE!';
  }

  private spawnBossLaser(): void {
    const alive = this.heroes.filter((h) => !h.downed);
    const target = alive[0];
    const angle = target ? Math.atan2(target.y - this.boss.y, target.x - this.boss.x) : Math.PI / 2;
    this.hazards.push({
      id: crypto.randomUUID(),
      kind: 'laser',
      x: this.boss.x,
      y: this.boss.y,
      radius: 36,
      angle,
      length: 920,
      progress: 0,
      ttlMs: 1200,
      maxTtlMs: 1200,
      tickDmgTimerMs: 0,
    });
    this.boss.telegraphLabel = 'CHARGING TITAN BEAM!';
  }

  private spawnShieldPylons(): void {
    this.deployables.push(
      {
        id: crypto.randomUUID(),
        kind: 'pylon',
        ownerId: 'boss',
        x: 240,
        y: 260,
        hp: 220,
        maxHp: 220,
        colorHex: '#2EC4B6',
        fireTimerMs: 0,
        ttlMs: 999999,
      },
      {
        id: crypto.randomUUID(),
        kind: 'pylon',
        ownerId: 'boss',
        x: 960,
        y: 260,
        hp: 220,
        maxHp: 220,
        colorHex: '#2EC4B6',
        fireTimerMs: 0,
        ttlMs: 999999,
      }
    );
    this.boss.shielded = true;
    this.boss.telegraphLabel = 'DESTROY SHIELD PYLONS!';
  }

  private damageHero(hero: InternalHero, dmg: number): void {
    if (hero.downed || hero.invulnMs > 0) return;
    if (hero.shieldActiveMs > 0) {
      this.pushFx('block', hero.x, hero.y, '#F5C542', 'BLOCKED');
      return;
    }
    hero.hp = Math.max(0, hero.hp - dmg);
    hero.invulnMs = 260;
    this.pushFx('hit', hero.x, hero.y, '#FF2A54');
    if (hero.hp <= 0) {
      hero.downed = true;
      hero.alive = false;
      hero.reviveProgress = 0;
      this.pushFx('heavy', hero.x, hero.y, '#FF2A54', 'DOWNED!');
    }
  }

  private pushFx(kind: KombatFxEvent['kind'], x: number, y: number, colorHex: string, label?: string): void {
    this.fx.push({ id: crypto.randomUUID(), kind, x, y, colorHex, label });
    if (this.fx.length > 20) this.fx.shift();
  }

  private stepHeroBot(hero: InternalHero, dtMs: number): void {
    hero.aiTimerMs -= dtMs;
    if (hero.aiTimerMs > 0) return;
    hero.aiTimerMs = 150 + Math.random() * 140;

    const reg = this.registry.getInternalById(hero.playerId);
    if (!reg) return;
    const dx = this.boss.x - hero.x;
    const dy = this.boss.y - hero.y;
    const dist = Math.hypot(dx, dy) || 1;
    const desired = hero.classId === 'striker' || hero.classId === 'vanguard' ? 80 : 270;
    const sign = dist > desired + 40 ? 1 : dist < desired - 40 ? -1 : 0.1;
    reg.inputDx = (dx / dist) * sign;
    reg.inputDy = (dy / dist) * sign;

    if (hero.ultimateCharge >= 100) {
      this.triggerAction(hero.playerId, 'super', this.tickCount);
    } else if (hero.skillCooldownMs <= 0) {
      this.triggerAction(hero.playerId, 'special', this.tickCount);
    } else if (hero.attackCooldownMs <= 0) {
      this.triggerAction(hero.playerId, 'attack', this.tickCount);
    }
  }

  step(phase: RoomPhase, dtSeconds: number): SimulationStepResult {
    this.tickCount += 1;
    if (phase !== 'playing') return { matchEnded: false, combatChanged: false };

    const dt = Math.min(0.05, dtSeconds);
    const dtMs = dt * 1000;
    this.waveTimeSec += dt;
    if (this.tickCount % 12 === 0 && this.fx.length > 0) {
      this.fx = this.fx.slice(-5);
    }

    // Boss Phase transitions
    const hpRatio = this.boss.hp / this.boss.maxHp;
    if (hpRatio <= 0.65 && this.boss.phase === 1) {
      this.boss.phase = 2;
      if (!this.boss.pylonsSpawnedPhase2) {
        this.boss.pylonsSpawnedPhase2 = true;
        this.spawnShieldPylons();
      }
    }
    if (hpRatio <= 0.3 && this.boss.phase === 2) {
      this.boss.phase = 3;
      this.boss.telegraphLabel = 'EL PATRÓN ENRAGED!';
    }

    const activePylons = this.deployables.filter((d) => d.kind === 'pylon' && d.hp > 0);
    this.boss.shielded = activePylons.length > 0;

    // Boss AI or Player-Boss Movement
    if (this.boss.staggeredMs > 0) {
      this.boss.staggeredMs = Math.max(0, this.boss.staggeredMs - dtMs);
      if (this.boss.staggeredMs <= 0) this.boss.telegraphLabel = null;
    } else if (this.boss.controlledByPlayerId) {
      const reg = this.registry.getInternalById(this.boss.controlledByPlayerId);
      const dx = this.boss.dashMs > 0 ? this.boss.dashDirX * 2.2 : reg?.inputDx ?? 0;
      const dy = this.boss.dashMs > 0 ? this.boss.dashDirY * 2.2 : reg?.inputDy ?? 0;
      this.boss.dashMs = Math.max(0, this.boss.dashMs - dtMs);
      this.boss.x = clamp(this.boss.x + dx * 225 * dt, 90, 1110);
      this.boss.y = clamp(this.boss.y + dy * 225 * dt, 90, 630);
      if (Math.hypot(dx, dy) > 0.1) this.boss.angle = Math.atan2(dy, dx);
    } else {
      // Autonomous El Patrón AI
      const alive = this.heroes.filter((h) => !h.downed);
      const target = alive[0];
      if (target) {
        const ang = Math.atan2(target.y - this.boss.y, target.x - this.boss.x);
        this.boss.angle = ang;
        if (this.boss.dashMs > 0) {
          this.boss.dashMs = Math.max(0, this.boss.dashMs - dtMs);
          this.boss.x = clamp(this.boss.x + this.boss.dashDirX * 520 * dt, 90, 1110);
          this.boss.y = clamp(this.boss.y + this.boss.dashDirY * 520 * dt, 90, 630);
        } else {
          const spd = this.boss.phase === 3 ? 130 : 90;
          this.boss.x = clamp(this.boss.x + Math.cos(ang) * spd * dt, 100, 1100);
          this.boss.y = clamp(this.boss.y + Math.sin(ang) * spd * dt, 100, 620);
        }
      }

      this.boss.attackTimerMs -= dtMs;
      if (this.boss.attackTimerMs <= 0) {
        this.boss.attackTimerMs = this.boss.phase === 3 ? 1350 : 2000;
        const roll = Math.random();
        if (roll < 0.42) {
          this.fireBossFan(this.boss.phase === 3 ? 7 : 5);
        } else if (roll < 0.78) {
          this.spawnBossMortars(this.boss.phase === 3 ? 4 : 2);
        } else {
          this.spawnBossLaser();
        }
      }
    }

    // Step Heroes
    for (const hero of this.heroes) {
      if (hero.skillCooldownMs > 0) hero.skillCooldownMs = Math.max(0, hero.skillCooldownMs - dtMs);
      if (hero.dashCooldownMs > 0) hero.dashCooldownMs = Math.max(0, hero.dashCooldownMs - dtMs);
      if (hero.attackCooldownMs > 0) hero.attackCooldownMs = Math.max(0, hero.attackCooldownMs - dtMs);
      if (hero.invulnMs > 0) hero.invulnMs = Math.max(0, hero.invulnMs - dtMs);
      if (hero.shieldActiveMs > 0) hero.shieldActiveMs = Math.max(0, hero.shieldActiveMs - dtMs);

      if (hero.downed) {
        // Check if alive teammate stands nearby to revive!
        const rescuer = this.heroes.find(
          (m) => !m.downed && m.playerId !== hero.playerId && Math.hypot(m.x - hero.x, m.y - hero.y) <= 68
        );
        if (rescuer) {
          hero.reviveProgress = Math.min(100, hero.reviveProgress + dt * (rescuer.classId === 'medic' ? 75 : 48));
          if (hero.reviveProgress >= 100) {
            hero.downed = false;
            hero.alive = true;
            hero.hp = Math.round(hero.maxHp * 0.65);
            hero.invulnMs = 1200;
            rescuer.revives += 1;
            this.pushFx('crate', hero.x, hero.y, '#57CC5A', 'REVIVED!');
          }
        } else {
          hero.reviveProgress = Math.max(0, hero.reviveProgress - dt * 14);
        }
        continue;
      }

      if (hero.isBot) {
        this.stepHeroBot(hero, dtMs);
      }

      const cls = getRaidClass(hero.classId);
      const reg = this.registry.getInternalById(hero.playerId);
      const dx = reg?.inputDx ?? 0;
      const dy = reg?.inputDy ?? 0;

      if (hero.dashActiveMs > 0) {
        hero.dashActiveMs = Math.max(0, hero.dashActiveMs - dtMs);
        hero.vx = hero.dashDirX * cls.speed * 2.5;
        hero.vy = hero.dashDirY * cls.speed * 2.5;
      } else {
        hero.vx = dx * cls.speed;
        hero.vy = dy * cls.speed;
      }

      hero.x = clamp(hero.x + hero.vx * dt, 56, 1144);
      hero.y = clamp(hero.y + hero.vy * dt, 56, 664);
      if (Math.hypot(hero.vx, hero.vy) > 15) {
        hero.angle = Math.atan2(hero.vy, hero.vx);
      }

      // Boss contact damage
      if (
        this.boss.staggeredMs <= 0 &&
        Math.hypot(hero.x - this.boss.x, hero.y - this.boss.y) <= BOSS_RADIUS + HERO_RADIUS
      ) {
        this.damageHero(hero, 18);
      }

      if (reg) {
        reg.x = hero.x;
        reg.y = hero.y;
        reg.hp = hero.hp;
        reg.maxHp = hero.maxHp;
        reg.alive = !hero.downed;
      }
    }

    // Step Deployables (Turrets & Pylons)
    const nextDeps: typeof this.deployables = [];
    for (const dep of this.deployables) {
      dep.ttlMs -= dtMs;
      if (dep.ttlMs <= 0 || dep.hp <= 0) continue;
      if (dep.kind === 'turret') {
        dep.fireTimerMs -= dtMs;
        if (dep.fireTimerMs <= 0) {
          dep.fireTimerMs = 480;
          const ang = Math.atan2(this.boss.y - dep.y, this.boss.x - dep.x);
          this.projectiles.push({
            id: crypto.randomUUID(),
            ownerId: dep.ownerId,
            colorHex: dep.colorHex,
            x: dep.x,
            y: dep.y,
            vx: Math.cos(ang) * 680,
            vy: Math.sin(ang) * 680,
            radius: 5,
            bouncesLeft: 0,
            ttlMs: 1400,
            damage: 16,
            fromBoss: false,
          });
        }
      }
      nextDeps.push(dep);
    }
    this.deployables = nextDeps;

    // Step Hazards
    const nextHazards: InternalHazard[] = [];
    for (const hz of this.hazards) {
      hz.ttlMs -= dtMs;
      hz.progress = clamp(1 - hz.ttlMs / hz.maxTtlMs, 0, 1);

      if (hz.kind === 'heal') {
        hz.tickDmgTimerMs += dtMs;
        if (hz.tickDmgTimerMs >= 450) {
          hz.tickDmgTimerMs = 0;
          for (const hero of this.heroes) {
            if (!hero.downed && Math.hypot(hero.x - hz.x, hero.y - hz.y) <= hz.radius) {
              hero.hp = Math.min(hero.maxHp, hero.hp + 12);
            }
          }
        }
      } else if (hz.kind === 'mortar' && hz.ttlMs <= 0) {
        this.pushFx('heavy', hz.x, hz.y, '#FF2A54', 'BOOM!');
        for (const hero of this.heroes) {
          if (Math.hypot(hero.x - hz.x, hero.y - hz.y) <= hz.radius) {
            this.damageHero(hero, 42);
          }
        }
        continue;
      } else if (hz.kind === 'laser' && hz.ttlMs <= 0) {
        const ang = hz.angle ?? 0;
        const len = hz.length ?? 900;
        const ex = hz.x + Math.cos(ang) * len;
        const ey = hz.y + Math.sin(ang) * len;
        this.pushFx('super', (hz.x + ex) * 0.5, (hz.y + ey) * 0.5, '#FF2A54');
        for (const hero of this.heroes) {
          // Point-to-segment distance check
          const vx = ex - hz.x;
          const vy = ey - hz.y;
          const t = clamp(((hero.x - hz.x) * vx + (hero.y - hz.y) * vy) / (vx * vx + vy * vy || 1), 0, 1);
          const px = hz.x + t * vx;
          const py = hz.y + t * vy;
          if (Math.hypot(hero.x - px, hero.y - py) <= 38) {
            this.damageHero(hero, 52);
          }
        }
        continue;
      }

      if (hz.ttlMs > 0) nextHazards.push(hz);
    }
    this.hazards = nextHazards;

    // Step Projectiles
    const nextProj: InternalProj[] = [];
    for (const p of this.projectiles) {
      p.ttlMs -= dtMs;
      if (p.ttlMs <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.x < 20 || p.x > 1180 || p.y < 20 || p.y > 700) continue;

      let hit = false;
      if (p.fromBoss) {
        for (const hero of this.heroes) {
          if (!hero.downed && Math.hypot(hero.x - p.x, hero.y - p.y) <= HERO_RADIUS + p.radius) {
            this.damageHero(hero, p.damage);
            hit = true;
            break;
          }
        }
      } else {
        for (const dep of this.deployables) {
          if (dep.kind === 'pylon' && Math.hypot(dep.x - p.x, dep.y - p.y) <= 26 + p.radius) {
            dep.hp = Math.max(0, dep.hp - p.damage * 1.3);
            this.pushFx('hit', dep.x, dep.y, '#2EC4B6');
            hit = true;
            break;
          }
        }
        if (!hit && Math.hypot(this.boss.x - p.x, this.boss.y - p.y) <= BOSS_RADIUS + p.radius) {
          const owner = this.heroes.find((h) => h.playerId === p.ownerId) ?? null;
          this.damageBoss(owner, p.damage, 4);
          hit = true;
        }
      }
      if (!hit) nextProj.push(p);
    }
    this.projectiles = nextProj;

    // Check Victory / Wipe
    if (this.boss.hp <= 0) {
      const mvp = [...this.heroes].sort((a, b) => b.damageDealt - a.damageDealt)[0];
      this.winnerId = mvp?.playerId ?? null;
      this.winnerName = mvp ? `${mvp.name} & SQUAD` : 'SYNDICATE SQUAD';
      return { matchEnded: true, combatChanged: true };
    }

    if (this.heroes.length > 0 && this.heroes.every((h) => h.downed)) {
      this.winnerId = this.boss.controlledByPlayerId ?? 'boss';
      this.winnerName = this.boss.name;
      return { matchEnded: true, combatChanged: true };
    }

    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const state: RaidSnapshotState = {
      waveTimeSec: Math.floor(this.waveTimeSec),
      boss: {
        name: this.boss.name,
        controlledByPlayerId: this.boss.controlledByPlayerId,
        x: Math.round(this.boss.x),
        y: Math.round(this.boss.y),
        angle: this.boss.angle,
        hp: Math.round(this.boss.hp),
        maxHp: this.boss.maxHp,
        phase: this.boss.phase,
        stagger: Math.round(this.boss.stagger),
        staggeredMs: Math.round(this.boss.staggeredMs),
        shielded: this.boss.shielded,
        telegraphLabel: this.boss.telegraphLabel,
      },
      heroes: this.heroes.map((h) => ({
        playerId: h.playerId,
        name: h.name,
        classId: h.classId,
        colorHex: h.colorHex,
        x: Math.round(h.x),
        y: Math.round(h.y),
        vx: Math.round(h.vx),
        vy: Math.round(h.vy),
        angle: h.angle,
        hp: Math.round(h.hp),
        maxHp: h.maxHp,
        alive: !h.downed,
        downed: h.downed,
        reviveProgress: Math.round(h.reviveProgress),
        skillCooldownMs: Math.round(h.skillCooldownMs),
        skillMaxCooldownMs: h.skillMaxCooldownMs,
        dashCooldownMs: Math.round(h.dashCooldownMs),
        ultimateCharge: Math.round(h.ultimateCharge),
        shieldActiveMs: Math.round(h.shieldActiveMs),
        damageDealt: Math.round(h.damageDealt),
        revives: h.revives,
      })),
      hazards: this.hazards,
      deployables: this.deployables.map((d) => ({
        id: d.id,
        kind: d.kind,
        ownerId: d.ownerId,
        x: Math.round(d.x),
        y: Math.round(d.y),
        hp: Math.round(d.hp),
        maxHp: d.maxHp,
        colorHex: d.colorHex,
      })),
      projectiles: this.getProjectiles(),
      fx: this.fx,
    };
    snapshot.raid = state;
  }
}

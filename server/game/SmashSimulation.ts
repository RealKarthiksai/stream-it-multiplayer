import crypto from 'node:crypto';
import type { PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  GameId,
  GameSnapshot,
  KombatFxEvent,
  ProjectilePublicState,
  RoomPhase,
  SmashFighterState,
  SmashPickup,
  SmashPlatform,
  SmashSnapshotState,
} from '../../shared/types/index.js';
import type { InternalPlayer, PlayerRegistry } from '../players/PlayerRegistry.js';
import { clamp, type GameSimulation, type SimulationStepResult } from './types.js';

const STAGE_PLATFORMS: SmashPlatform[] = [
  { x: 185, y: 520, w: 830, h: 30, passThrough: false },
  { x: 245, y: 375, w: 210, h: 16, passThrough: true },
  { x: 745, y: 375, w: 210, h: 16, passThrough: true },
  { x: 485, y: 245, w: 230, h: 16, passThrough: true },
];

const GRAVITY = 1950;
const MOVE_SPEED = 410;
const JUMP_VEL = -760;
const INITIAL_STOCKS = 3;

interface InternalSmashFighter extends SmashFighterState {
  isVirtualCpu: boolean;
  lastAttackerId: string | null;
  lastHitAtMs: number;
  aiTimerMs: number;
  aiDx: number;
  aiDy: number;
  attackCooldownMs: number;
}

export class SmashSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private tickCount = 0;
  private timeLeftSec = 120;
  private suddenDeath = false;
  private blastMargin = 110;
  private pickupSpawnMs = 5500;
  private winnerId: string | null = null;
  private winnerName: string | null = null;

  private fighters: InternalSmashFighter[] = [];
  private pickups: SmashPickup[] = [];
  private fx: KombatFxEvent[] = [];

  constructor(registry: PlayerRegistry, gameId: GameId = 'rooftop-smash') {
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
    return [];
  }

  getRingInset(): number {
    return 0;
  }

  getWinner(): { winnerId: string | null; winnerName: string | null } {
    return { winnerId: this.winnerId, winnerName: this.winnerName };
  }

  resetTick(): void {
    this.tickCount = 0;
    this.timeLeftSec = 120;
    this.suddenDeath = false;
    this.blastMargin = 110;
    this.pickupSpawnMs = 5500;
    this.winnerId = null;
    this.winnerName = null;
    this.pickups = [];
    this.fx = [];
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.winnerId = null;
    this.winnerName = null;
    this.timeLeftSec = 120;
    this.suddenDeath = false;
    this.blastMargin = 110;
    this.pickups = [];
    this.fx = [];

    const players = this.registry.listActivePlayers();
    this.fighters = [];

    const spawnXs = [280, 920, 420, 780, 520, 680, 340, 860];
    players.forEach((p, idx) => {
      this.fighters.push({
        playerId: p.id,
        name: p.name,
        colorHex: p.colorHex,
        x: spawnXs[idx % spawnXs.length]!,
        y: 320,
        vx: 0,
        vy: 0,
        facing: idx % 2 === 0 ? 1 : -1,
        damagePct: 0,
        stocks: INITIAL_STOCKS,
        jumpsLeft: 2,
        shieldHp: 100,
        shielding: false,
        grounded: false,
        attackKind: 'none',
        attackTimerMs: 0,
        hitstunMs: 0,
        invulnMs: 1200,
        koCount: 0,
        weaponBuffMs: 0,
        respawnMs: 0,
        isVirtualCpu: Boolean(p.isBot),
        lastAttackerId: null,
        lastHitAtMs: 0,
        aiTimerMs: 0,
        aiDx: 0,
        aiDy: 0,
        attackCooldownMs: 0,
      });
    });

    if (players.length === 1) {
      this.fighters.push({
        playerId: 'cpu-brawler',
        name: 'CPU RIVAL',
        colorHex: '#E02835',
        x: 840,
        y: 320,
        vx: 0,
        vy: 0,
        facing: -1,
        damagePct: 0,
        stocks: INITIAL_STOCKS,
        jumpsLeft: 2,
        shieldHp: 100,
        shielding: false,
        grounded: false,
        attackKind: 'none',
        attackTimerMs: 0,
        hitstunMs: 0,
        invulnMs: 1200,
        koCount: 0,
        weaponBuffMs: 0,
        respawnMs: 0,
        isVirtualCpu: true,
        lastAttackerId: null,
        lastHitAtMs: 0,
        aiTimerMs: 0,
        aiDx: 0,
        aiDy: 0,
        attackCooldownMs: 0,
      });
    }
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

  applyPadState(
    playerId: string,
    pad: {
      lx: number;
      ly: number;
      buttons: Record<string, boolean>;
      seq: number;
      sentAt?: number;
    },
    receivedAt?: number
  ): boolean {
    const ok = this.registry.updatePadState(playerId, pad, receivedAt);
    if (!ok) return false;
    const f = this.fighters.find((item) => item.playerId === playerId);
    if (f) {
      f.shielding = Boolean(pad.buttons.block) && f.shieldHp > 8;
    }
    return true;
  }

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const reg = this.registry.getInternalById(playerId);
    if (reg) {
      if (!reg.connected) return false;
      if (seq <= reg.lastActionSeq) return false;
      reg.lastActionSeq = seq;
    }

    const f = this.fighters.find((item) => item.playerId === playerId);
    if (!f || f.stocks <= 0 || f.respawnMs > 0) return false;

    if (action === 'block') {
      f.shielding = f.shieldHp > 8;
      return true;
    }
    if (action === 'block_release') {
      f.shielding = false;
      return true;
    }
    if (action === 'jump') {
      if (f.jumpsLeft > 0 && f.hitstunMs <= 0) {
        f.vy = JUMP_VEL;
        f.grounded = false;
        f.jumpsLeft -= 1;
        return true;
      }
      return false;
    }

    if (f.hitstunMs > 0 || f.attackCooldownMs > 0) return false;
    f.shielding = false;

    const dx = f.isVirtualCpu ? f.aiDx : reg?.inputDx ?? 0;
    const dy = f.isVirtualCpu ? f.aiDy : reg?.inputDy ?? 0;

    if (action === 'dash') {
      f.attackKind = 'dodge';
      f.attackTimerMs = 200;
      f.attackCooldownMs = 450;
      f.invulnMs = Math.max(f.invulnMs, 210);
      f.vx = (Math.abs(dx) > 0.2 ? Math.sign(dx) : f.facing) * 680;
      return true;
    }

    if (action === 'special') {
      if (dy < -0.45) {
        // Directional Up-B Recovery!
        f.attackKind = 'up_sp';
        f.attackTimerMs = 340;
        f.attackCooldownMs = 520;
        f.vy = -820;
        f.vx = dx * 320;
        f.grounded = false;
        this.performSmashHitbox(f, 11, 240, 290, 96, 1.0);
        return true;
      }
      if (dy > 0.45) {
        // Ground-pound dive!
        f.attackKind = 'down_sp';
        f.attackTimerMs = 320;
        f.attackCooldownMs = 500;
        f.vy = Math.max(f.vy, 760);
        this.performSmashHitbox(f, 15, 290, 340, 108, 1.15);
        return true;
      }
      // Side-Special dash cleave!
      f.attackKind = 'side_sp';
      f.attackTimerMs = 280;
      f.attackCooldownMs = 460;
      f.vx = f.facing * 720;
      this.performSmashHitbox(f, 13, 310, 320, 104, 1.1);
      return true;
    }

    if (action === 'heavy') {
      f.attackKind = 'smash';
      f.attackTimerMs = 300;
      f.attackCooldownMs = 420;
      this.performSmashHitbox(f, 18, 380, 420, 112, 1.35);
      return true;
    }

    if (action === 'attack' || action === 'fire') {
      f.attackKind = 'jab';
      f.attackTimerMs = 190;
      f.attackCooldownMs = 250;
      this.performSmashHitbox(f, 9, 210, 210, 94, 0.9);
      return true;
    }

    return false;
  }

  private performSmashHitbox(
    attacker: InternalSmashFighter,
    baseDamage: number,
    baseKb: number,
    kbScale: number,
    reach: number,
    mult: number
  ): void {
    const buff = attacker.weaponBuffMs > 0 ? 1.45 : 1.0;
    const hitX = attacker.x + attacker.facing * (reach * 0.55);
    const hitY = attacker.y - 24;

    for (const target of this.fighters) {
      if (target.playerId === attacker.playerId) continue;
      if (target.stocks <= 0 || target.respawnMs > 0 || target.invulnMs > 0) continue;

      if (Math.hypot(target.x - hitX, target.y - 24 - hitY) <= reach * 0.68) {
        if (target.shielding && target.shieldHp > 0) {
          target.shieldHp = Math.max(0, target.shieldHp - baseDamage * 2.2);
          target.vx = attacker.facing * 240;
          this.pushFx('block', target.x, target.y - 28, '#2EC4B6');
          if (target.shieldHp <= 0) {
            target.shielding = false;
            target.hitstunMs = 1200;
            this.pushFx('heavy', target.x, target.y - 40, '#FF2A54', 'SHIELD BREAK!');
          }
          continue;
        }

        const dmg = Math.round(baseDamage * buff * mult);
        target.damagePct += dmg;
        const launch = (baseKb + target.damagePct * (kbScale / 100) * 3.1) * buff;
        const angle = attacker.attackKind === 'down_sp' ? -Math.PI / 2.2 : -Math.PI / 4;
        target.vx = attacker.facing * Math.cos(angle) * launch;
        target.vy = Math.sin(angle) * launch - 90;
        target.grounded = false;
        target.hitstunMs = clamp(180 + target.damagePct * 2.8, 180, 950);
        target.lastAttackerId = attacker.playerId;
        target.lastHitAtMs = Date.now();
        this.pushFx(
          target.damagePct >= 90 ? 'heavy' : 'hit',
          target.x,
          target.y - 26,
          attacker.colorHex,
          `${target.damagePct}%`
        );
      }
    }
  }

  private pushFx(kind: KombatFxEvent['kind'], x: number, y: number, colorHex: string, label?: string): void {
    this.fx.push({ id: crypto.randomUUID(), kind, x, y, colorHex, label });
    if (this.fx.length > 20) this.fx.shift();
  }

  private stepBot(cpu: InternalSmashFighter, dtMs: number): void {
    cpu.aiTimerMs -= dtMs;
    if (cpu.aiTimerMs > 0) return;
    cpu.aiTimerMs = 110 + Math.random() * 120;

    // Recover onto main stage if off edge!
    if (cpu.x < 210 || cpu.x > 990 || cpu.y > 545) {
      cpu.aiDx = cpu.x < 600 ? 1 : -1;
      cpu.aiDy = -0.9;
      if (cpu.y > 530) {
        if (cpu.jumpsLeft > 0) this.triggerAction(cpu.playerId, 'jump', this.tickCount);
        else this.triggerAction(cpu.playerId, 'special', this.tickCount);
      }
      return;
    }

    const targets = this.fighters.filter(
      (o) => o.playerId !== cpu.playerId && o.stocks > 0 && o.respawnMs <= 0
    );
    if (targets.length === 0) return;

    let nearest = targets[0]!;
    let minD = Math.hypot(nearest.x - cpu.x, nearest.y - cpu.y);
    for (let i = 1; i < targets.length; i++) {
      const cand = targets[i]!;
      const d = Math.hypot(cand.x - cpu.x, cand.y - cpu.y);
      if (d < minD) {
        minD = d;
        nearest = cand;
      }
    }

    const dx = nearest.x - cpu.x;
    const dy = nearest.y - cpu.y;
    cpu.aiDx = Math.abs(dx) > 45 ? Math.sign(dx) * 0.9 : 0;
    cpu.aiDy = 0;

    if (dy < -85 && cpu.jumpsLeft > 0 && Math.random() < 0.45) {
      this.triggerAction(cpu.playerId, 'jump', this.tickCount);
    }

    if (minD < 115) {
      const roll = Math.random();
      if (roll < 0.45) this.triggerAction(cpu.playerId, 'attack', this.tickCount);
      else if (roll < 0.72) this.triggerAction(cpu.playerId, 'heavy', this.tickCount);
      else if (roll < 0.9) this.triggerAction(cpu.playerId, 'special', this.tickCount);
    } else if (minD < 210 && Math.random() < 0.25) {
      this.triggerAction(cpu.playerId, 'special', this.tickCount);
    }
  }

  step(phase: RoomPhase, dtSeconds: number, now: number = Date.now()): SimulationStepResult {
    this.tickCount += 1;
    if (phase !== 'playing') {
      return { matchEnded: false, combatChanged: false };
    }

    const dt = Math.min(0.05, dtSeconds);
    const dtMs = dt * 1000;
    if (this.tickCount % 12 === 0 && this.fx.length > 0) {
      this.fx = this.fx.slice(-5);
    }

    if (!this.suddenDeath) {
      this.timeLeftSec = Math.max(0, this.timeLeftSec - dt);
      if (this.timeLeftSec <= 0) {
        this.suddenDeath = true;
        for (const f of this.fighters) {
          if (f.stocks > 0) f.damagePct = Math.max(f.damagePct, 150);
        }
      }
    } else {
      this.blastMargin = Math.max(-80, this.blastMargin - dt * 18);
    }

    // Spawn pickups
    this.pickupSpawnMs -= dtMs;
    if (this.pickupSpawnMs <= 0 && this.pickups.length < 3) {
      this.pickupSpawnMs = 6000;
      const kinds: SmashPickup['kind'][] = ['star', 'bomb', 'medkit', 'bat'];
      this.pickups.push({
        id: crypto.randomUUID(),
        kind: kinds[Math.floor(Math.random() * kinds.length)]!,
        x: 280 + Math.random() * 640,
        y: 190 + Math.random() * 260,
      });
    }

    for (const f of this.fighters) {
      if (f.stocks <= 0) continue;

      if (f.respawnMs > 0) {
        f.respawnMs = Math.max(0, f.respawnMs - dtMs);
        if (f.respawnMs <= 0) {
          f.x = 600 + (Math.random() - 0.5) * 180;
          f.y = 140;
          f.vx = 0;
          f.vy = 0;
          f.damagePct = 0;
          f.invulnMs = 1500;
          f.jumpsLeft = 2;
        }
        continue;
      }

      if (f.attackTimerMs > 0) {
        f.attackTimerMs = Math.max(0, f.attackTimerMs - dtMs);
        if (f.attackTimerMs <= 0) f.attackKind = 'none';
      }
      if (f.attackCooldownMs > 0) f.attackCooldownMs = Math.max(0, f.attackCooldownMs - dtMs);
      if (f.hitstunMs > 0) f.hitstunMs = Math.max(0, f.hitstunMs - dtMs);
      if (f.invulnMs > 0) f.invulnMs = Math.max(0, f.invulnMs - dtMs);
      if (f.weaponBuffMs > 0) f.weaponBuffMs = Math.max(0, f.weaponBuffMs - dtMs);

      if (f.shielding) {
        f.shieldHp = Math.max(0, f.shieldHp - dt * 28);
        if (f.shieldHp <= 0) f.shielding = false;
      } else {
        f.shieldHp = Math.min(100, f.shieldHp + dt * 16);
      }

      if (f.isVirtualCpu) {
        this.stepBot(f, dtMs);
      }

      const reg: InternalPlayer | null = this.registry.getInternalById(f.playerId);
      const dx = f.isVirtualCpu ? f.aiDx : reg?.inputDx ?? 0;
      const dy = f.isVirtualCpu ? f.aiDy : reg?.inputDy ?? 0;

      if (f.hitstunMs <= 0 && f.attackKind !== 'side_sp' && f.attackKind !== 'dodge') {
        const moveScale = f.shielding ? 0.2 : f.grounded ? 1.0 : 0.85;
        f.vx += (dx * MOVE_SPEED * moveScale - f.vx) * Math.min(1, dt * 14);
        if (Math.abs(dx) > 0.2) f.facing = dx > 0 ? 1 : -1;

        if (dy < -0.7 && f.grounded && f.jumpsLeft > 0) {
          f.vy = JUMP_VEL;
          f.grounded = false;
          f.jumpsLeft -= 1;
        }
      } else {
        f.vx *= 0.96;
      }

      const prevY = f.y;
      f.vy += GRAVITY * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;

      // Platform collision
      f.grounded = false;
      for (const plat of STAGE_PLATFORMS) {
        if (plat.passThrough && dy > 0.65) continue;
        const withinX = f.x >= plat.x - 16 && f.x <= plat.x + plat.w + 16;
        if (withinX && f.vy >= 0 && prevY <= plat.y + 6 && f.y >= plat.y) {
          f.y = plat.y;
          f.vy = 0;
          f.grounded = true;
          f.jumpsLeft = 2;
          break;
        }
        if (!plat.passThrough && f.y > plat.y + 8 && f.y < plat.y + plat.h + 36) {
          if (prevY <= plat.y + plat.h && f.x > plat.x - 18 && f.x < plat.x + 16) {
            f.x = plat.x - 18;
            f.vx = Math.min(0, f.vx);
          } else if (prevY <= plat.y + plat.h && f.x < plat.x + plat.w + 18 && f.x > plat.x + plat.w - 16) {
            f.x = plat.x + plat.w + 18;
            f.vx = Math.max(0, f.vx);
          }
        }
      }

      // Check pickups
      this.pickups = this.pickups.filter((pk) => {
        if (Math.hypot(pk.x - f.x, pk.y - (f.y - 24)) > 36) return true;
        if (pk.kind === 'medkit') {
          f.damagePct = Math.max(0, f.damagePct - 35);
        } else if (pk.kind === 'bat' || pk.kind === 'star') {
          f.weaponBuffMs = 7000;
        } else if (pk.kind === 'bomb') {
          f.damagePct += 25;
          f.vy = -520;
          f.vx = (Math.random() < 0.5 ? -1 : 1) * 420;
          this.pushFx('heavy', f.x, f.y - 24, '#FF2A54', 'BOOM!');
        }
        this.pushFx('crate', pk.x, pk.y, '#F5C542');
        return false;
      });

      // Check Blast Zone Ring-Out
      const minBx = -this.blastMargin;
      const maxBx = 1200 + this.blastMargin;
      const minBy = -this.blastMargin - 40;
      const maxBy = 720 + this.blastMargin;
      if (f.x < minBx || f.x > maxBx || f.y < minBy || f.y > maxBy) {
        f.stocks -= 1;
        f.respawnMs = f.stocks > 0 ? 1200 : 0;
        this.pushFx(
          'fatality',
          clamp(f.x, 40, 1160),
          clamp(f.y, 40, 680),
          f.colorHex,
          'K.O.!'
        );
        if (f.lastAttackerId && now - f.lastHitAtMs < 6000) {
          const attacker = this.fighters.find((a) => a.playerId === f.lastAttackerId);
          if (attacker) attacker.koCount += 1;
          const regAtt = this.registry.getInternalById(f.lastAttackerId);
          if (regAtt) regAtt.score += 1;
        }
      }

      if (reg) {
        reg.x = f.x;
        reg.y = f.y;
        reg.score = f.koCount;
        reg.alive = f.stocks > 0 && f.respawnMs <= 0;
      }
    }

    const aliveCount = this.fighters.filter((f) => f.stocks > 0).length;
    if (this.fighters.length >= 2 && aliveCount <= 1) {
      const survivor = this.fighters.find((f) => f.stocks > 0) ?? this.fighters[0]!;
      this.winnerId = survivor.playerId;
      this.winnerName = survivor.name;
      return { matchEnded: true, combatChanged: true };
    }

    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const state: SmashSnapshotState = {
      timeLeftSec: Math.ceil(this.timeLeftSec),
      suddenDeath: this.suddenDeath,
      blastMargin: Math.round(this.blastMargin),
      platforms: STAGE_PLATFORMS,
      fighters: this.fighters.map((f) => ({
        playerId: f.playerId,
        name: f.name,
        colorHex: f.colorHex,
        x: Math.round(f.x),
        y: Math.round(f.y),
        vx: Math.round(f.vx),
        vy: Math.round(f.vy),
        facing: f.facing,
        damagePct: Math.round(f.damagePct),
        stocks: f.stocks,
        jumpsLeft: f.jumpsLeft,
        shieldHp: Math.round(f.shieldHp),
        shielding: f.shielding,
        grounded: f.grounded,
        attackKind: f.attackKind,
        attackTimerMs: Math.round(f.attackTimerMs),
        hitstunMs: Math.round(f.hitstunMs),
        invulnMs: Math.round(f.invulnMs),
        koCount: f.koCount,
        weaponBuffMs: Math.round(f.weaponBuffMs),
        respawnMs: Math.round(f.respawnMs),
      })),
      pickups: this.pickups,
      fx: this.fx,
    };
    snapshot.smash = state;
  }
}

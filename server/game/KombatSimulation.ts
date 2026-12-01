import crypto from 'node:crypto';
import {
  getKombatFighter,
  type CrowdModifierId,
  type KombatFighterId,
} from '../../shared/game/rosters.js';
import type { PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  FighterAnimState,
  GameId,
  GameSnapshot,
  KombatFxEvent,
  KombatSnapshotState,
  ProjectilePublicState,
  RoomPhase,
} from '../../shared/types/index.js';
import type { InternalPlayer, PlayerRegistry } from '../players/PlayerRegistry.js';
import { clamp, type GameSimulation, type SimulationStepResult } from './types.js';

const FLOOR_Y = 596;
const LEFT_WALL = 82;
const RIGHT_WALL = 1118;
const GRAVITY = 2150;
const BASE_MOVE_SPEED = 365;
const JUMP_VELOCITY = -820;
const FRAME_DT = 1 / 60;
const FINISH_HIM_DURATION_MS = 4500;
const FINISH_SEQUENCE: Array<'LEFT' | 'RIGHT' | 'UP' | 'DOWN' | 'FATAL'> = [
  'LEFT',
  'RIGHT',
  'DOWN',
  'FATAL',
];

interface MoveSpec {
  anim: FighterAnimState;
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  chip: number;
  hitstun: number;
  blockstun: number;
  pushX: number;
  launchY: number;
  rangeX: number;
  heightY: number;
  offsetY: number;
  meterGain: number;
  isLow?: boolean;
  isOverhead?: boolean;
  isThrow?: boolean;
  isHeavy?: boolean;
  armorFrames?: number;
}

type MoveKey =
  | 'light'
  | 'heavy'
  | 'sweep'
  | 'special_neutral'
  | 'special_forward'
  | 'special_up'
  | 'special_down'
  | 'throw'
  | 'super';

const MOVE_SPECS: Record<MoveKey, MoveSpec> = {
  light: {
    anim: 'attack_light',
    startup: 5,
    active: 4,
    recovery: 9,
    damage: 55,
    chip: 8,
    hitstun: 14,
    blockstun: 10,
    pushX: 170,
    launchY: 0,
    rangeX: 98,
    heightY: 64,
    offsetY: -76,
    meterGain: 7,
  },
  heavy: {
    anim: 'attack_heavy',
    startup: 10,
    active: 5,
    recovery: 16,
    damage: 115,
    chip: 18,
    hitstun: 22,
    blockstun: 15,
    pushX: 340,
    launchY: -360,
    rangeX: 118,
    heightY: 82,
    offsetY: -86,
    meterGain: 12,
    isHeavy: true,
    isOverhead: true,
  },
  sweep: {
    anim: 'attack_sweep',
    startup: 8,
    active: 5,
    recovery: 15,
    damage: 85,
    chip: 12,
    hitstun: 24,
    blockstun: 13,
    pushX: 200,
    launchY: -220,
    rangeX: 122,
    heightY: 42,
    offsetY: -24,
    meterGain: 9,
    isLow: true,
    isHeavy: true,
  },
  special_neutral: {
    anim: 'special_neutral',
    startup: 11,
    active: 4,
    recovery: 18,
    damage: 80,
    chip: 15,
    hitstun: 18,
    blockstun: 12,
    pushX: 210,
    launchY: 0,
    rangeX: 80,
    heightY: 64,
    offsetY: -72,
    meterGain: 10,
  },
  special_forward: {
    anim: 'special_forward',
    startup: 9,
    active: 10,
    recovery: 16,
    damage: 110,
    chip: 18,
    hitstun: 20,
    blockstun: 14,
    pushX: 380,
    launchY: -210,
    rangeX: 114,
    heightY: 74,
    offsetY: -74,
    meterGain: 11,
    isHeavy: true,
    armorFrames: 10,
  },
  special_up: {
    anim: 'special_up',
    startup: 6,
    active: 10,
    recovery: 20,
    damage: 125,
    chip: 20,
    hitstun: 24,
    blockstun: 14,
    pushX: 250,
    launchY: -620,
    rangeX: 105,
    heightY: 115,
    offsetY: -102,
    meterGain: 12,
    isHeavy: true,
  },
  special_down: {
    anim: 'special_down',
    startup: 8,
    active: 6,
    recovery: 16,
    damage: 95,
    chip: 14,
    hitstun: 24,
    blockstun: 12,
    pushX: 240,
    launchY: -280,
    rangeX: 118,
    heightY: 54,
    offsetY: -36,
    meterGain: 10,
    isLow: true,
  },
  throw: {
    anim: 'throw',
    startup: 5,
    active: 4,
    recovery: 17,
    damage: 120,
    chip: 0,
    hitstun: 28,
    blockstun: 0,
    pushX: 460,
    launchY: -380,
    rangeX: 86,
    heightY: 84,
    offsetY: -76,
    meterGain: 10,
    isThrow: true,
    isHeavy: true,
  },
  super: {
    anim: 'super',
    startup: 7,
    active: 12,
    recovery: 22,
    damage: 280,
    chip: 45,
    hitstun: 36,
    blockstun: 20,
    pushX: 520,
    launchY: -540,
    rangeX: 146,
    heightY: 100,
    offsetY: -80,
    meterGain: 0,
    isHeavy: true,
    armorFrames: 16,
  },
};

interface InternalFighter {
  playerId: string;
  name: string;
  isVirtualCpu: boolean;
  fighterId: KombatFighterId;
  colorHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  meter: number;
  roundsWon: number;
  anim: FighterAnimState;
  animFrame: number;
  blocking: boolean;
  blockHoldStartFrame: number;
  parryFrames: number;
  comboHits: number;
  comboDamage: number;
  grounded: boolean;
  armorFrames: number;
  hitstunFrames: number;
  hitFlashFrames: number;
  activeMove: MoveKey | null;
  moveFrame: number;
  moveHasHit: boolean;
  bufferedMove: MoveKey | null;
  bufferFrames: number;
  comboChainCount: number;
  aiTimerMs: number;
  aiInputDx: number;
  aiInputDy: number;
}

interface InternalKombatProj {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  radius: number;
  damage: number;
  colorHex: string;
  kind: 'fireball' | 'blade' | 'kunai' | 'shockwave' | 'crate';
  ttlFrames: number;
}

export class KombatSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private tickCount = 0;
  private accumulator = 0;
  private round = 1;
  private readonly maxRounds = 3;
  private roundTimeLeft = 99;
  private introFreezeFrames = 55;
  private roundResetFrames = 0;
  private hitstopFrames = 0;
  private bannerText: string | null = 'ROUND 1 — FIGHT!';
  private winnerId: string | null = null;
  private winnerName: string | null = null;

  private fighters: InternalFighter[] = [];
  private queuePlayerIds: string[] = [];
  private projectiles: InternalKombatProj[] = [];
  private fx: KombatFxEvent[] = [];

  private activeModifier: CrowdModifierId | null = null;
  private modifierTimerSec = 0;
  private modifierIntervalSec = 13;
  private crowdVotes: Record<CrowdModifierId, number> = {
    'double-meter': 0,
    'low-gravity': 0,
    'meteor-drop': 0,
    'hyper-heal': 0,
  };
  private playerVoted = new Set<string>();

  private finishHim = {
    active: false,
    winnerId: null as string | null,
    loserId: null as string | null,
    sequence: [...FINISH_SEQUENCE],
    progress: 0,
    remainingMs: 0,
    executed: false,
  };

  constructor(registry: PlayerRegistry, gameId: GameId = 'vice-kombat') {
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
    this.accumulator = 0;
    this.round = 1;
    this.roundTimeLeft = 99;
    this.introFreezeFrames = 55;
    this.roundResetFrames = 0;
    this.hitstopFrames = 0;
    this.bannerText = 'ROUND 1 — FIGHT!';
    this.winnerId = null;
    this.winnerName = null;
    this.projectiles = [];
    this.fx = [];
    this.activeModifier = null;
    this.modifierTimerSec = 0;
    this.modifierIntervalSec = 13;
    this.finishHim = {
      active: false,
      winnerId: null,
      loserId: null,
      sequence: [...FINISH_SEQUENCE],
      progress: 0,
      remainingMs: 0,
      executed: false,
    };
  }

  private createFighter(params: {
    playerId: string;
    name: string;
    fighterId: KombatFighterId;
    colorHex: string;
    side: 'left' | 'right';
    isVirtualCpu: boolean;
  }): InternalFighter {
    const def = getKombatFighter(params.fighterId);
    const maxHp = Math.round(1000 * def.weight);
    return {
      playerId: params.playerId,
      name: params.name,
      isVirtualCpu: params.isVirtualCpu,
      fighterId: def.id,
      colorHex: params.colorHex || def.primaryColor,
      x: params.side === 'left' ? 350 : 850,
      y: FLOOR_Y,
      vx: 0,
      vy: 0,
      facing: params.side === 'left' ? 1 : -1,
      hp: maxHp,
      maxHp,
      meter: 0,
      roundsWon: 0,
      anim: 'idle',
      animFrame: 0,
      blocking: false,
      blockHoldStartFrame: 0,
      parryFrames: 0,
      comboHits: 0,
      comboDamage: 0,
      grounded: true,
      armorFrames: 0,
      hitstunFrames: 0,
      hitFlashFrames: 0,
      activeMove: null,
      moveFrame: 0,
      moveHasHit: false,
      bufferedMove: null,
      bufferFrames: 0,
      comboChainCount: 0,
      aiTimerMs: 0,
      aiInputDx: 0,
      aiInputDy: 0,
    };
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.winnerId = null;
    this.winnerName = null;
    this.round = 1;
    this.roundTimeLeft = 99;
    this.introFreezeFrames = 55;
    this.roundResetFrames = 0;
    this.projectiles = [];
    this.fx = [];
    this.activeModifier = null;
    this.modifierTimerSec = 0;
    this.crowdVotes = {
      'double-meter': 0,
      'low-gravity': 0,
      'meteor-drop': 0,
      'hyper-heal': 0,
    };
    this.playerVoted.clear();
    this.finishHim = {
      active: false,
      winnerId: null,
      loserId: null,
      sequence: [...FINISH_SEQUENCE],
      progress: 0,
      remainingMs: 0,
      executed: false,
    };

    const all = this.registry.listActivePlayers();
    const p1 = all[0];
    const p2 = all[1];
    this.fighters = [];

    if (p1) {
      const f1 = getKombatFighter(p1.loadoutId);
      this.fighters.push(
        this.createFighter({
          playerId: p1.id,
          name: p1.name,
          fighterId: f1.id,
          colorHex: p1.colorHex,
          side: 'left',
          isVirtualCpu: Boolean(p1.isBot),
        })
      );
    }

    if (p2) {
      const f2 = getKombatFighter(p2.loadoutId);
      this.fighters.push(
        this.createFighter({
          playerId: p2.id,
          name: p2.name,
          fighterId: f2.id,
          colorHex: p2.colorHex,
          side: 'right',
          isVirtualCpu: Boolean(p2.isBot),
        })
      );
    } else if (p1) {
      // Auto-spawn a reactive AI sparring rival when 1 human launches solo
      const rivalPool: KombatFighterId[] = ['kai', 'titan', 'nyx', 'vex'];
      const rivalId = rivalPool.find((id) => id !== getKombatFighter(p1.loadoutId).id) ?? 'kai';
      const rivalDef = getKombatFighter(rivalId);
      this.fighters.push(
        this.createFighter({
          playerId: 'cpu-rival',
          name: `CPU ${rivalDef.name}`,
          fighterId: rivalId,
          colorHex: rivalDef.primaryColor,
          side: 'right',
          isVirtualCpu: true,
        })
      );
    }

    this.queuePlayerIds = all.slice(2).map((p) => p.id);
    this.bannerText = 'ROUND 1 — FIGHT!';
  }

  setLoadout(playerId: string, loadoutId: string): boolean {
    const def = getKombatFighter(loadoutId);
    const ok = this.registry.setLoadout(playerId, def.id);
    const active = this.fighters.find((f) => f.playerId === playerId);
    if (active) {
      active.fighterId = def.id;
    }
    return ok;
  }

  castCrowdVote(playerId: string, modifierId: string): boolean {
    if (!this.queuePlayerIds.includes(playerId)) return false;
    if (this.playerVoted.has(playerId)) return false;
    if (
      modifierId !== 'double-meter' &&
      modifierId !== 'low-gravity' &&
      modifierId !== 'meteor-drop' &&
      modifierId !== 'hyper-heal'
    ) {
      return false;
    }
    this.playerVoted.add(playerId);
    this.crowdVotes[modifierId] += 1;
    return true;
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
      rx?: number;
      ry?: number;
      buttons: Record<string, boolean>;
      seq: number;
      sentAt?: number;
    },
    receivedAt?: number
  ): boolean {
    const ok = this.registry.updatePadState(playerId, pad, receivedAt);
    if (!ok) return false;
    const fighter = this.fighters.find((f) => f.playerId === playerId);
    if (fighter) {
      const wantsBlock = Boolean(pad.buttons.block);
      if (wantsBlock && !fighter.blocking) {
        fighter.blockHoldStartFrame = this.tickCount;
      }
      fighter.blocking = wantsBlock;
    }
    return true;
  }

  private resolveDirectionalMove(fighter: InternalFighter, action: PlayerActionKind, dx: number, dy: number): MoveKey | null {
    if (action === 'attack' || action === 'fire') {
      return dy > 0.45 ? 'sweep' : 'light';
    }
    if (action === 'heavy') {
      return dy > 0.45 ? 'sweep' : 'heavy';
    }
    if (action === 'throw') return 'throw';
    if (action === 'super') return fighter.meter >= 100 ? 'super' : 'heavy';
    if (action === 'special' || action === 'dash') {
      if (dy < -0.45) return 'special_up';
      if (dy > 0.45) return 'special_down';
      if (dx * fighter.facing > 0.35) return 'special_forward';
      return 'special_neutral';
    }
    return null;
  }

  private handleFatalityInput(playerId: string, action: PlayerActionKind): boolean {
    if (!this.finishHim.active || this.finishHim.winnerId !== playerId || this.finishHim.executed) {
      return false;
    }
    const map: Partial<Record<PlayerActionKind, 'LEFT' | 'RIGHT' | 'UP' | 'DOWN' | 'FATAL'>> = {
      fatality_left: 'LEFT',
      fatality_right: 'RIGHT',
      fatality_up: 'UP',
      fatality_down: 'DOWN',
      fatality_exec: 'FATAL',
      super: 'FATAL',
    };
    const symbol = map[action];
    if (!symbol) return false;
    const expected = this.finishHim.sequence[this.finishHim.progress];
    if (symbol === expected) {
      this.finishHim.progress += 1;
      if (this.finishHim.progress >= this.finishHim.sequence.length) {
        this.executeFatality();
      }
      return true;
    }
    return false;
  }

  private executeFatality(): void {
    const winner = this.fighters.find((f) => f.playerId === this.finishHim.winnerId);
    const loser = this.fighters.find((f) => f.playerId === this.finishHim.loserId);
    if (!winner || !loser) return;
    this.finishHim.executed = true;
    this.finishHim.active = false;
    loser.anim = 'ko';
    loser.hp = 0;
    winner.anim = 'victory';
    this.bannerText = `FATALITY!! ${winner.name.toUpperCase()} WINS!`;
    this.hitstopFrames = 14;
    this.pushFx({
      kind: 'fatality',
      x: loser.x,
      y: loser.y - 60,
      colorHex: winner.colorHex,
      label: getKombatFighter(winner.fighterId).moves.fatalityName,
    });
    this.finalizeMatchWinner(winner);
  }

  private finalizeMatchWinner(winner: InternalFighter): void {
    this.winnerId = winner.playerId;
    this.winnerName = winner.name;
    const regWinner = this.registry.getInternalById(winner.playerId);
    if (regWinner) regWinner.score += 1;
  }

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const reg = this.registry.getInternalById(playerId);
    if (reg) {
      if (!reg.connected) return false;
      if (seq <= reg.lastActionSeq) return false;
      reg.lastActionSeq = seq;
    }

    if (this.finishHim.active) {
      return this.handleFatalityInput(playerId, action);
    }

    const fighter = this.fighters.find((f) => f.playerId === playerId);
    if (!fighter || this.introFreezeFrames > 0 || this.roundResetFrames > 0) return false;

    if (action === 'block') {
      if (!fighter.blocking) fighter.blockHoldStartFrame = this.tickCount;
      fighter.blocking = true;
      return true;
    }
    if (action === 'block_release') {
      fighter.blocking = false;
      return true;
    }
    if (action === 'jump') {
      if (fighter.grounded && fighter.hitstunFrames <= 0 && !fighter.activeMove) {
        fighter.vy = this.activeModifier === 'low-gravity' ? JUMP_VELOCITY * 0.8 : JUMP_VELOCITY;
        fighter.grounded = false;
        fighter.anim = 'jump';
        return true;
      }
      return false;
    }

    const dx = fighter.isVirtualCpu ? fighter.aiInputDx : reg?.inputDx ?? 0;
    const dy = fighter.isVirtualCpu ? fighter.aiInputDy : reg?.inputDy ?? 0;
    const move = this.resolveDirectionalMove(fighter, action, dx, dy);
    if (!move) return false;

    // Allow dial-a-combo canceling or 8-frame input buffering
    if (fighter.hitstunFrames <= 0 && !fighter.activeMove) {
      this.startMove(fighter, move);
    } else {
      fighter.bufferedMove = move;
      fighter.bufferFrames = 9;
    }
    return true;
  }

  private startMove(fighter: InternalFighter, move: MoveKey): void {
    const spec = MOVE_SPECS[move];
    if (move === 'super') {
      if (fighter.meter < 100) return;
      fighter.meter = 0;
      this.hitstopFrames = 10;
      this.bannerText = getKombatFighter(fighter.fighterId).moves.superName;
      this.pushFx({
        kind: 'super',
        x: fighter.x,
        y: fighter.y - 70,
        colorHex: fighter.colorHex,
        label: 'X-RAY OVERDRIVE',
      });
    }

    fighter.activeMove = move;
    fighter.moveFrame = 0;
    fighter.moveHasHit = false;
    fighter.blocking = false;
    fighter.anim = spec.anim;
    fighter.animFrame = 0;
    fighter.armorFrames = spec.armorFrames ?? 0;

    // Movement properties on specific specials
    const speedMult = getKombatFighter(fighter.fighterId).speed;
    if (move === 'special_forward') {
      if (fighter.fighterId === 'nyx') {
        // Phase behind opponent!
        const opponent = this.fighters.find((f) => f.playerId !== fighter.playerId);
        if (opponent) {
          fighter.x = clamp(opponent.x + opponent.facing * -88, LEFT_WALL, RIGHT_WALL);
          fighter.facing = opponent.x >= fighter.x ? 1 : -1;
        }
      } else {
        fighter.vx = fighter.facing * 640 * speedMult;
      }
    } else if (move === 'special_up') {
      fighter.vy = -560;
      fighter.grounded = false;
      fighter.vx = fighter.facing * 170;
    } else if (move === 'super') {
      fighter.vx = fighter.facing * 720;
    }
  }

  private pushFx(ev: Omit<KombatFxEvent, 'id'>): void {
    this.fx.push({ id: crypto.randomUUID(), ...ev });
    if (this.fx.length > 18) {
      this.fx.shift();
    }
  }

  private spawnProjectile(fighter: InternalFighter): void {
    const kindMap: Record<KombatFighterId, InternalKombatProj['kind']> = {
      vex: 'fireball',
      kai: 'blade',
      titan: 'shockwave',
      nyx: 'kunai',
    };
    const def = getKombatFighter(fighter.fighterId);
    this.projectiles.push({
      id: crypto.randomUUID(),
      ownerId: fighter.playerId,
      x: fighter.x + fighter.facing * 52,
      y: fighter.y - 68,
      vx: fighter.facing * (fighter.fighterId === 'nyx' ? 760 : 600),
      radius: fighter.fighterId === 'titan' ? 22 : 16,
      damage: Math.round(78 * def.power),
      colorHex: def.primaryColor,
      kind: kindMap[fighter.fighterId],
      ttlFrames: 95,
    });
  }

  private applyHit(
    attacker: InternalFighter,
    defender: InternalFighter,
    damage: number,
    chip: number,
    hitstun: number,
    blockstun: number,
    pushX: number,
    launchY: number,
    isThrow: boolean,
    isHeavy: boolean,
    isLow: boolean,
    isOverhead: boolean
  ): void {
    const canBlock =
      !isThrow &&
      defender.blocking &&
      defender.hitstunFrames <= 0 &&
      !defender.activeMove;

    const regDef = this.registry.getInternalById(defender.playerId);
    const defCrouching = (regDef?.inputDy ?? defender.aiInputDy) > 0.45;
    const heightCheck = isLow ? defCrouching : isOverhead ? !defCrouching : true;

    if (canBlock && heightCheck) {
      const heldFrames = this.tickCount - defender.blockHoldStartFrame;
      if (heldFrames <= 8) {
        // PERFECT PARRY!
        defender.anim = 'parry';
        defender.parryFrames = 14;
        defender.meter = Math.min(100, defender.meter + 22);
        this.hitstopFrames = 8;
        this.bannerText = 'PERFECT PARRY!';
        this.pushFx({
          kind: 'parry',
          x: (attacker.x + defender.x) / 2,
          y: defender.y - 72,
          colorHex: '#F5C542',
          label: 'PARRY!',
        });
        return;
      }

      // Guarded hit (chip damage)
      defender.hp = Math.max(1, defender.hp - chip);
      defender.hitstunFrames = blockstun;
      defender.vx = attacker.facing * (pushX * 0.6);
      defender.meter = Math.min(100, defender.meter + 6);
      attacker.meter = Math.min(100, attacker.meter + 5);
      this.hitstopFrames = 3;
      this.pushFx({
        kind: 'block',
        x: defender.x,
        y: defender.y - 72,
        colorHex: '#2EC4B6',
      });
      return;
    }

    // Check armor
    if (defender.armorFrames > 0 && !isThrow) {
      defender.hp = Math.max(1, defender.hp - Math.round(damage * 0.5));
      defender.hitFlashFrames = 5;
      this.pushFx({
        kind: 'hit',
        x: defender.x,
        y: defender.y - 70,
        colorHex: '#FF9E44',
        label: 'ARMOR',
      });
      return;
    }

    const powerMult = getKombatFighter(attacker.fighterId).power;
    const finalDmg = Math.round(damage * powerMult);
    defender.hp = Math.max(0, defender.hp - finalDmg);
    defender.activeMove = null;
    defender.hitstunFrames = hitstun;
    defender.hitFlashFrames = 7;
    defender.anim = launchY < -200 ? 'knockdown' : 'hitstun';
    defender.vx = attacker.facing * pushX;
    if (launchY < 0) {
      defender.vy = launchY;
      defender.grounded = false;
    }

    defender.comboHits += 1;
    defender.comboDamage += finalDmg;

    const meterMult = this.activeModifier === 'double-meter' ? 2 : 1;
    attacker.meter = Math.min(100, attacker.meter + 10 * meterMult);
    defender.meter = Math.min(100, defender.meter + 7 * meterMult);

    this.hitstopFrames = isHeavy ? 7 : 3;
    this.pushFx({
      kind: isHeavy ? 'heavy' : 'hit',
      x: defender.x,
      y: defender.y - 72,
      colorHex: attacker.colorHex,
      label:
        defender.comboHits >= 3
          ? `${defender.comboHits} HIT COMBO!`
          : isHeavy
            ? 'CRUSH!'
            : undefined,
    });
  }

  private stepFighterAi(cpu: InternalFighter, opponent: InternalFighter, dtMs: number): void {
    cpu.aiTimerMs -= dtMs;
    if (cpu.aiTimerMs > 0) return;
    cpu.aiTimerMs = 95 + Math.random() * 110;

    const dx = opponent.x - cpu.x;
    const absDist = Math.abs(dx);
    const dirToOpp = dx >= 0 ? 1 : -1;

    // Reactive defense when player attacks close
    if (opponent.activeMove && absDist < 140 && Math.random() < 0.45) {
      cpu.blocking = true;
      cpu.blockHoldStartFrame = this.tickCount;
      cpu.aiInputDx = 0;
      cpu.aiInputDy = 0;
      return;
    }
    cpu.blocking = false;

    if (cpu.meter >= 100 && absDist < 170 && Math.random() < 0.35) {
      this.triggerAction(cpu.playerId, 'super', Math.floor(this.tickCount));
      return;
    }

    if (absDist > 260) {
      cpu.aiInputDx = dirToOpp * 0.9;
      cpu.aiInputDy = 0;
      if (Math.random() < 0.25) {
        this.triggerAction(cpu.playerId, 'special', Math.floor(this.tickCount));
      }
      return;
    }

    if (absDist < 120) {
      cpu.aiInputDx = Math.random() < 0.3 ? -dirToOpp * 0.7 : dirToOpp * 0.4;
      cpu.aiInputDy = Math.random() < 0.25 ? 0.8 : 0;
      const roll = Math.random();
      if (roll < 0.36) {
        this.triggerAction(cpu.playerId, 'attack', Math.floor(this.tickCount));
      } else if (roll < 0.58) {
        this.triggerAction(cpu.playerId, 'heavy', Math.floor(this.tickCount));
      } else if (roll < 0.72) {
        this.triggerAction(cpu.playerId, 'throw', Math.floor(this.tickCount));
      } else if (roll < 0.85 && !opponent.grounded) {
        cpu.aiInputDy = -0.9;
        this.triggerAction(cpu.playerId, 'special', Math.floor(this.tickCount));
      }
      return;
    }

    cpu.aiInputDx = dirToOpp;
    cpu.aiInputDy = 0;
    if (Math.random() < 0.22) {
      this.triggerAction(cpu.playerId, 'special', Math.floor(this.tickCount));
    }
  }

  private stepSingleFrame(): boolean {
    this.tickCount += 1;

    // Clear short-lived FX every ~15 frames naturally via client, keep last tick clean
    if (this.tickCount % 10 === 0 && this.fx.length > 0) {
      this.fx = this.fx.slice(-4);
    }

    if (this.hitstopFrames > 0) {
      this.hitstopFrames -= 1;
      return false;
    }

    if (this.finishHim.active) {
      this.finishHim.remainingMs = Math.max(0, this.finishHim.remainingMs - FRAME_DT * 1000);
      if (this.finishHim.remainingMs <= 0) {
        const winner = this.fighters.find((f) => f.playerId === this.finishHim.winnerId);
        const loser = this.fighters.find((f) => f.playerId === this.finishHim.loserId);
        this.finishHim.active = false;
        if (loser) loser.anim = 'ko';
        if (winner) {
          winner.anim = 'victory';
          this.bannerText = `${winner.name.toUpperCase()} WINS BY K.O.!`;
          this.finalizeMatchWinner(winner);
          return true;
        }
      }
      return false;
    }

    if (this.introFreezeFrames > 0) {
      this.introFreezeFrames -= 1;
      if (this.introFreezeFrames === 0) {
        this.bannerText = null;
      }
      return false;
    }

    if (this.roundResetFrames > 0) {
      this.roundResetFrames -= 1;
      if (this.roundResetFrames === 0) {
        this.startNextRound();
      }
      return false;
    }

    // Round timer & crowd modifier timer
    this.roundTimeLeft = Math.max(0, this.roundTimeLeft - FRAME_DT);
    if (this.activeModifier) {
      this.modifierTimerSec -= FRAME_DT;
      if (this.modifierTimerSec <= 0) {
        this.activeModifier = null;
      }
    } else if (this.queuePlayerIds.length > 0) {
      this.modifierIntervalSec -= FRAME_DT;
      if (this.modifierIntervalSec <= 0) {
        this.modifierIntervalSec = 14;
        this.triggerHighestCrowdModifier();
      }
    }

    const [f1, f2] = this.fighters;
    if (!f1 || !f2) return false;

    const gravityScale = this.activeModifier === 'low-gravity' ? 0.62 : 1.0;

    for (const fighter of [f1, f2]) {
      const opponent = fighter === f1 ? f2 : f1;
      fighter.animFrame += 1;
      if (fighter.hitFlashFrames > 0) fighter.hitFlashFrames -= 1;
      if (fighter.armorFrames > 0) fighter.armorFrames -= 1;
      if (fighter.parryFrames > 0) fighter.parryFrames -= 1;

      if (fighter.isVirtualCpu) {
        this.stepFighterAi(fighter, opponent, FRAME_DT * 1000);
      }

      const reg = this.registry.getInternalById(fighter.playerId);
      const dx = fighter.isVirtualCpu ? fighter.aiInputDx : reg?.inputDx ?? 0;
      const dy = fighter.isVirtualCpu ? fighter.aiInputDy : reg?.inputDy ?? 0;

      // Update facing when grounded and idle/walking
      if (fighter.grounded && !fighter.activeMove && fighter.hitstunFrames <= 0) {
        fighter.facing = opponent.x >= fighter.x ? 1 : -1;
      }

      // Drain buffered move if ready or cancelable during recovery
      if (fighter.bufferFrames > 0) {
        fighter.bufferFrames -= 1;
        const canCancel =
          fighter.activeMove &&
          fighter.moveHasHit &&
          (fighter.activeMove === 'light' || fighter.activeMove === 'heavy') &&
          fighter.bufferedMove !== null;
        if ((fighter.hitstunFrames <= 0 && !fighter.activeMove) || canCancel) {
          const next = fighter.bufferedMove!;
          fighter.bufferedMove = null;
          fighter.bufferFrames = 0;
          this.startMove(fighter, next);
        }
      }

      if (fighter.hitstunFrames > 0) {
        fighter.hitstunFrames -= 1;
        fighter.vx *= 0.88;
        if (fighter.hitstunFrames === 0 && fighter.grounded) {
          fighter.comboHits = 0;
          fighter.comboDamage = 0;
          fighter.anim = 'idle';
        }
      } else if (fighter.activeMove) {
        const spec = MOVE_SPECS[fighter.activeMove];
        fighter.moveFrame += 1;

        if (fighter.moveFrame === spec.startup) {
          if (fighter.activeMove === 'special_neutral') {
            this.spawnProjectile(fighter);
          }
        }

        // Check active hitbox frames
        if (
          !fighter.moveHasHit &&
          fighter.moveFrame >= spec.startup &&
          fighter.moveFrame < spec.startup + spec.active &&
          fighter.activeMove !== 'special_neutral'
        ) {
          const hitCenterX = fighter.x + fighter.facing * (spec.rangeX * 0.55);
          const hitCenterY = fighter.y + spec.offsetY;
          const oppCenterY = opponent.y - 68;
          const dxHit = Math.abs(opponent.x - hitCenterX);
          const dyHit = Math.abs(oppCenterY - hitCenterY);

          if (dxHit <= spec.rangeX * 0.55 + 26 && dyHit <= spec.heightY * 0.5 + 42) {
            fighter.moveHasHit = true;
            this.applyHit(
              fighter,
              opponent,
              spec.damage,
              spec.chip,
              spec.hitstun,
              spec.blockstun,
              spec.pushX,
              spec.launchY,
              Boolean(spec.isThrow),
              Boolean(spec.isHeavy),
              Boolean(spec.isLow),
              Boolean(spec.isOverhead)
            );
          }
        }

        fighter.vx *= 0.86;
        const totalFrames = spec.startup + spec.active + spec.recovery;
        if (fighter.moveFrame >= totalFrames) {
          fighter.activeMove = null;
          fighter.moveFrame = 0;
          fighter.anim = fighter.grounded ? 'idle' : 'jump';
        }
      } else if (fighter.blocking && fighter.grounded) {
        fighter.vx = 0;
        fighter.anim = 'block';
      } else {
        const def = getKombatFighter(fighter.fighterId);
        if (fighter.grounded && dy > 0.55) {
          fighter.vx = 0;
          fighter.anim = 'crouch';
        } else {
          fighter.vx = dx * BASE_MOVE_SPEED * def.speed;
          if (fighter.grounded) {
            if (dy < -0.65) {
              fighter.vy = JUMP_VELOCITY * (this.activeModifier === 'low-gravity' ? 0.82 : 1);
              fighter.grounded = false;
              fighter.anim = 'jump';
            } else {
              fighter.anim = Math.abs(fighter.vx) > 20 ? 'walk' : 'idle';
            }
          }
        }
      }

      // Integrate velocity + gravity
      fighter.x = clamp(fighter.x + fighter.vx * FRAME_DT, LEFT_WALL, RIGHT_WALL);
      if (!fighter.grounded) {
        fighter.vy += GRAVITY * gravityScale * FRAME_DT;
        fighter.y += fighter.vy * FRAME_DT;
        if (fighter.y >= FLOOR_Y) {
          fighter.y = FLOOR_Y;
          fighter.vy = 0;
          fighter.grounded = true;
          if (!fighter.activeMove && fighter.hitstunFrames <= 0) {
            fighter.anim = 'idle';
          }
        }
      }
    }

    // Pushbox separation so fighters don't stand directly on top of each other
    const bodyDist = Math.abs(f2.x - f1.x);
    if (bodyDist < 54 && Math.abs(f2.y - f1.y) < 75) {
      const overlap = (54 - bodyDist) * 0.5;
      const sign = f2.x >= f1.x ? 1 : -1;
      f1.x = clamp(f1.x - sign * overlap, LEFT_WALL, RIGHT_WALL);
      f2.x = clamp(f2.x + sign * overlap, LEFT_WALL, RIGHT_WALL);
    }

    // Step projectiles & hazard crates
    const nextProj: InternalKombatProj[] = [];
    for (const proj of this.projectiles) {
      proj.ttlFrames -= 1;
      if (proj.ttlFrames <= 0) continue;
      proj.x += proj.vx * FRAME_DT;
      if (proj.x < LEFT_WALL - 30 || proj.x > RIGHT_WALL + 30) continue;

      let hit = false;
      for (const target of this.fighters) {
        if (target.playerId === proj.ownerId) continue;
        if (
          Math.abs(target.x - proj.x) <= proj.radius + 26 &&
          Math.abs(target.y - 68 - proj.y) <= proj.radius + 54
        ) {
          const attacker = this.fighters.find((f) => f.playerId === proj.ownerId) ?? target;
          this.applyHit(
            attacker,
            target,
            proj.damage,
            Math.round(proj.damage * 0.2),
            16,
            10,
            190,
            proj.kind === 'crate' ? -350 : 0,
            false,
            proj.kind === 'crate',
            false,
            false
          );
          hit = true;
          break;
        }
      }
      if (!hit) nextProj.push(proj);
    }
    this.projectiles = nextProj;

    // Sync HP back into PlayerRegistry HUD
    for (const f of this.fighters) {
      const reg = this.registry.getInternalById(f.playerId);
      if (reg) {
        reg.hp = f.hp;
        reg.maxHp = f.maxHp;
      }
    }

    // Check Round End / Time Out
    if (f1.hp <= 0 || f2.hp <= 0 || this.roundTimeLeft <= 0) {
      const roundWinner =
        f1.hp === f2.hp ? f1 : f1.hp > f2.hp ? f1 : f2;
      const roundLoser = roundWinner === f1 ? f2 : f1;
      roundWinner.roundsWon += 1;

      if (roundWinner.roundsWon >= 2) {
        if (roundLoser.hp <= 0 && !roundWinner.isVirtualCpu) {
          // Trigger interactive FINISH HIM phase!
          roundLoser.anim = 'dizzy';
          this.finishHim = {
            active: true,
            winnerId: roundWinner.playerId,
            loserId: roundLoser.playerId,
            sequence: [...FINISH_SEQUENCE],
            progress: 0,
            remainingMs: FINISH_HIM_DURATION_MS,
            executed: false,
          };
          this.bannerText = 'FINISH HIM!!';
          return false;
        }
        roundLoser.anim = 'ko';
        roundWinner.anim = 'victory';
        this.bannerText = `${roundWinner.name.toUpperCase()} WINS!`;
        this.finalizeMatchWinner(roundWinner);
        return true;
      }

      roundLoser.anim = 'ko';
      roundWinner.anim = 'victory';
      this.roundResetFrames = 95;
      this.bannerText = `${roundWinner.name.toUpperCase()} TAKES ROUND ${this.round}!`;
    }

    return false;
  }

  private triggerHighestCrowdModifier(): void {
    let bestId: CrowdModifierId | null = null;
    let bestCount = 0;
    for (const [k, v] of Object.entries(this.crowdVotes) as Array<[CrowdModifierId, number]>) {
      if (v > bestCount) {
        bestCount = v;
        bestId = k;
      }
    }
    if (!bestId) return;

    this.crowdVotes = {
      'double-meter': 0,
      'low-gravity': 0,
      'meteor-drop': 0,
      'hyper-heal': 0,
    };
    this.playerVoted.clear();
    this.activeModifier = bestId;
    this.modifierTimerSec = 10;

    if (bestId === 'hyper-heal') {
      const [f1, f2] = this.fighters;
      if (f1 && f2) {
        const trailing = f1.hp <= f2.hp ? f1 : f2;
        trailing.hp = Math.min(trailing.maxHp, trailing.hp + 150);
      }
    } else if (bestId === 'meteor-drop') {
      this.projectiles.push({
        id: crypto.randomUUID(),
        ownerId: 'crowd',
        x: 600,
        y: FLOOR_Y - 68,
        vx: (Math.random() < 0.5 ? -1 : 1) * 320,
        radius: 24,
        damage: 130,
        colorHex: '#F5C542',
        kind: 'crate',
        ttlFrames: 120,
      });
    }
    this.bannerText = `CROWD VOTE: ${bestId.toUpperCase().replace('-', ' ')}!`;
  }

  private startNextRound(): void {
    this.round += 1;
    this.roundTimeLeft = 99;
    this.introFreezeFrames = 45;
    this.projectiles = [];
    const [f1, f2] = this.fighters;
    if (f1) {
      f1.x = 350;
      f1.y = FLOOR_Y;
      f1.vx = 0;
      f1.vy = 0;
      f1.hp = f1.maxHp;
      f1.anim = 'idle';
      f1.activeMove = null;
      f1.hitstunFrames = 0;
      f1.comboHits = 0;
      f1.grounded = true;
    }
    if (f2) {
      f2.x = 850;
      f2.y = FLOOR_Y;
      f2.vx = 0;
      f2.vy = 0;
      f2.hp = f2.maxHp;
      f2.anim = 'idle';
      f2.activeMove = null;
      f2.hitstunFrames = 0;
      f2.comboHits = 0;
      f2.grounded = true;
    }
    this.bannerText = `ROUND ${this.round} — FIGHT!`;
  }

  step(phase: RoomPhase, dtSeconds: number): SimulationStepResult {
    if (phase !== 'playing') {
      return { matchEnded: false, combatChanged: false };
    }

    this.accumulator = Math.min(0.1, this.accumulator + dtSeconds);
    let matchEnded = false;
    while (this.accumulator >= FRAME_DT && !matchEnded) {
      this.accumulator -= FRAME_DT;
      if (this.stepSingleFrame()) {
        matchEnded = true;
      }
    }

    return { matchEnded, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const state: KombatSnapshotState = {
      round: this.round,
      maxRounds: this.maxRounds,
      roundTimerSec: Math.ceil(this.roundTimeLeft),
      bannerText: this.bannerText,
      hitstopFrames: this.hitstopFrames,
      activeModifier: this.activeModifier,
      modifierTimerSec: Math.ceil(this.modifierTimerSec),
      fighters: this.fighters.map((f) => ({
        playerId: f.playerId,
        name: f.name,
        fighterId: f.fighterId,
        colorHex: f.colorHex,
        x: Math.round(f.x),
        y: Math.round(f.y),
        vx: Math.round(f.vx),
        vy: Math.round(f.vy),
        facing: f.facing,
        hp: f.hp,
        maxHp: f.maxHp,
        meter: Math.round(f.meter),
        roundsWon: f.roundsWon,
        anim: f.anim,
        animFrame: f.animFrame,
        blocking: f.blocking,
        comboHits: f.comboHits,
        comboDamage: f.comboDamage,
        grounded: f.grounded,
        armorFrames: f.armorFrames,
        hitstunFrames: f.hitstunFrames,
        hitFlashFrames: f.hitFlashFrames,
      })),
      projectiles: this.projectiles.map((p) => ({
        id: p.id,
        ownerId: p.ownerId,
        x: Math.round(p.x),
        y: Math.round(p.y),
        vx: Math.round(p.vx),
        radius: p.radius,
        colorHex: p.colorHex,
        kind: p.kind,
      })),
      fx: this.fx,
      finishHim: { ...this.finishHim },
      queuePlayerIds: [...this.queuePlayerIds],
      crowdVotes: { ...this.crowdVotes },
    };

    snapshot.kombat = state;
  }
}

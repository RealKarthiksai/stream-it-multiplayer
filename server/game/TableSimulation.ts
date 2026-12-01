import type { ControllerHudPayload, PartyActionKind, PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  GameId,
  GameSnapshot,
  ProjectilePublicState,
  RoomPhase,
  TableCardRole,
  TableClaimAction,
  TableSnapshotState,
} from '../../shared/types/index.js';
import type { PlayerRegistry } from '../players/PlayerRegistry.js';
import type { GameSimulation, SimulationStepResult } from './types.js';

const ROLES: TableCardRole[] = ['ASSASSIN', 'BROKER', 'ENFORCER', 'HACKER'];

const CLAIMED_ROLE_MAP: Record<TableClaimAction, TableCardRole | null> = {
  income: null,
  tax: 'BROKER',
  steal: 'ENFORCER',
  assassinate: 'ASSASSIN',
  swap: 'HACKER',
};

interface TableSeatInternal {
  playerId: string;
  name: string;
  colorHex: string;
  isBot: boolean;
  cash: number;
  cards: TableCardRole[];
  alive: boolean;
  lastMove: string;
  botTimerMs: number;
}

export class TableSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private tickCount = 0;
  private round = 1;
  private turnIndex = 0;
  private phase: 'action' | 'challenge' | 'resolved' = 'action';
  private phaseTimerMs = 15000;
  private potCash = 12000;
  private bannerText = 'SYNDICATE TABLE OPEN';
  private pendingClaim: TableSnapshotState['pendingClaim'] = null;
  private passedSet = new Set<string>();
  private winnerId: string | null = null;
  private winnerName: string | null = null;
  private seats: TableSeatInternal[] = [];

  constructor(registry: PlayerRegistry, gameId: GameId = 'vice-table') {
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
    this.winnerId = null;
    this.winnerName = null;
  }

  private drawRole(): TableCardRole {
    return ROLES[Math.floor(Math.random() * ROLES.length)]!;
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.winnerId = null;
    this.winnerName = null;
    this.round = 1;
    this.turnIndex = 0;
    this.phase = 'action';
    this.phaseTimerMs = 15000;
    this.potCash = 12000;
    this.pendingClaim = null;
    this.passedSet.clear();

    this.seats = this.registry.listActivePlayers().map((p) => ({
      playerId: p.id,
      name: p.name,
      colorHex: p.colorHex,
      isBot: Boolean(p.isBot),
      cash: 5000,
      cards: [this.drawRole(), this.drawRole()],
      alive: true,
      lastMove: 'DEALT IN',
      botTimerMs: 1100 + Math.random() * 900,
    }));

    if (this.seats.length === 1) {
      this.seats.push(
        {
          playerId: 'cpu-dealer',
          name: 'CPU DON',
          colorHex: '#E02835',
          isBot: true,
          cash: 5000,
          cards: [this.drawRole(), this.drawRole()],
          alive: true,
          lastMove: 'DEALT IN',
          botTimerMs: 1200,
        },
        {
          playerId: 'cpu-viper',
          name: 'CPU VIPER',
          colorHex: '#2EC4B6',
          isBot: true,
          cash: 5000,
          cards: [this.drawRole(), this.drawRole()],
          alive: true,
          lastMove: 'DEALT IN',
          botTimerMs: 1400,
        }
      );
    }

    this.bannerText = `${this.seats[0]?.name ?? 'PLAYER'}'S TURN — ACT OR BLUFF!`;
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

  triggerAction(_playerId: string, _action: PlayerActionKind, _seq: number): boolean {
    return false;
  }

  private currentTurnSeat(): TableSeatInternal | null {
    return this.seats[this.turnIndex] ?? null;
  }

  private eliminateCard(seat: TableSeatInternal, reason: string): void {
    seat.cards.pop();
    seat.lastMove = reason;
    if (seat.cards.length <= 0) {
      seat.alive = false;
      seat.lastMove = 'BUSTED OUT';
    }
  }

  private advanceTurn(): void {
    const aliveSeats = this.seats.filter((s) => s.alive);
    if (aliveSeats.length <= 1) {
      const winner = aliveSeats[0] ?? [...this.seats].sort((a, b) => b.cash - a.cash)[0];
      if (winner) {
        this.winnerId = winner.playerId;
        this.winnerName = winner.name;
        const reg = this.registry.getInternalById(winner.playerId);
        if (reg) reg.score = winner.cash;
      }
      return;
    }

    for (let step = 1; step <= this.seats.length; step++) {
      const nextIdx = (this.turnIndex + step) % this.seats.length;
      if (nextIdx <= this.turnIndex) this.round += 1;
      const cand = this.seats[nextIdx]!;
      if (cand.alive) {
        this.turnIndex = nextIdx;
        this.phase = 'action';
        this.phaseTimerMs = 15000;
        this.pendingClaim = null;
        this.passedSet.clear();
        cand.botTimerMs = 1100 + Math.random() * 800;
        this.bannerText = `${cand.name.toUpperCase()}'S TURN`;
        return;
      }
    }
  }

  private resolvePendingClaim(): void {
    const claim = this.pendingClaim;
    if (!claim) return;
    const actor = this.seats.find((s) => s.playerId === claim.actorId);
    const target = claim.targetId ? this.seats.find((s) => s.playerId === claim.targetId) : null;
    if (actor && actor.alive) {
      if (claim.actionKind === 'income') {
        actor.cash += 750;
        actor.lastMove = 'CLEAN +$750';
      } else if (claim.actionKind === 'tax') {
        actor.cash += 1500;
        actor.lastMove = 'BROKER TAX +$1,500';
      } else if (claim.actionKind === 'swap') {
        actor.cash += 500;
        if (actor.cards.length > 0) actor.cards[0] = this.drawRole();
        actor.lastMove = 'HACKER SWAP +$500';
      } else if (claim.actionKind === 'steal' && target && target.alive) {
        const stolen = Math.min(1000, target.cash);
        target.cash -= stolen;
        actor.cash += stolen;
        actor.lastMove = `STOLE $${stolen} FROM ${target.name}`;
      } else if (claim.actionKind === 'assassinate' && target && target.alive) {
        actor.cash = Math.max(0, actor.cash - 2000);
        this.eliminateCard(target, `ASSASSINATED BY ${actor.name}`);
        actor.lastMove = `HIT ${target.name}`;
      }
      const reg = this.registry.getInternalById(actor.playerId);
      if (reg) reg.score = Math.round(actor.cash / 100);
    }

    this.phase = 'resolved';
    this.phaseTimerMs = 1400;
  }

  handlePartyAction(
    playerId: string,
    payload: { kind: PartyActionKind; value?: string; targetId?: string; seq: number }
  ): boolean {
    const seat = this.seats.find((s) => s.playerId === playerId);
    if (!seat || !seat.alive) return false;
    const reg = this.registry.getInternalById(playerId);
    if (reg) {
      if (!reg.connected) return false;
      if (payload.seq <= reg.lastActionSeq) return false;
      reg.lastActionSeq = payload.seq;
    }

    if (this.phase === 'action' && payload.kind === 'table_claim') {
      if (this.currentTurnSeat()?.playerId !== playerId) return false;
      const actionKind = payload.value as TableClaimAction | undefined;
      if (!actionKind || !(actionKind in CLAIMED_ROLE_MAP)) return false;
      if (actionKind === 'assassinate' && seat.cash < 2000) return false;

      const aliveOpps = this.seats.filter((s) => s.alive && s.playerId !== playerId);
      const needsTarget = actionKind === 'steal' || actionKind === 'assassinate';
      const target =
        (payload.targetId ? aliveOpps.find((o) => o.playerId === payload.targetId) : null) ??
        aliveOpps[0] ??
        null;

      const claimedRole = CLAIMED_ROLE_MAP[actionKind];
      this.pendingClaim = {
        actorId: seat.playerId,
        actorName: seat.name,
        actionKind,
        claimedRole,
        targetId: needsTarget ? (target?.playerId ?? null) : null,
        targetName: needsTarget ? (target?.name ?? null) : null,
      };

      if (!claimedRole) {
        this.bannerText = `${seat.name} TOOK CLEAN INCOME (+$750)`;
        this.resolvePendingClaim();
        return true;
      }

      this.phase = 'challenge';
      this.phaseTimerMs = 10000;
      this.passedSet.clear();
      this.bannerText = `${seat.name} CLAIMS ${claimedRole}! CALL BLUFF?`;
      return true;
    }

    if (this.phase === 'challenge' && this.pendingClaim && this.pendingClaim.actorId !== playerId) {
      if (payload.kind === 'table_pass') {
        this.passedSet.add(playerId);
        const oppCount = this.seats.filter((s) => s.alive && s.playerId !== this.pendingClaim!.actorId).length;
        if (this.passedSet.size >= oppCount) {
          this.bannerText = `NO CHALLENGE — ${this.pendingClaim.actorName}'S MOVE STANDS!`;
          this.resolvePendingClaim();
        }
        return true;
      }

      if (payload.kind === 'table_challenge') {
        const actor = this.seats.find((s) => s.playerId === this.pendingClaim!.actorId);
        const claimed = this.pendingClaim.claimedRole;
        if (!actor || !claimed) return false;

        const hasCardIdx = actor.cards.indexOf(claimed);
        if (hasCardIdx >= 0) {
          // Honest! Challenger loses a card, Actor swaps proof card and resolves action!
          actor.cards[hasCardIdx] = this.drawRole();
          this.eliminateCard(seat, `FALSE BLUFF CALL ON ${actor.name}`);
          this.bannerText = `HONEST ${claimed}! ${seat.name} LOSES A CARD!`;
          this.resolvePendingClaim();
        } else {
          // Bluff caught!
          this.eliminateCard(actor, `BLUFF CAUGHT BY ${seat.name}`);
          seat.cash += 500;
          this.bannerText = `BLUFF EXPOSED!! ${actor.name} LOSES A CARD!`;
          this.phase = 'resolved';
          this.phaseTimerMs = 1700;
        }
        return true;
      }
    }

    return false;
  }

  private stepBots(dtMs: number): void {
    if (this.phase === 'action') {
      const turnSeat = this.currentTurnSeat();
      if (!turnSeat || !turnSeat.isBot) return;
      turnSeat.botTimerMs -= dtMs;
      if (turnSeat.botTimerMs > 0) return;

      const opps = this.seats.filter((s) => s.alive && s.playerId !== turnSeat.playerId);
      const target = opps[Math.floor(Math.random() * opps.length)];
      let choice: TableClaimAction = 'tax';
      if (turnSeat.cash >= 2000 && Math.random() < 0.45) choice = 'assassinate';
      else if (Math.random() < 0.35) choice = 'steal';
      else if (Math.random() < 0.2) choice = 'income';
      this.handlePartyAction(turnSeat.playerId, {
        kind: 'table_claim',
        value: choice,
        targetId: target?.playerId,
        seq: this.tickCount,
      });
      return;
    }

    if (this.phase === 'challenge' && this.pendingClaim) {
      for (const s of this.seats) {
        if (!s.isBot || !s.alive || s.playerId === this.pendingClaim.actorId || this.passedSet.has(s.playerId)) {
          continue;
        }
        s.botTimerMs -= dtMs;
        if (s.botTimerMs <= 0) {
          s.botTimerMs = 1400;
          const isTarget = this.pendingClaim.targetId === s.playerId;
          const callProb = isTarget ? 0.42 : 0.18;
          this.handlePartyAction(s.playerId, {
            kind: Math.random() < callProb ? 'table_challenge' : 'table_pass',
            seq: this.tickCount,
          });
          break;
        }
      }
    }
  }

  step(phase: RoomPhase, dtSeconds: number): SimulationStepResult {
    this.tickCount += 1;
    if (phase !== 'playing') return { matchEnded: false, combatChanged: false };

    const dtMs = Math.min(0.1, dtSeconds) * 1000;
    this.phaseTimerMs -= dtMs;
    this.stepBots(dtMs);

    if (this.phase === 'action' && this.phaseTimerMs <= 0) {
      const turnSeat = this.currentTurnSeat();
      if (turnSeat) {
        this.handlePartyAction(turnSeat.playerId, {
          kind: 'table_claim',
          value: 'income',
          seq: this.tickCount,
        });
      }
    } else if (this.phase === 'challenge' && this.phaseTimerMs <= 0) {
      this.bannerText = `${this.pendingClaim?.actorName ?? 'PLAYER'}'S MOVE STANDS!`;
      this.resolvePendingClaim();
    } else if (this.phase === 'resolved' && this.phaseTimerMs <= 0) {
      this.advanceTurn();
      if (this.winnerId) {
        return { matchEnded: true, combatChanged: true };
      }
    }

    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const turn = this.currentTurnSeat();
    const state: TableSnapshotState = {
      round: this.round,
      turnPlayerId: turn?.playerId ?? null,
      turnPlayerName: turn?.name ?? null,
      phase: this.phase,
      timeLeftSec: Math.max(0, Math.ceil(this.phaseTimerMs / 1000)),
      potCash: this.potCash,
      bannerText: this.bannerText,
      pendingClaim: this.pendingClaim,
      passedPlayerIds: Array.from(this.passedSet),
      seats: this.seats.map((s) => ({
        playerId: s.playerId,
        name: s.name,
        colorHex: s.colorHex,
        cash: s.cash,
        cardsLeft: s.cards.length,
        alive: s.alive,
        lastMove: s.lastMove,
      })),
    };
    snapshot.table = state;
  }

  getPrivateControllerHud(
    _roomCode: string,
    playerId: string
  ): Partial<ControllerHudPayload> | null {
    const me = this.seats.find((s) => s.playerId === playerId);
    if (!me) return null;
    const turn = this.currentTurnSeat();
    return {
      table: {
        phase: this.phase,
        turnPlayerId: turn?.playerId ?? null,
        turnPlayerName: turn?.name ?? null,
        timeLeftSec: Math.max(0, Math.ceil(this.phaseTimerMs / 1000)),
        myCash: me.cash,
        myAlive: me.alive,
        myCards: [...me.cards],
        bannerText: this.bannerText,
        pendingClaim: this.pendingClaim,
        hasPassed: this.passedSet.has(playerId),
        opponents: this.seats
          .filter((s) => s.playerId !== playerId)
          .map((s) => ({
            playerId: s.playerId,
            name: s.name,
            cash: s.cash,
            cardsLeft: s.cards.length,
            alive: s.alive,
          })),
      },
    };
  }
}

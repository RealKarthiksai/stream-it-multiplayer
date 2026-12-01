import type { ControllerHudPayload, PartyActionKind, PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  GameId,
  GameSnapshot,
  MoleBodyMarker,
  MoleSnapshotState,
  MoleStation,
  ProjectilePublicState,
  RoomPhase,
} from '../../shared/types/index.js';
import type { PlayerRegistry } from '../players/PlayerRegistry.js';
import { clamp, type GameSimulation, type SimulationStepResult } from './types.js';

const MOLE_STATIONS: MoleStation[] = [
  { id: 'vault', label: 'VAULT LOCK', x: 240, y: 170 },
  { id: 'servers', label: 'SERVER RACK', x: 960, y: 170 },
  { id: 'breakers', label: 'POWER BREAKER', x: 240, y: 550 },
  { id: 'uplink', label: 'RADIO UPLINK', x: 960, y: 550 },
];

interface MoleActor {
  playerId: string;
  name: string;
  colorHex: string;
  isBot: boolean;
  role: 'CREW' | 'MOLE';
  x: number;
  y: number;
  alive: boolean;
  tasksDone: number;
  killCooldownMs: number;
  sabotageCooldownMs: number;
  votedFor: string | null;
  aiTimerMs: number;
  aiTargetIdx: number;
}

export class MoleSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private tickCount = 0;
  private phase: 'roam' | 'meeting' | 'results' = 'roam';
  private phaseTimerMs = 0;
  private taskProgress = 0;
  private taskGoal = 8;
  private lightsOutMs = 0;
  private bannerText = 'COMPLETE TASKS OR EXPOSE THE MOLE!';
  private winnerId: string | null = null;
  private winnerName: string | null = null;

  private actors: MoleActor[] = [];
  private bodies: MoleBodyMarker[] = [];

  constructor(registry: PlayerRegistry, gameId: GameId = 'syndicate-mole') {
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

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.winnerId = null;
    this.winnerName = null;
    this.phase = 'roam';
    this.phaseTimerMs = 0;
    this.taskProgress = 0;
    this.lightsOutMs = 0;
    this.bodies = [];
    this.bannerText = 'COMPLETE TASKS OR EXPOSE THE MOLE!';

    const list = this.registry.listActivePlayers();
    const moleCount = list.length >= 7 ? 2 : 1;
    const indices = list.map((_, idx) => idx).sort(() => Math.random() - 0.5);
    const moleIndices = new Set(indices.slice(0, moleCount));

    this.actors = list.map((p, idx) => {
      const ang = (idx / Math.max(1, list.length)) * Math.PI * 2;
      return {
        playerId: p.id,
        name: p.name,
        colorHex: p.colorHex,
        isBot: Boolean(p.isBot),
        role: moleIndices.has(idx) ? 'MOLE' : 'CREW',
        x: 600 + Math.cos(ang) * 120,
        y: 360 + Math.sin(ang) * 90,
        alive: true,
        tasksDone: 0,
        killCooldownMs: 6000,
        sabotageCooldownMs: 4000,
        votedFor: null,
        aiTimerMs: 250,
        aiTargetIdx: idx % MOLE_STATIONS.length,
      };
    });

    const crewCount = Math.max(1, this.actors.filter((a) => a.role === 'CREW').length);
    this.taskGoal = Math.max(6, crewCount * 2);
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
    if (action === 'fire' || action === 'attack') {
      return this.handlePartyAction(playerId, { kind: 'mole_task_complete', seq });
    }
    if (action === 'dash') {
      return this.handlePartyAction(playerId, { kind: 'mole_report', seq });
    }
    return false;
  }

  private nearestStation(actor: MoleActor): MoleStation | null {
    for (const st of MOLE_STATIONS) {
      if (Math.hypot(st.x - actor.x, st.y - actor.y) <= 85) return st;
    }
    return null;
  }

  private nearestCrewTarget(mole: MoleActor): MoleActor | null {
    let best: MoleActor | null = null;
    let bestD = 92;
    for (const cand of this.actors) {
      if (!cand.alive || cand.role === 'MOLE' || cand.playerId === mole.playerId) continue;
      const d = Math.hypot(cand.x - mole.x, cand.y - mole.y);
      if (d < bestD) {
        bestD = d;
        best = cand;
      }
    }
    return best;
  }

  private nearestBody(actor: MoleActor): MoleBodyMarker | null {
    for (const b of this.bodies) {
      if (Math.hypot(b.x - actor.x, b.y - actor.y) <= 95) return b;
    }
    return null;
  }

  handlePartyAction(
    playerId: string,
    payload: { kind: PartyActionKind; value?: string; targetId?: string; seq: number }
  ): boolean {
    const actor = this.actors.find((a) => a.playerId === playerId);
    if (!actor || !actor.alive) return false;
    const reg = this.registry.getInternalById(playerId);
    if (reg) {
      if (!reg.connected) return false;
      if (payload.seq <= reg.lastActionSeq) return false;
      reg.lastActionSeq = payload.seq;
    }

    if (this.phase === 'roam') {
      if (payload.kind === 'mole_task_complete' && actor.role === 'CREW') {
        const st = this.nearestStation(actor);
        if (!st) return false;
        actor.tasksDone += 1;
        this.taskProgress += 1;
        if (reg) reg.score = actor.tasksDone * 100;
        this.bannerText = `${actor.name} COMPLETED ${st.label}!`;
        return true;
      }

      if (payload.kind === 'mole_strike' && actor.role === 'MOLE') {
        if (actor.killCooldownMs > 0) return false;
        const target = this.nearestCrewTarget(actor);
        if (!target) return false;
        target.alive = false;
        actor.killCooldownMs = 13000;
        this.bodies.push({
          playerId: target.playerId,
          name: target.name,
          colorHex: target.colorHex,
          x: target.x,
          y: target.y,
        });
        this.bannerText = 'SILENT ELIMINATION IN THE COMPOUND...';
        return true;
      }

      if (payload.kind === 'mole_sabotage' && actor.role === 'MOLE') {
        if (actor.sabotageCooldownMs > 0) return false;
        actor.sabotageCooldownMs = 20000;
        this.lightsOutMs = 9000;
        this.bannerText = 'POWER SABOTAGED! LIGHTS OUT!';
        return true;
      }

      if (payload.kind === 'mole_report') {
        const body = this.nearestBody(actor);
        const nearCenter = Math.hypot(actor.x - 600, actor.y - 360) <= 95;
        if (!body && !nearCenter) return false;
        this.startMeeting(
          body ? `${actor.name} REPORTED ${body.name}'S BODY!` : `${actor.name} CALLED EMERGENCY MEETING!`
        );
        return true;
      }
    }

    if (this.phase === 'meeting' && payload.kind === 'mole_vote') {
      if (actor.votedFor !== null) return false;
      const choice = payload.targetId ?? 'SKIP';
      actor.votedFor = choice;
      const aliveCount = this.actors.filter((a) => a.alive).length;
      const votedCount = this.actors.filter((a) => a.alive && a.votedFor !== null).length;
      if (votedCount >= aliveCount) {
        this.tallyVotes();
      }
      return true;
    }

    return false;
  }

  private startMeeting(reason: string): void {
    this.phase = 'meeting';
    this.phaseTimerMs = 24000;
    this.lightsOutMs = 0;
    this.bannerText = reason;
    for (const a of this.actors) {
      a.votedFor = null;
      const idx = this.actors.indexOf(a);
      const ang = (idx / Math.max(1, this.actors.length)) * Math.PI * 2;
      a.x = 600 + Math.cos(ang) * 120;
      a.y = 360 + Math.sin(ang) * 90;
    }
  }

  private tallyVotes(): void {
    const counts = new Map<string, number>();
    for (const a of this.actors) {
      if (!a.alive || !a.votedFor) continue;
      counts.set(a.votedFor, (counts.get(a.votedFor) ?? 0) + 1);
    }

    let topId = 'SKIP';
    let topCount = 0;
    let tied = false;
    for (const [id, c] of counts.entries()) {
      if (c > topCount) {
        topCount = c;
        topId = id;
        tied = false;
      } else if (c === topCount) {
        tied = true;
      }
    }

    if (!tied && topId !== 'SKIP' && topCount > 0) {
      const target = this.actors.find((a) => a.playerId === topId);
      if (target) {
        target.alive = false;
        this.bannerText = `${target.name} WAS EJECTED (${target.role})!`;
      }
    } else {
      this.bannerText = 'VOTE TIED OR SKIPPED — NO EJECTION!';
    }

    this.bodies = [];
    this.phase = 'results';
    this.phaseTimerMs = 2600;
  }

  private checkWinConditions(): boolean {
    if (this.taskProgress >= this.taskGoal) {
      const crew = this.actors.find((a) => a.role === 'CREW') ?? this.actors[0];
      this.winnerId = crew?.playerId ?? null;
      this.winnerName = 'SYNDICATE CREW (TASKS COMPLETE)';
      return true;
    }

    const aliveMoles = this.actors.filter((a) => a.alive && a.role === 'MOLE');
    const aliveCrew = this.actors.filter((a) => a.alive && a.role === 'CREW');

    if (aliveMoles.length === 0) {
      this.winnerId = aliveCrew[0]?.playerId ?? null;
      this.winnerName = 'SYNDICATE CREW (ALL MOLES EXPOSED)';
      return true;
    }

    if (this.actors.length >= 3 && aliveMoles.length >= aliveCrew.length) {
      this.winnerId = aliveMoles[0]?.playerId ?? null;
      this.winnerName = `THE MOLE (${aliveMoles.map((m) => m.name).join(' & ')})`;
      return true;
    }

    return false;
  }

  private stepBot(actor: MoleActor, dtMs: number): void {
    if (!actor.isBot || !actor.alive) return;
    const reg = this.registry.getInternalById(actor.playerId);
    if (!reg) return;

    if (this.phase === 'meeting') {
      if (actor.votedFor === null) {
        actor.aiTimerMs -= dtMs;
        if (actor.aiTimerMs <= 0) {
          const candidates = this.actors.filter((a) => a.alive && a.playerId !== actor.playerId);
          const pick =
            Math.random() < 0.6 && candidates.length > 0
              ? candidates[Math.floor(Math.random() * candidates.length)]!.playerId
              : 'SKIP';
          this.handlePartyAction(actor.playerId, {
            kind: 'mole_vote',
            targetId: pick,
            seq: this.tickCount,
          });
        }
      }
      return;
    }

    if (this.phase !== 'roam') return;

    const st = MOLE_STATIONS[actor.aiTargetIdx % MOLE_STATIONS.length]!;
    const dx = st.x - actor.x;
    const dy = st.y - actor.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 35) {
      reg.inputDx = dx / dist;
      reg.inputDy = dy / dist;
    } else {
      reg.inputDx = 0;
      reg.inputDy = 0;
      actor.aiTimerMs -= dtMs;
      if (actor.aiTimerMs <= 0) {
        actor.aiTimerMs = 1500 + Math.random() * 1400;
        if (actor.role === 'CREW') {
          this.handlePartyAction(actor.playerId, { kind: 'mole_task_complete', seq: this.tickCount });
        }
        actor.aiTargetIdx = (actor.aiTargetIdx + 1) % MOLE_STATIONS.length;
      }
    }

    if (actor.role === 'MOLE' && actor.killCooldownMs <= 0 && Math.random() < 0.06) {
      this.handlePartyAction(actor.playerId, { kind: 'mole_strike', seq: this.tickCount });
    }
  }

  step(phase: RoomPhase, dtSeconds: number): SimulationStepResult {
    this.tickCount += 1;
    if (phase !== 'playing') return { matchEnded: false, combatChanged: false };

    const dt = Math.min(0.1, dtSeconds);
    const dtMs = dt * 1000;
    if (this.lightsOutMs > 0) this.lightsOutMs = Math.max(0, this.lightsOutMs - dtMs);

    if (this.phase === 'meeting') {
      this.phaseTimerMs -= dtMs;
      for (const a of this.actors) this.stepBot(a, dtMs);
      if (this.phaseTimerMs <= 0) {
        this.tallyVotes();
      }
      return { matchEnded: false, combatChanged: false };
    }

    if (this.phase === 'results') {
      this.phaseTimerMs -= dtMs;
      if (this.phaseTimerMs <= 0) {
        if (this.checkWinConditions()) {
          return { matchEnded: true, combatChanged: true };
        }
        this.phase = 'roam';
        this.bannerText = 'ROUND RESUMED — WATCH YOUR BACK!';
      }
      return { matchEnded: false, combatChanged: false };
    }

    // Roam phase
    for (const actor of this.actors) {
      if (actor.killCooldownMs > 0) actor.killCooldownMs = Math.max(0, actor.killCooldownMs - dtMs);
      if (actor.sabotageCooldownMs > 0) actor.sabotageCooldownMs = Math.max(0, actor.sabotageCooldownMs - dtMs);
      if (!actor.alive) continue;

      this.stepBot(actor, dtMs);
      const reg = this.registry.getInternalById(actor.playerId);
      const dx = reg?.inputDx ?? 0;
      const dy = reg?.inputDy ?? 0;
      actor.x = clamp(actor.x + dx * 290 * dt, 70, 1130);
      actor.y = clamp(actor.y + dy * 290 * dt, 70, 650);
      if (reg) {
        reg.x = actor.x;
        reg.y = actor.y;
        reg.alive = actor.alive;
      }
    }

    if (this.checkWinConditions()) {
      return { matchEnded: true, combatChanged: true };
    }

    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const votes: Record<string, number> = {};
    for (const a of this.actors) {
      if (a.votedFor) votes[a.votedFor] = (votes[a.votedFor] ?? 0) + 1;
    }

    const state: MoleSnapshotState = {
      phase: this.phase,
      timeLeftSec: Math.max(0, Math.ceil(this.phaseTimerMs / 1000)),
      taskProgress: this.taskProgress,
      taskGoal: this.taskGoal,
      lightsOutMs: Math.round(this.lightsOutMs),
      bannerText: this.bannerText,
      stations: MOLE_STATIONS,
      bodies: this.bodies,
      players: this.actors.map((a) => ({
        playerId: a.playerId,
        name: a.name,
        colorHex: a.colorHex,
        x: Math.round(a.x),
        y: Math.round(a.y),
        alive: a.alive,
        tasksDone: a.tasksDone,
        hasVoted: a.votedFor !== null,
      })),
      votes,
    };
    snapshot.mole = state;
  }

  getPrivateControllerHud(
    _roomCode: string,
    playerId: string
  ): Partial<ControllerHudPayload> | null {
    const me = this.actors.find((a) => a.playerId === playerId);
    if (!me) return null;
    const nearSt = this.nearestStation(me);
    const nearTarget = me.role === 'MOLE' ? this.nearestCrewTarget(me) : null;
    const nearBody = this.nearestBody(me);
    return {
      mole: {
        phase: this.phase,
        timeLeftSec: Math.max(0, Math.ceil(this.phaseTimerMs / 1000)),
        myRole: me.role,
        myAlive: me.alive,
        myTasksDone: me.tasksDone,
        nearStationId: nearSt?.id ?? null,
        nearStationLabel: nearSt?.label ?? null,
        nearTargetId: nearTarget?.playerId ?? null,
        nearBodyId: nearBody?.playerId ?? null,
        killCooldownSec: Math.ceil(me.killCooldownMs / 1000),
        sabotageCooldownSec: Math.ceil(me.sabotageCooldownMs / 1000),
        taskProgress: this.taskProgress,
        taskGoal: this.taskGoal,
        bannerText: this.bannerText,
        candidates: this.actors.map((a) => ({
          playerId: a.playerId,
          name: a.name,
          colorHex: a.colorHex,
          alive: a.alive,
        })),
        myVoted: me.votedFor !== null,
      },
    };
  }
}

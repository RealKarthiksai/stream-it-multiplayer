import type { ControllerHudPayload, PartyActionKind, PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  BlitzColorId,
  BlitzMiniKind,
  BlitzSnapshotState,
  GameId,
  GameSnapshot,
  ProjectilePublicState,
  RoomPhase,
} from '../../shared/types/index.js';
import type { PlayerRegistry } from '../players/PlayerRegistry.js';
import type { GameSimulation, SimulationStepResult } from './types.js';

const TOTAL_ROUNDS = 8;
const MINI_ROTATION: BlitzMiniKind[] = [
  'quick-draw',
  'mash-race',
  'bomb-defuse',
  'red-light',
  'color-trap',
];
const BLITZ_COLORS: BlitzColorId[] = ['RED', 'GOLD', 'TEAL', 'VIOLET'];

interface BlitzPlayerState {
  playerId: string;
  name: string;
  colorHex: string;
  isBot: boolean;
  score: number;
  roundProgress: number;
  statusText: string;
  eliminated: boolean;
  finishedRank: number | null;
  holding: boolean;
  botReactMs: number;
  botTickMs: number;
}

export class BlitzSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private tickCount = 0;
  private round = 1;
  private miniKind: BlitzMiniKind = 'quick-draw';
  private phase: 'intro' | 'active' | 'reveal' = 'intro';
  private phaseTimerMs = 1800;
  private elapsedActiveMs = 0;

  // Mini-game specific state
  private quickDrawGoDelayMs = 2000;
  private quickDrawGo = false;
  private finishersCount = 0;

  private redLightState: 'green' | 'warning' | 'red' = 'green';
  private redLightSwitchMs = 1600;

  private bombDecoderId: string | null = null;
  private bombDecoderName: string | null = null;
  private bombTargetColor: BlitzColorId = 'GOLD';

  private colorTrapWord: BlitzColorId = 'RED';
  private colorTrapInk: BlitzColorId = 'GOLD';
  private colorTrapAskInk = true;

  private winnerId: string | null = null;
  private winnerName: string | null = null;
  private players: BlitzPlayerState[] = [];

  constructor(registry: PlayerRegistry, gameId: GameId = 'hyper-blitz') {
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
    this.round = 1;
    this.players = this.registry.listActivePlayers().map((p) => ({
      playerId: p.id,
      name: p.name,
      colorHex: p.colorHex,
      isBot: Boolean(p.isBot),
      score: 0,
      roundProgress: 0,
      statusText: 'READY',
      eliminated: false,
      finishedRank: null,
      holding: false,
      botReactMs: 220 + Math.random() * 280,
      botTickMs: 120,
    }));
    this.setupRound(1);
  }

  private setupRound(roundNum: number): void {
    this.round = roundNum;
    this.miniKind = MINI_ROTATION[(roundNum - 1) % MINI_ROTATION.length]!;
    this.phase = 'intro';
    this.phaseTimerMs = 1600;
    this.elapsedActiveMs = 0;
    this.finishersCount = 0;

    this.quickDrawGo = false;
    this.quickDrawGoDelayMs = 1200 + Math.random() * 1800;

    this.redLightState = 'green';
    this.redLightSwitchMs = 1400;

    this.bombTargetColor = BLITZ_COLORS[Math.floor(Math.random() * BLITZ_COLORS.length)]!;
    const humans = this.players.filter((p) => !p.isBot);
    const pool = humans.length > 0 ? humans : this.players;
    const decoder = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)]! : null;
    this.bombDecoderId = decoder?.playerId ?? null;
    this.bombDecoderName = decoder?.name ?? null;

    const wIdx = Math.floor(Math.random() * BLITZ_COLORS.length);
    const iIdx = (wIdx + 1 + Math.floor(Math.random() * (BLITZ_COLORS.length - 1))) % BLITZ_COLORS.length;
    this.colorTrapWord = BLITZ_COLORS[wIdx]!;
    this.colorTrapInk = BLITZ_COLORS[iIdx]!;
    this.colorTrapAskInk = Math.random() < 0.6;

    for (const p of this.players) {
      p.roundProgress = 0;
      p.eliminated = false;
      p.finishedRank = null;
      p.holding = false;
      p.statusText = 'GET READY';
      p.botReactMs = 240 + Math.random() * 340;
      p.botTickMs = 110 + Math.random() * 70;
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

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    if (action === 'fire' || action === 'attack') {
      return this.handlePartyAction(playerId, { kind: 'blitz_tap', seq });
    }
    return false;
  }

  handlePartyAction(
    playerId: string,
    payload: { kind: PartyActionKind; value?: string; seq: number }
  ): boolean {
    const p = this.players.find((item) => item.playerId === playerId);
    if (!p) return false;
    const reg = this.registry.getInternalById(playerId);
    if (reg) {
      if (!reg.connected) return false;
      if (payload.seq <= reg.lastActionSeq) return false;
      reg.lastActionSeq = payload.seq;
    }

    if (this.phase !== 'active' || p.eliminated) return false;

    if (this.miniKind === 'quick-draw' && payload.kind === 'blitz_tap') {
      if (p.finishedRank !== null) return false;
      if (!this.quickDrawGo) {
        p.eliminated = true;
        p.score = Math.max(0, p.score - 40);
        p.statusText = 'FALSE START!';
        return true;
      }
      this.finishersCount += 1;
      p.finishedRank = this.finishersCount;
      const pts = Math.max(80, 300 - (this.finishersCount - 1) * 55);
      p.score += pts;
      p.roundProgress = 100;
      p.statusText = `#${this.finishersCount} (+${pts})`;
      this.syncScore(p);
      return true;
    }

    if (this.miniKind === 'mash-race' && payload.kind === 'blitz_tap') {
      if (p.roundProgress >= 100) return false;
      p.roundProgress = Math.min(100, p.roundProgress + 7);
      p.statusText = `${Math.round(p.roundProgress)}%`;
      if (p.roundProgress >= 100 && p.finishedRank === null) {
        this.finishersCount += 1;
        p.finishedRank = this.finishersCount;
        const pts = Math.max(100, 260 - (this.finishersCount - 1) * 45);
        p.score += pts;
        p.statusText = `CRACKED #${this.finishersCount} (+${pts})`;
        this.syncScore(p);
      }
      return true;
    }

    if (this.miniKind === 'red-light') {
      if (payload.kind === 'blitz_hold_start') {
        p.holding = true;
        return true;
      }
      if (payload.kind === 'blitz_hold_end') {
        p.holding = false;
        return true;
      }
    }

    if (this.miniKind === 'bomb-defuse' && payload.kind === 'blitz_choice') {
      if (p.finishedRank !== null) return false;
      if (payload.value === this.bombTargetColor) {
        this.finishersCount += 1;
        p.finishedRank = this.finishersCount;
        const pts = Math.max(120, 260 - (this.finishersCount - 1) * 35);
        p.score += pts;
        p.roundProgress = 100;
        p.statusText = `DEFUSED! (+${pts})`;
      } else {
        p.eliminated = true;
        p.score = Math.max(0, p.score - 50);
        p.statusText = 'WRONG WIRE! BOOM!';
      }
      this.syncScore(p);
      return true;
    }

    if (this.miniKind === 'color-trap' && payload.kind === 'blitz_choice') {
      if (p.finishedRank !== null) return false;
      const expected = this.colorTrapAskInk ? this.colorTrapInk : this.colorTrapWord;
      if (payload.value === expected) {
        this.finishersCount += 1;
        p.finishedRank = this.finishersCount;
        const pts = Math.max(100, 250 - (this.finishersCount - 1) * 40);
        p.score += pts;
        p.roundProgress = 100;
        p.statusText = `#${this.finishersCount} (+${pts})`;
      } else {
        p.eliminated = true;
        p.score = Math.max(0, p.score - 30);
        p.statusText = 'TRAPPED!';
      }
      this.syncScore(p);
      return true;
    }

    return false;
  }

  private syncScore(p: BlitzPlayerState): void {
    const reg = this.registry.getInternalById(p.playerId);
    if (reg) reg.score = p.score;
  }

  private getPromptText(): { main: string; sub: string } {
    switch (this.miniKind) {
      case 'quick-draw':
        return {
          main: this.quickDrawGo ? 'DRAW!! TAP NOW!' : 'HIGH NOON STANDOFF — WAIT...',
          sub: 'Do NOT tap before DRAW flashes!',
        };
      case 'mash-race':
        return {
          main: 'VAULT SMASH — MASH YOUR BUTTON!',
          sub: 'First to 100% cracks the vault!',
        };
      case 'bomb-defuse':
        return {
          main: 'CUT THE SAFE WIRE!',
          sub: this.bombDecoderName
            ? `${this.bombDecoderName}'s phone holds the SECRET WIRE COLOR — SHOUT IT!`
            : `CUT ${this.bombTargetColor}!`,
        };
      case 'red-light':
        return {
          main:
            this.redLightState === 'green'
              ? 'GREEN LIGHT — HOLD RUN!'
              : this.redLightState === 'warning'
                ? 'SNIPER LOCKING — LET GO!!'
                : 'RED LIGHT — FREEZE!!',
          sub: 'Hold to sprint, release before RED!',
        };
      case 'color-trap':
        return {
          main: this.colorTrapAskInk ? 'TAP THE INK COLOR!' : 'TAP THE WRITTEN WORD!',
          sub: 'Ignore the brain trap and tap fast!',
        };
    }
  }

  private stepBot(p: BlitzPlayerState, dtMs: number): void {
    if (!p.isBot || this.phase !== 'active' || p.eliminated || p.finishedRank !== null) return;
    p.botTickMs -= dtMs;
    if (p.botTickMs > 0) return;

    if (this.miniKind === 'quick-draw') {
      if (this.quickDrawGo) {
        p.botReactMs -= dtMs;
        if (p.botReactMs <= 0) {
          this.handlePartyAction(p.playerId, { kind: 'blitz_tap', seq: this.tickCount });
        }
      }
      return;
    }

    if (this.miniKind === 'mash-race') {
      p.botTickMs = 125 + Math.random() * 80;
      this.handlePartyAction(p.playerId, { kind: 'blitz_tap', seq: this.tickCount });
      return;
    }

    if (this.miniKind === 'red-light') {
      p.botTickMs = 140;
      if (this.redLightState === 'green' && !p.holding) {
        p.holding = true;
      } else if (this.redLightState !== 'green' && p.holding) {
        p.holding = false;
      }
      return;
    }

    if (this.miniKind === 'bomb-defuse' || this.miniKind === 'color-trap') {
      p.botReactMs -= dtMs;
      if (p.botReactMs <= 0) {
        p.botTickMs = 9999;
        const target =
          this.miniKind === 'bomb-defuse'
            ? this.bombTargetColor
            : this.colorTrapAskInk
              ? this.colorTrapInk
              : this.colorTrapWord;
        const pick =
          Math.random() < 0.78
            ? target
            : BLITZ_COLORS[Math.floor(Math.random() * BLITZ_COLORS.length)]!;
        this.handlePartyAction(p.playerId, {
          kind: 'blitz_choice',
          value: pick,
          seq: this.tickCount,
        });
      }
    }
  }

  step(phase: RoomPhase, dtSeconds: number): SimulationStepResult {
    this.tickCount += 1;
    if (phase !== 'playing') return { matchEnded: false, combatChanged: false };

    const dt = Math.min(0.1, dtSeconds);
    const dtMs = dt * 1000;
    this.phaseTimerMs -= dtMs;

    if (this.phase === 'intro') {
      if (this.phaseTimerMs <= 0) {
        this.phase = 'active';
        this.phaseTimerMs = 6800;
        for (const p of this.players) {
          p.statusText = this.miniKind === 'quick-draw' ? 'HOLD...' : 'GO!';
        }
      }
      return { matchEnded: false, combatChanged: false };
    }

    if (this.phase === 'active') {
      this.elapsedActiveMs += dtMs;

      if (this.miniKind === 'quick-draw' && !this.quickDrawGo) {
        if (this.elapsedActiveMs >= this.quickDrawGoDelayMs) {
          this.quickDrawGo = true;
        }
      }

      if (this.miniKind === 'red-light') {
        this.redLightSwitchMs -= dtMs;
        if (this.redLightSwitchMs <= 0) {
          if (this.redLightState === 'green') {
            this.redLightState = 'warning';
            this.redLightSwitchMs = 680;
          } else if (this.redLightState === 'warning') {
            this.redLightState = 'red';
            this.redLightSwitchMs = 1150;
          } else {
            this.redLightState = 'green';
            this.redLightSwitchMs = 1400;
          }
        }
      }

      for (const p of this.players) {
        this.stepBot(p, dtMs);
        if (this.miniKind === 'red-light' && !p.eliminated && p.finishedRank === null) {
          if (p.holding) {
            if (this.redLightState === 'red') {
              p.eliminated = true;
              p.holding = false;
              p.roundProgress = Math.max(0, p.roundProgress - 35);
              p.statusText = 'SNIPED!';
            } else {
              p.roundProgress = Math.min(100, p.roundProgress + dt * 36);
              p.statusText = `${Math.round(p.roundProgress)}%`;
              if (p.roundProgress >= 100) {
                this.finishersCount += 1;
                p.finishedRank = this.finishersCount;
                const pts = Math.max(100, 260 - (this.finishersCount - 1) * 40);
                p.score += pts;
                p.statusText = `SAFE #${this.finishersCount} (+${pts})`;
                this.syncScore(p);
              }
            }
          }
        }
      }

      const everyoneDone =
        this.players.length > 0 &&
        this.players.every((p) => p.eliminated || p.finishedRank !== null);
      if (this.phaseTimerMs <= 0 || everyoneDone) {
        // Award partial progress points for Mash / Red Light
        if (this.miniKind === 'mash-race' || this.miniKind === 'red-light') {
          for (const p of this.players) {
            if (p.finishedRank === null && !p.eliminated && p.roundProgress > 0) {
              const bonus = Math.round(p.roundProgress * 0.8);
              p.score += bonus;
              p.statusText = `+${bonus} PTS`;
              this.syncScore(p);
            }
          }
        }
        this.phase = 'reveal';
        this.phaseTimerMs = 2200;
      }
      return { matchEnded: false, combatChanged: false };
    }

    // Reveal phase
    if (this.phaseTimerMs <= 0) {
      if (this.round >= TOTAL_ROUNDS) {
        const sorted = [...this.players].sort((a, b) => b.score - a.score);
        this.winnerId = sorted[0]?.playerId ?? null;
        this.winnerName = sorted[0]?.name ?? null;
        return { matchEnded: true, combatChanged: true };
      }
      this.setupRound(this.round + 1);
    }

    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const prompt = this.getPromptText();
    const state: BlitzSnapshotState = {
      round: this.round,
      totalRounds: TOTAL_ROUNDS,
      miniKind: this.miniKind,
      phase: this.phase,
      timeLeftSec: Math.max(0, Math.ceil(this.phaseTimerMs / 1000)),
      promptBanner: prompt.main,
      subBanner: prompt.sub,
      quickDrawGo: this.quickDrawGo,
      redLightState: this.redLightState,
      bombDecoderId: this.bombDecoderId,
      bombDecoderName: this.bombDecoderName,
      bombTargetColor: this.phase === 'reveal' ? this.bombTargetColor : null,
      colorTrapWord: this.colorTrapWord,
      colorTrapInk: this.colorTrapInk,
      colorTrapAskInk: this.colorTrapAskInk,
      standings: [...this.players]
        .sort((a, b) => b.score - a.score)
        .map((p) => ({
          playerId: p.playerId,
          name: p.name,
          colorHex: p.colorHex,
          score: p.score,
          roundProgress: Math.round(p.roundProgress),
          statusText: p.statusText,
          eliminated: p.eliminated,
        })),
    };
    snapshot.blitz = state;
  }

  getPrivateControllerHud(
    _roomCode: string,
    playerId: string
  ): Partial<ControllerHudPayload> | null {
    const me = this.players.find((p) => p.playerId === playerId);
    if (!me) return null;
    const prompt = this.getPromptText();
    const isDecoder = this.miniKind === 'bomb-defuse' && this.bombDecoderId === playerId;
    return {
      blitz: {
        round: this.round,
        totalRounds: TOTAL_ROUNDS,
        miniKind: this.miniKind,
        phase: this.phase,
        timeLeftSec: Math.max(0, Math.ceil(this.phaseTimerMs / 1000)),
        promptBanner: prompt.main,
        quickDrawGo: this.quickDrawGo,
        redLightState: this.redLightState,
        colorTrapAskInk: this.colorTrapAskInk,
        myScore: me.score,
        myStatus: me.statusText,
        myEliminated: me.eliminated,
        secretBombColor: isDecoder ? this.bombTargetColor : null,
      },
    };
  }
}

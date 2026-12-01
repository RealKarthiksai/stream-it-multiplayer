import type { PlayerActionKind } from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  GameId,
  GamepadBridgeSnapshotState,
  GameSnapshot,
  ProjectilePublicState,
  RoomPhase,
} from '../../shared/types/index.js';
import { WindowsGamepadBridge } from '../bridge/WindowsGamepadBridge.js';
import type { PlayerRegistry } from '../players/PlayerRegistry.js';
import type { GameSimulation, SimulationStepResult } from './types.js';

export class GamepadBridgeSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private readonly bridge: WindowsGamepadBridge;
  private gameId: GameId;
  private tickCount = 0;

  constructor(registry: PlayerRegistry, gameId: GameId = 'pc-gamepad') {
    this.registry = registry;
    this.gameId = gameId;
    this.bridge = new WindowsGamepadBridge();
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
    return { winnerId: null, winnerName: null };
  }

  resetTick(): void {
    this.tickCount = 0;
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.bridge.start();
  }

  applyInput(
    playerId: string,
    dx: number,
    dy: number,
    seq: number,
    sentAt?: number,
    receivedAt?: number
  ): boolean {
    const ok = this.registry.updateInput(playerId, dx, dy, seq, sentAt, receivedAt);
    if (ok) {
      const p = this.registry.getInternalById(playerId);
      if (p) {
        this.bridge.sendSlotState({
          slot: p.slotIndex,
          lx: p.inputDx,
          ly: p.inputDy,
          rx: p.rx,
          ry: p.ry,
          buttons: p.padButtons,
        });
      }
    }
    return ok;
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
    if (ok) {
      const p = this.registry.getInternalById(playerId);
      if (p) {
        this.bridge.sendSlotState({
          slot: p.slotIndex,
          lx: p.inputDx,
          ly: p.inputDy,
          rx: p.rx,
          ry: p.ry,
          buttons: p.padButtons,
        });
      }
    }
    return ok;
  }

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const p = this.registry.getInternalById(playerId);
    if (!p || !p.connected || seq <= p.lastActionSeq) return false;
    p.lastActionSeq = seq;
    const keyMap: Partial<Record<PlayerActionKind, string>> = {
      fire: 'A',
      attack: 'X',
      heavy: 'Y',
      dash: 'B',
      jump: 'A',
      special: 'B',
      block: 'LB',
      super: 'RB',
    };
    const btn = keyMap[action];
    if (btn) {
      p.padButtons = { ...p.padButtons, [btn]: true };
      this.bridge.sendSlotState({
        slot: p.slotIndex,
        lx: p.inputDx,
        ly: p.inputDy,
        rx: p.rx,
        ry: p.ry,
        buttons: p.padButtons,
      });
    }
    return true;
  }

  step(phase: RoomPhase): SimulationStepResult {
    this.tickCount += 1;
    if (phase !== 'playing') {
      return { matchEnded: false, combatChanged: false };
    }
    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const status = this.bridge.getStatus();
    const state: GamepadBridgeSnapshotState = {
      driverStatus: status.driverStatus,
      driverMessage: status.driverMessage,
      slots: Array.from(this.registry.getAllInternal())
        .sort((a, b) => a.slotIndex - b.slotIndex)
        .map((p) => ({
          slotIndex: p.slotIndex,
          playerId: p.id,
          name: p.name,
          colorHex: p.colorHex,
          connected: p.connected,
          lx: Number(p.inputDx.toFixed(2)),
          ly: Number(p.inputDy.toFixed(2)),
          rx: Number(p.rx.toFixed(2)),
          ry: Number(p.ry.toFixed(2)),
          buttons: { ...p.padButtons },
          lastInputAt: p.lastInputReceivedAt,
        })),
    };
    snapshot.gamepad = state;
  }

  close(): void {
    this.bridge.close();
  }
}

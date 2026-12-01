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

const TAP_RELEASE_MS = 90;

const ACTION_BUTTONS: Partial<Record<PlayerActionKind, string>> = {
  fire: 'A',
  attack: 'X',
  heavy: 'Y',
  dash: 'B',
  jump: 'A',
  special: 'B',
  block: 'LB',
  block_release: 'LB',
  super: 'RB',
};

export type GamepadSink = Pick<
  WindowsGamepadBridge,
  'start' | 'sendSlotState' | 'getStatus' | 'close'
>;

export class GamepadBridgeSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private readonly bridge: GamepadSink;
  /** Virtual pads that may hold input, by player. */
  private readonly usedSlots = new Map<string, number>();
  private readonly tapTimers = new Map<string, Map<string, NodeJS.Timeout>>();
  private gameId: GameId;
  private tickCount = 0;

  constructor(
    registry: PlayerRegistry,
    gameId: GameId = 'pc-gamepad',
    bridge: GamepadSink = new WindowsGamepadBridge()
  ) {
    this.registry = registry;
    this.gameId = gameId;
    this.bridge = bridge;
  }

  private sendPlayer(playerId: string): void {
    const p = this.registry.getInternalById(playerId);
    if (!p || !p.seated) return;
    const activeSlot = p.activeSlotIndex ?? p.slotIndex;
    this.usedSlots.set(playerId, activeSlot);
    this.bridge.sendSlotState({
      slot: activeSlot,
      lx: p.inputDx,
      ly: p.inputDy,
      rx: p.rx,
      ry: p.ry,
      buttons: p.padButtons,
    });
  }

  private setButton(playerId: string, button: string, down: boolean): void {
    const p = this.registry.getInternalById(playerId);
    if (!p) return;
    p.padButtons = { ...p.padButtons, [button]: down };
    this.sendPlayer(playerId);
  }

  private clearTapTimers(playerId: string): void {
    for (const timer of this.tapTimers.get(playerId)?.values() ?? []) clearTimeout(timer);
    this.tapTimers.delete(playerId);
  }

  onPlayerGone(playerId: string): void {
    this.clearTapTimers(playerId);
    const p = this.registry.getInternalById(playerId);
    if (p) {
      p.inputDx = 0;
      p.inputDy = 0;
      p.rx = 0;
      p.ry = 0;
      p.padButtons = {};
    }
    const slot = this.usedSlots.get(playerId);
    if (slot === undefined) return;
    this.usedSlots.delete(playerId);
    this.bridge.sendSlotState({ slot, lx: 0, ly: 0, rx: 0, ry: 0, buttons: {} });
  }

  onMatchEnd(): void {
    for (const playerId of [...this.usedSlots.keys()]) this.onPlayerGone(playerId);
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
    this.onMatchEnd();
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
    if (ok) this.sendPlayer(playerId);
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
      // A full pad state is authoritative, so a pending tap release must not override it.
      this.clearTapTimers(playerId);
      this.sendPlayer(playerId);
    }
    return ok;
  }

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const p = this.registry.getInternalById(playerId);
    if (!p || !p.connected || seq <= p.lastActionSeq) return false;
    p.lastActionSeq = seq;
    const button = ACTION_BUTTONS[action];
    if (!button) return true;
    this.setButton(playerId, button, action !== 'block_release');
    // Block is held until block_release; everything else is a tap.
    if (action !== 'block' && action !== 'block_release') {
      const timers = this.tapTimers.get(playerId) ?? new Map<string, NodeJS.Timeout>();
      this.tapTimers.set(playerId, timers);
      clearTimeout(timers.get(button));
      const timer = setTimeout(() => {
        timers.delete(button);
        this.setButton(playerId, button, false);
      }, TAP_RELEASE_MS);
      timer.unref();
      timers.set(button, timer);
    }
    return true;
  }

  step(_phase: RoomPhase): SimulationStepResult {
    this.tickCount += 1;
    return { matchEnded: false, combatChanged: false };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    const status = this.bridge.getStatus();
    const state: GamepadBridgeSnapshotState = {
      driverStatus: status.driverStatus,
      driverMessage: status.driverMessage,
      platform: status.platform,
      backend: status.backend,
      slots: this.registry
        .getActiveInternal()
        .map((p) => ({
          slotIndex: p.activeSlotIndex ?? p.slotIndex,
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
    this.onMatchEnd();
    this.bridge.close();
  }
}

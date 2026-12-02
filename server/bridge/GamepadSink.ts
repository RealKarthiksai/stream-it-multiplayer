import type { GamepadBridgeBackend, GamepadBridgePlatform } from '../../shared/types/index.js';

export interface GamepadSink {
  start(): void;
  sendSlotState(payload: {
    slot: number;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
    buttons: Record<string, boolean>;
  }): void;
  close(): void;
  getStatus(): {
    driverStatus: 'ready' | 'monitor-only' | 'error';
    driverMessage: string;
    platform: GamepadBridgePlatform;
    backend: GamepadBridgeBackend;
  };
}

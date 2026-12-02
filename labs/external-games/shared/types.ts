export type GamepadBridgePlatform = 'win32' | 'linux' | 'darwin' | 'other';
export type GamepadBridgeBackend = 'vigembus' | 'uinput' | 'monitor-only';

export interface GamepadBridgeSnapshotState {
  driverStatus: 'ready' | 'monitor-only' | 'error';
  driverMessage: string;
  platform: GamepadBridgePlatform;
  slots: Array<{
    playerId: string;
    slotIndex: number;
    colorHex: string;
    name: string;
    connected: boolean;
    lx: number;
    ly: number;
    buttons: Record<string, boolean>;
  }>;
}

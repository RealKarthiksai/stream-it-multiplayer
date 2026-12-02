import type { HapticEventId } from '../../../../shared/haptics.js';
import type { InputFrame } from '../../../../shared/library/inputFrame.js';

export interface AdapterCapabilities {
  /** Hard cap for this adapter (native games: 4, XInput limit). */
  maxPlayers: number;
  gamepad: boolean;
  keyboard: boolean;
  /** Whether the game can report rumble back to the host. */
  rumble: boolean;
  camera: boolean;
}

export interface LaunchPlayer {
  playerId: string;
  slot: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

/**
 * One adapter per running library game. Launch parameters (paths, args) come from the host's local
 * config only, never from a client message.
 */
export interface GameAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  launch(players: readonly LaunchPlayer[]): Promise<void>;
  /** `playerId` is the socket's player; the frame's slot byte is informational only. */
  onInput(playerId: string, frame: InputFrame): void;
  onHaptic(playerId: string, eventId: HapticEventId, intensity?: number): void;
  setCamera?(state: CameraState): void;
  teardown(): Promise<void>;
}

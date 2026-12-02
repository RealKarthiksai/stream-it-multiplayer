import type { GamepadBridgeBackend, GamepadBridgePlatform } from '../types/index.js';

// What the host sees of the running library game (server -> host `library:state`).

export type KeyboardStatus = 'off' | 'starting' | 'ready' | 'unsupported' | 'error';
export type FocusStatus = 'pending' | 'focused' | 'click-the-game';
export type LibraryPhase = 'idle' | 'launching' | 'running' | 'restarting' | 'stopping';
export type LibraryExitReason = 'quit' | 'crashed' | 'stopped' | 'launch-failed';

export interface LibraryPadStatus {
  driverStatus: 'ready' | 'monitor-only' | 'error';
  driverMessage: string;
  platform: GamepadBridgePlatform;
  backend: GamepadBridgeBackend;
}

export interface LibraryState {
  phase: LibraryPhase;
  libraryId: string | null;
  roomCode: string | null;
  restarts: number;
  /** Null while idle and for keyboard-only games; `monitor-only` means no pad reaches the game. */
  pads: LibraryPadStatus | null;
  keyboard: { status: KeyboardStatus; error: string | null };
  /** `click-the-game`: Windows kept another window in front; the host asks the player to click the game. */
  focus: FocusStatus | null;
  /** Idle with `lastExit` set means the game is gone and the shell should come back. */
  lastExit: { libraryId: string; reason: LibraryExitReason } | null;
}

import { setTimeout as delay } from 'node:timers/promises';
import type { HapticEventId } from '../../../../shared/haptics.js';
import type { AdapterCapabilities, GameAdapter, LaunchPlayer } from '../../shared/library/adapter.js';
import { BUTTON_NAMES, isPressed, type InputFrame } from '../../../../shared/library/inputFrame.js';
import { AXIS_NAMES, applyMapping, parseMapping, type Mapping } from '../../shared/library/mapping.js';
import type { GamepadSink } from '../bridge/GamepadSink.js';
import type { KeyboardBridge } from './KeyboardBridge.js';
import { LibraryError } from './LibraryError.js';

/** XInput exposes four controllers. */
export const MAX_NATIVE_PLAYERS = 4;

const DRIVER_WAIT_MS = 3000;
const DRIVER_POLL_MS = 50;

const NEUTRAL: Pick<InputFrame, 'lx' | 'ly' | 'rx' | 'ry' | 'buttons'> = { lx: 0, ly: 0, rx: 0, ry: 0, buttons: 0 };

/** Used when games/<id> has no mapping file: every control goes to the same control of the pad. */
export const IDENTITY_MAPPING: Mapping = parseMapping({
  version: 1,
  buttons: BUTTON_NAMES.map((name) => ({ from: name, to: { button: name } })),
  axes: AXIS_NAMES.map((name) => ({ from: name, to: { axis: name } })),
});

export function mappingKeys(mapping: Mapping): string[] {
  const keys: string[] = [];
  for (const { to } of mapping.buttons) if ('key' in to) keys.push(to.key);
  for (const { to } of mapping.axes) if ('keys' in to) keys.push(to.keys.negative, to.keys.positive);
  return keys;
}

function usesPad(mapping: Mapping): boolean {
  return mapping.buttons.some(({ to }) => 'button' in to) || mapping.axes.some(({ to }) => 'axis' in to);
}

export interface VirtualPadOptions {
  id: string;
  maxPlayers: number;
  /** Mapping of the player at each pad index (0-3). */
  mappings: readonly Mapping[];
  createPads: () => GamepadSink;
  keyboard: KeyboardBridge;
  onHaptic?: (playerId: string, eventId: HapticEventId, intensity?: number) => void;
}

/** Turns frames into virtual pad state and keys. Input flows only while a target process is set. */
export class VirtualPadAdapter implements GameAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  private readonly padIndex = new Map<string, number>();
  private pads: GamepadSink | null = null;
  private accepting = false;

  constructor(private readonly options: VirtualPadOptions) {
    this.id = options.id;
    this.capabilities = {
      maxPlayers: Math.min(options.maxPlayers, MAX_NATIVE_PLAYERS, options.mappings.length),
      gamepad: options.mappings.some(usesPad),
      keyboard: options.mappings.some((mapping) => mappingKeys(mapping).length > 0),
      rumble: false,
      camera: false,
    };
  }

  /** Null when this game is keyboard-only. `monitor-only` means no pad reaches the game. */
  get padStatus(): ReturnType<GamepadSink['getStatus']> | null {
    return this.pads?.getStatus() ?? null;
  }

  async launch(players: readonly LaunchPlayer[]): Promise<void> {
    if (players.length === 0 || players.length > this.capabilities.maxPlayers) {
      throw new LibraryError(`This game takes 1 to ${this.capabilities.maxPlayers} players.`);
    }
    // Pads are numbered by seat order: room slots go past the four pads XInput has.
    [...players]
      .sort((a, b) => a.slot - b.slot)
      .forEach((player, index) => this.padIndex.set(player.playerId, index));

    this.options.keyboard.start();
    if (!this.capabilities.gamepad) return;
    const pads = this.options.createPads();
    this.pads = pads;
    const initialMessage = pads.getStatus().driverMessage;
    pads.start();
    await this.driverSettled(pads, initialMessage);
    // Games often enumerate pads only at startup, so create every player's pad first.
    for (const playerId of this.padIndex.keys()) this.send(playerId, NEUTRAL);
  }

  /** Process that receives input; null releases every control and drops input. */
  setTarget(pid: number | null): void {
    if (pid === null) this.releaseAll();
    this.accepting = pid !== null;
    this.options.keyboard.setTarget(pid);
  }

  onInput(playerId: string, frame: InputFrame): void {
    if (this.accepting) this.send(playerId, frame);
  }

  release(playerId: string): void {
    this.send(playerId, NEUTRAL);
  }

  onHaptic(playerId: string, eventId: HapticEventId, intensity?: number): void {
    this.options.onHaptic?.(playerId, eventId, intensity);
  }

  async teardown(): Promise<void> {
    this.setTarget(null);
    this.padIndex.clear();
    const pads = this.pads;
    this.pads = null;
    pads?.close();
    await this.options.keyboard.close();
  }

  private releaseAll(): void {
    for (const playerId of this.padIndex.keys()) this.send(playerId, NEUTRAL);
  }

  private send(playerId: string, frame: typeof NEUTRAL): void {
    const slot = this.padIndex.get(playerId);
    const mapping = slot === undefined ? undefined : this.options.mappings[slot];
    if (slot === undefined || !mapping) return;
    const { axes, buttons, keys } = applyMapping(mapping, frame);
    this.options.keyboard.setKeys(slot, keys);
    this.pads?.sendSlotState({
      slot,
      ...axes,
      buttons: Object.fromEntries(BUTTON_NAMES.map((name) => [name, isPressed(buttons, name)])),
    });
  }

  /** The bridge has no ready event: it becomes ready, or changes its message when it cannot. */
  private async driverSettled(pads: GamepadSink, initialMessage: string): Promise<void> {
    const { platform } = pads.getStatus();
    if (platform !== 'win32' && platform !== 'linux') return;
    const deadline = performance.now() + DRIVER_WAIT_MS;
    while (this.pads === pads && performance.now() < deadline) {
      const { driverStatus, driverMessage } = pads.getStatus();
      if (driverStatus === 'ready' || driverMessage !== initialMessage) return;
      await delay(DRIVER_POLL_MS);
    }
  }
}

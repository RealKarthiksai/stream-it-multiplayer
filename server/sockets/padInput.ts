import type { PlayerActionKind } from '../../shared/events/index.js';
import type { GameId } from '../../shared/types/index.js';
import type { GameSimulation } from '../game/types.js';
import type { InternalPlayer } from '../players/PlayerRegistry.js';

export interface PadStateInput {
  lx: number;
  ly: number;
  rx?: number;
  ry?: number;
  buttons: Record<string, boolean>;
  seq: number;
  sentAt?: number;
}

const AIM_MIN_MAGNITUDE = 0.25;

/** Fire repeats while the trigger or A is held; the simulation's cooldown paces it. */
function heldActions(buttons: Record<string, boolean>): PlayerActionKind[] {
  return buttons.RT === true || buttons.A === true ? ['fire'] : [];
}

function pressedActions(
  gameId: GameId,
  buttons: Record<string, boolean>,
  previous: Record<string, boolean>
): PlayerActionKind[] {
  const pressed = (...names: string[]) =>
    names.some((name) => buttons[name] === true && previous[name] !== true);
  if (gameId === 'jetpack-rumble') {
    const actions: PlayerActionKind[] = [];
    if (pressed('B', 'LB')) actions.push('melee');
    if (pressed('X', 'RB')) actions.push('grenade');
    return actions;
  }
  // Arena shooters and Pulse Sumo: secondary slot is dash (Sumo's slam).
  return pressed('B', 'LB') ? ['dash'] : [];
}

/**
 * Drives a built-in game from a physical pad: left stick moves, right stick aims
 * (Jetpack), RT/A fires while held, B/LB dashes, and Jetpack maps X/RB to a grenade.
 * Used when a simulation has no `applyPadState` of its own.
 */
export function applyPadToSimulation(
  simulation: GameSimulation,
  player: InternalPlayer,
  gameId: GameId,
  pad: PadStateInput,
  allowActions: boolean
): void {
  let aim: { x: number; y: number } | undefined;
  if (gameId === 'jetpack-rumble' && pad.rx !== undefined && pad.ry !== undefined) {
    const magnitude = Math.hypot(pad.rx, pad.ry);
    if (magnitude >= AIM_MIN_MAGNITUDE) {
      aim = { x: pad.rx / magnitude, y: pad.ry / magnitude };
    }
  }

  simulation.applyInput(player.id, pad.lx, pad.ly, pad.seq, pad.sentAt, undefined, aim);

  if (allowActions) {
    const actions = [
      ...heldActions(pad.buttons),
      ...pressedActions(gameId, pad.buttons, player.padButtons),
    ];
    for (const action of actions) {
      // One shared seq per player: bump it so two actions in one frame both land.
      const seq = player.lastActionSeq + 1;
      if (simulation.triggerAction(player.id, action, seq)) {
        player.lastActionSeq = seq;
      }
    }
  }

  player.padButtons = { ...pad.buttons };
}

import { useCallback, useEffect, useRef } from 'react';
import { BUTTON_NAMES } from '../../../../shared/library/inputFrame.js';
import type { ControllerProfileData } from '../controls/profileLoader.js';

type EmitPadState = (lx: number, ly: number, buttons: Record<string, boolean>) => void;

/**
 * While the host runs an external library game, the phone is its gamepad: the stick and every
 * held button go out together as one pad state, resent on each change.
 */
export function useLibraryPad(active: boolean, profile: ControllerProfileData, emitPadState: EmitPadState) {
  const padRef = useRef<{ lx: number; ly: number; buttons: Record<string, boolean> }>({
    lx: 0,
    ly: 0,
    buttons: {},
  });

  useEffect(() => {
    if (!active) padRef.current = { lx: 0, ly: 0, buttons: {} };
  }, [active]);

  const send = useCallback(() => {
    const { lx, ly, buttons } = padRef.current;
    emitPadState(lx, ly, { ...buttons });
  }, [emitPadState]);

  const onStick = useCallback(
    (dx: number, dy: number) => {
      padRef.current.lx = dx;
      padRef.current.ly = dy;
      send();
    },
    [send]
  );

  const onBit = useCallback(
    (bit: number, down: boolean) => {
      const name = BUTTON_NAMES[bit];
      if (!name) return;
      padRef.current.buttons[name] = down;
      send();
    },
    [send]
  );

  const onButton = useCallback(
    (slot: string, down: boolean) => {
      const bit = profile.slots.find((entry) => entry.slot === slot)?.bit;
      if (bit !== undefined) onBit(bit, down);
    },
    [onBit, profile]
  );

  return { onStick, onButton, onBit };
}

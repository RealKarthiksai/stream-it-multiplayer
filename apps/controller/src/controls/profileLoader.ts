import type { ControllerProfile } from '../../../../shared/types/index.js';
import arenaShooter from './profiles/arena-shooter.json';
import proGamepad from './profiles/pro-gamepad.json';

export interface ControllerProfileSlot {
  slot: 'main' | 's1' | 's2' | 's3' | 's4';
  role: 'primary' | 'movement' | 'defense' | 'special' | 'ultimate';
  label: string;
  glyph: 'sword' | 'fist' | 'chevrons' | 'shield' | 'spark' | 'star';
  bit: number;
}

/** A pad button outside the radial cluster; `bit` indexes BUTTON_NAMES. */
export interface ControllerProfileExtraButton {
  label: string;
  bit: number;
}

export interface ControllerProfileData {
  id: ControllerProfile;
  slots: readonly ControllerProfileSlot[];
  stick: {
    mode: 'free' | '8-way';
    deadzone: number;
    snap8: boolean;
  };
  gestures: readonly string[];
  mirror: boolean;
  sizeSetting: number;
  extraButtons?: readonly ControllerProfileExtraButton[];
}

const profiles: Record<string, ControllerProfileData> = {
  'arena-shooter': arenaShooter as ControllerProfileData,
  'pro-gamepad': proGamepad as ControllerProfileData,
};

export function loadControllerProfile(id: string): ControllerProfileData {
  const profile = profiles[id];
  if (!profile) throw new Error(`Unknown controller profile: ${id}`);
  if (!Array.isArray(profile.slots) || profile.slots.length > 5) {
    throw new Error(`Invalid controller profile slots: ${id}`);
  }
  return profile;
}

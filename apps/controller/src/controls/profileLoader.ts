import type { ControllerProfile } from '../../../../shared/types/index.js';
import arenaShooter from './profiles/arena-shooter.json';
import kombatFighter from './profiles/kombat-fighter.json';
import smashBrawler from './profiles/smash-brawler.json';
import bossRaid from './profiles/boss-raid.json';
import blitzPad from './profiles/blitz-pad.json';
import tablePad from './profiles/table-pad.json';
import molePad from './profiles/mole-pad.json';
import proGamepad from './profiles/pro-gamepad.json';

export interface ControllerProfileSlot {
  slot: 'main' | 's1' | 's2' | 's3' | 's4';
  role: 'primary' | 'movement' | 'defense' | 'special' | 'ultimate';
  label: string;
  glyph: 'sword' | 'fist' | 'chevrons' | 'shield' | 'spark' | 'star';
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
}

const profiles: Record<string, ControllerProfileData> = {
  'arena-shooter': arenaShooter as ControllerProfileData,
  'kombat-fighter': kombatFighter as ControllerProfileData,
  'smash-brawler': smashBrawler as ControllerProfileData,
  'boss-raid': bossRaid as ControllerProfileData,
  'blitz-pad': blitzPad as ControllerProfileData,
  'table-pad': tablePad as ControllerProfileData,
  'mole-pad': molePad as ControllerProfileData,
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

export function isNewControlsEnabled(
  queryValue: string | null,
  storedValue: string | null,
  environmentDefault: boolean,
): boolean {
  if (queryValue === '1') return true;
  if (queryValue === '0') return false;
  if (storedValue === 'true') return true;
  if (storedValue === 'false') return false;
  return environmentDefault;
}

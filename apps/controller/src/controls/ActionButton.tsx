import type { CSSProperties } from 'react';
import type { ActionPosition } from './geometry.js';
import type { ControllerProfileSlot } from './profileLoader.js';
import { AbilityRing, type AbilityState } from './AbilityRing.js';

const glyphLabels: Record<ControllerProfileSlot['glyph'], string> = {
  sword: 'S',
  fist: 'F',
  chevrons: '»',
  shield: '◆',
  spark: '*',
  star: '★',
};

const palette: Record<ControllerProfileSlot['role'], { ring: string; fill: string; label: string }> = {
  primary: { ring: '#E24B4A', fill: '#501313', label: '#F7C1C1' },
  movement: { ring: '#378ADD', fill: '#042C53', label: '#B5D4F4' },
  defense: { ring: '#1D9E75', fill: '#04342C', label: '#9FE1CB' },
  special: { ring: '#7F77DD', fill: '#26215C', label: '#CECBF6' },
  ultimate: { ring: '#EF9F27', fill: '#412402', label: '#FAC775' },
};

export function ActionButton({
  slot,
  position,
  state,
  pct,
  remainingMs,
  showLabel,
}: {
  slot: ControllerProfileSlot;
  position: ActionPosition;
  state: AbilityState;
  pct?: number;
  remainingMs?: number;
  showLabel: boolean;
}) {
  const colors = palette[slot.role];
  const style: CSSProperties = {
    left: position.x,
    top: position.y,
    width: position.radius * 2,
    height: position.radius * 2,
    '--button-ring': colors.ring,
    '--button-fill': colors.fill,
    '--button-label': colors.label,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`action-button action-button-${state}`}
      style={style}
      data-slot={slot.slot}
      data-state={state}
      aria-label={slot.label}
    >
      <AbilityRing state={state} pct={pct} remainingMs={remainingMs} />
      <span className="action-glyph">{glyphLabels[slot.glyph]}</span>
      {showLabel && <span className="action-label">{slot.label}</span>}
    </button>
  );
}

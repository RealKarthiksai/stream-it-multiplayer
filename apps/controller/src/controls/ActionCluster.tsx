import type { ActionArcLayout } from './geometry.js';
import type { ControllerProfileData } from './profileLoader.js';
import { ActionButton } from './ActionButton.js';
import type { AbilityState } from './AbilityRing.js';

export interface AbilityStatePayload {
  slot: 'main' | 's1' | 's2' | 's3' | 's4';
  state: AbilityState;
  cooldownMs?: number;
  remainingMs?: number;
  pct?: number;
  glyph?: string;
  label?: string;
}

export function ActionCluster({
  profile,
  positions,
  states,
  showLabels,
}: {
  profile: ControllerProfileData;
  positions: ActionArcLayout;
  states: Partial<Record<AbilityStatePayload['slot'], AbilityStatePayload>>;
  showLabels: boolean;
}) {
  return (
    <div className="action-cluster" aria-label="Action buttons">
      {profile.slots.map((slot) => (
        <ActionButton
          key={slot.slot}
          slot={slot}
          position={positions[slot.slot]}
          state={states[slot.slot]?.state ?? 'ready'}
          pct={states[slot.slot]?.pct}
          remainingMs={states[slot.slot]?.remainingMs}
          showLabel={showLabels}
        />
      ))}
    </div>
  );
}

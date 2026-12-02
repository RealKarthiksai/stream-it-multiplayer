import { VirtualJoystick } from './VirtualJoystick.js';
import type { PlayerActionKind } from '../../../../shared/events/index.js';

interface DualSensePadProps {
  playerId: string;
  accentColor: string;
  disabled: boolean;
  transportLabel?: string;
  onVectorChange: (lx: number, ly: number) => void;
  onAction: (action: PlayerActionKind) => void;
  onStartFireHold: () => void;
  onStopFireHold: () => void;
}

export function DualSensePad({
  playerId,
  accentColor,
  disabled,
  transportLabel,
  onVectorChange,
  onAction,
  onStartFireHold,
  onStopFireHold,
}: DualSensePadProps) {
  return (
    <div className="ds-controller" data-player-id={playerId} data-transport={transportLabel}>
      <VirtualJoystick
        accentColor={accentColor}
        disabled={disabled}
        onVectorChange={onVectorChange}
      />
      <div className="ds-action-cluster">
        <button
          type="button"
          className="ab-btn ab-btn-b"
          disabled={disabled}
          onPointerDown={(event) => {
            event.preventDefault();
            onAction('dash');
          }}
          data-testid="dual-dash-btn"
        >
          <span className="ab-letter">B</span>
          <span className="ab-sub">DASH</span>
        </button>
        <button
          type="button"
          className="ab-btn ab-btn-a"
          disabled={disabled}
          onPointerDown={(event) => {
            event.preventDefault();
            onStartFireHold();
          }}
          onPointerUp={onStopFireHold}
          onPointerCancel={onStopFireHold}
          onPointerLeave={onStopFireHold}
          data-testid="dual-fire-btn"
        >
          <span className="ab-letter">A</span>
          <span className="ab-sub">FIRE</span>
        </button>
      </div>
    </div>
  );
}

import type { ControllerHudPayload, PlayerActionKind } from '../../../../shared/events/index.js';
import { VirtualJoystick } from './VirtualJoystick.js';

interface SmashPadProps {
  playerId: string;
  accentColor: string;
  disabled: boolean;
  hud: ControllerHudPayload['smash'] | undefined;
  onVectorChange: (dx: number, dy: number) => void;
  onAction: (action: PlayerActionKind) => void;
}

export function SmashPad({
  playerId,
  accentColor,
  disabled,
  hud,
  onVectorChange,
  onAction,
}: SmashPadProps) {
  const me = hud?.fighters.find((f) => f.playerId === playerId);
  const pct = me?.damagePct ?? 0;
  const stocks = me?.stocks ?? 3;

  return (
    <div className="kombat-pad-shell" data-testid="smash-pad">
      <div className="kombat-telemetry-strip">
        <div className="smash-hud-pill">
          <span>DAMAGE</span>
          <strong style={{ color: pct >= 100 ? '#E02835' : '#F5C542' }}>{pct}%</strong>
        </div>
        <div className="smash-hud-pill">
          <span>STOCKS</span>
          <strong>{'●'.repeat(Math.max(0, stocks))}</strong>
        </div>
      </div>

      <VirtualJoystick accentColor={accentColor} disabled={disabled} onVectorChange={onVectorChange} />

      <div className="smash-btn-deck">
        <button
          type="button"
          className="km-btn km-btn-block"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('block');
          }}
          onPointerUp={() => onAction('block_release')}
          onPointerCancel={() => onAction('block_release')}
        >
          <strong>SHIELD</strong>
          <span>GUARD</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-throw"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('jump');
          }}
        >
          <strong>JUMP</strong>
          <span>DOUBLE JUMP</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-strike"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('attack');
          }}
        >
          <strong>ATTACK</strong>
          <span>JAB / AIR</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-heavy"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('heavy');
          }}
        >
          <strong>SMASH</strong>
          <span>LAUNCH</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-special"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('special');
          }}
        >
          <strong>SPECIAL</strong>
          <span>↑ RECOVERY</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-super ready"
          disabled={disabled}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('dash');
          }}
        >
          <strong>DODGE</strong>
          <span>AIR ROLL</span>
        </button>
      </div>
    </div>
  );
}

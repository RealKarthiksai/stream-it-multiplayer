import type { ControllerHudPayload, PlayerActionKind } from '../../../../shared/events/index.js';
import { getRaidClass } from '../../../../shared/game/rosters.js';
import { VirtualJoystick } from './VirtualJoystick.js';

interface RaidPadProps {
  playerId: string;
  accentColor: string;
  loadoutId?: string;
  disabled: boolean;
  hud: ControllerHudPayload['raid'] | undefined;
  onVectorChange: (dx: number, dy: number) => void;
  onAction: (action: PlayerActionKind) => void;
}

export function RaidPad({
  playerId,
  accentColor,
  loadoutId,
  disabled,
  hud,
  onVectorChange,
  onAction,
}: RaidPadProps) {
  const cls = getRaidClass(loadoutId);
  const isBoss = hud?.bossPlayerId === playerId || cls.id === 'boss';
  const myHero = hud?.heroes.find((h) => h.playerId === playerId);
  const ult = myHero?.ultimateCharge ?? 0;
  const cdSec = myHero ? (myHero.skillCooldownMs / 1000).toFixed(1) : '0.0';

  return (
    <div className="kombat-pad-shell" data-testid="raid-pad">
      <div className="kombat-telemetry-strip">
        <div className="smash-hud-pill">
          <span>CLASS</span>
          <strong style={{ color: cls.color }}>{cls.name}</strong>
        </div>
        <div className="smash-hud-pill">
          <span>ULTIMATE</span>
          <strong>{ult}%</strong>
        </div>
      </div>

      {myHero?.downed && (
        <div className="respawn-banner">
          DOWNED! SQUAD REVIVING ({myHero.reviveProgress}%)
        </div>
      )}

      <VirtualJoystick
        accentColor={cls.color || accentColor}
        disabled={disabled || Boolean(myHero?.downed)}
        onVectorChange={onVectorChange}
      />

      <div className="smash-btn-deck">
        <button
          type="button"
          className="km-btn km-btn-strike"
          disabled={disabled || Boolean(myHero?.downed)}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('attack');
          }}
        >
          <strong>{cls.primaryLabel}</strong>
          <span>PRIMARY</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-special"
          disabled={disabled || Boolean(myHero?.downed) || (!isBoss && (myHero?.skillCooldownMs ?? 0) > 0)}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('special');
          }}
        >
          <strong>{cls.skillLabel}</strong>
          <span>{!isBoss && (myHero?.skillCooldownMs ?? 0) > 0 ? `${cdSec}S` : 'READY'}</span>
        </button>
        <button
          type="button"
          className="km-btn km-btn-block"
          disabled={disabled || Boolean(myHero?.downed)}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('dash');
          }}
        >
          <strong>DODGE ROLL</strong>
          <span>I-FRAMES</span>
        </button>
        <button
          type="button"
          className={`km-btn km-btn-super ${isBoss || ult >= 100 ? 'ready' : ''}`}
          disabled={disabled || Boolean(myHero?.downed) || (!isBoss && ult < 100)}
          onPointerDown={(e) => {
            e.preventDefault();
            onAction('super');
          }}
        >
          <strong>{cls.ultimateLabel}</strong>
          <span>{isBoss ? 'MEGA BEAM' : ult >= 100 ? 'READY!!' : `${ult}%`}</span>
        </button>
      </div>
    </div>
  );
}

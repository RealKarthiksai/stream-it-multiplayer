import type { ControllerHudPayload, PartyActionKind } from '../../../../shared/events/index.js';
import type { BlitzColorId } from '../../../../shared/types/index.js';
import { triggerTactile } from '../utils/tactile.js';

interface BlitzPadProps {
  disabled: boolean;
  hud: ControllerHudPayload['blitz'] | undefined;
  onPartyAction: (kind: PartyActionKind, value?: string) => void;
}

const COLOR_CARDS: Array<{ id: BlitzColorId; label: string; bg: string; fg: string }> = [
  { id: 'RED', label: 'RED', bg: '#E02835', fg: '#F5EFE0' },
  { id: 'GOLD', label: 'GOLD', bg: '#F5C542', fg: '#100B13' },
  { id: 'TEAL', label: 'TEAL', bg: '#2EC4B6', fg: '#100B13' },
  { id: 'VIOLET', label: 'VIOLET', bg: '#9D5CFF', fg: '#F5EFE0' },
];

export function BlitzPad({ disabled, hud, onPartyAction }: BlitzPadProps) {
  const mini = hud?.miniKind ?? 'quick-draw';
  const phase = hud?.phase ?? 'intro';
  const isActive = !disabled && phase === 'active' && !hud?.myEliminated;

  return (
    <div className="kombat-pad-shell" data-testid="blitz-pad">
      <div className="kombat-telemetry-strip">
        <div className="smash-hud-pill">
          <span>ROUND</span>
          <strong>
            {hud?.round ?? 1}/{hud?.totalRounds ?? 8}
          </strong>
        </div>
        <div className="smash-hud-pill">
          <span>SCORE</span>
          <strong>{hud?.myScore ?? 0}</strong>
        </div>
        <div className="smash-hud-pill">
          <span>STATUS</span>
          <strong style={{ fontSize: 14 }}>{hud?.myStatus ?? 'READY'}</strong>
        </div>
      </div>

      {hud?.secretBombColor && (
        <div className="blitz-secret-banner" data-testid="blitz-secret-wire">
          SECRET DEFUSAL CODE: SHOUT &ldquo;CUT {hud.secretBombColor}!!&rdquo;
        </div>
      )}

      {phase !== 'active' ? (
        <div className="blitz-mega-wait">
          <strong>{hud?.promptBanner ?? 'GET READY!'}</strong>
          <span>{phase === 'reveal' ? hud?.myStatus ?? 'ROUND COMPLETE' : 'WATCH THE BIG SCREEN...'}</span>
        </div>
      ) : mini === 'quick-draw' ? (
        <button
          type="button"
          className={`blitz-mega-btn ${hud?.quickDrawGo ? 'go' : 'wait'}`}
          disabled={!isActive}
          onPointerDown={(e) => {
            e.preventDefault();
            triggerTactile(hud?.quickDrawGo ? 'heavy' : 'medium');
            onPartyAction('blitz_tap');
          }}
        >
          <strong>{hud?.quickDrawGo ? 'DRAW!! TAP NOW!' : 'WAIT FOR DRAW...'}</strong>
          <span>{hud?.myEliminated ? 'FALSE START!' : 'DO NOT JUMP EARLY'}</span>
        </button>
      ) : mini === 'mash-race' ? (
        <button
          type="button"
          className="blitz-mega-btn mash"
          disabled={!isActive}
          onPointerDown={(e) => {
            e.preventDefault();
            triggerTactile('light');
            onPartyAction('blitz_tap');
          }}
        >
          <strong>MASH!! TAP FAST!</strong>
          <span>EVERY TAP CRACKS THE VAULT</span>
        </button>
      ) : mini === 'red-light' ? (
        <button
          type="button"
          className={`blitz-mega-btn ${hud?.redLightState === 'red' ? 'wait' : 'go'}`}
          disabled={!isActive}
          onPointerDown={(e) => {
            e.preventDefault();
            triggerTactile('medium');
            onPartyAction('blitz_hold_start');
          }}
          onPointerUp={() => {
            triggerTactile('light');
            onPartyAction('blitz_hold_end');
          }}
          onPointerCancel={() => onPartyAction('blitz_hold_end')}
          onPointerLeave={() => onPartyAction('blitz_hold_end')}
        >
          <strong>HOLD TO RUN!</strong>
          <span>RELEASE BEFORE LIGHT TURNS RED</span>
        </button>
      ) : (
        <div className="blitz-color-grid">
          {COLOR_CARDS.map((c) => (
            <button
              key={c.id}
              type="button"
              className="blitz-color-tile"
              style={{ backgroundColor: c.bg, color: c.fg }}
              disabled={!isActive}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerTactile('heavy');
                onPartyAction('blitz_choice', c.id);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

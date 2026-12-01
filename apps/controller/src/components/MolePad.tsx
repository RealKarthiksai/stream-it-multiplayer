import { useState } from 'react';
import type { ControllerHudPayload, PartyActionKind } from '../../../../shared/events/index.js';
import { triggerTactile } from '../utils/tactile.js';
import { VirtualJoystick } from './VirtualJoystick.js';

interface MolePadProps {
  accentColor: string;
  disabled: boolean;
  hud: ControllerHudPayload['mole'] | undefined;
  onVectorChange: (dx: number, dy: number) => void;
  onPartyAction: (kind: PartyActionKind, value?: string, targetId?: string) => void;
}

export function MolePad({
  accentColor,
  disabled,
  hud,
  onVectorChange,
  onPartyAction,
}: MolePadProps) {
  const [revealRole, setRevealRole] = useState(false);
  const [taskProgress, setTaskProgress] = useState<number | null>(null);

  const isMole = hud?.myRole === 'MOLE';
  const alive = hud?.myAlive ?? true;

  if (hud?.phase === 'meeting') {
    return (
      <div className="spectator-queue-pad" data-testid="mole-meeting-pad">
        <div className="queue-banner">EMERGENCY BALLOT ({hud.timeLeftSec}S)</div>
        <p className="queue-sub">{hud.bannerText}</p>
        {!alive ? (
          <div className="blitz-mega-wait">
            <strong>ELIMINATED</strong>
            <span>GHOSTS CANNOT VOTE</span>
          </div>
        ) : hud.myVoted ? (
          <div className="blitz-mega-wait">
            <strong>BALLOT LOCKED IN</strong>
            <span>WAITING FOR CREW VOTES...</span>
          </div>
        ) : (
          <div className="crowd-vote-grid">
            {hud.candidates
              .filter((c) => c.alive)
              .map((cand) => (
                <button
                  key={cand.playerId}
                  type="button"
                  className="crowd-vote-btn"
                  style={{ borderColor: cand.colorHex }}
                  disabled={disabled}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    triggerTactile('heavy');
                    onPartyAction('mole_vote', undefined, cand.playerId);
                  }}
                >
                  <strong>{cand.name}</strong>
                  <span>TAP TO ACCUSE</span>
                </button>
              ))}
            <button
              type="button"
              className="crowd-vote-btn"
              disabled={disabled}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerTactile('medium');
                onPartyAction('mole_vote', undefined, 'SKIP');
              }}
            >
              <strong>SKIP VOTE</strong>
              <span>HOLD FIRE</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  if (taskProgress !== null) {
    const steps = [1, 2, 3, 4];
    return (
      <div className="fatality-pad" data-testid="mole-task-pad">
        <div className="fatality-banner">{hud?.nearStationLabel ?? 'SECURITY TASK'}</div>
        <p className="fatality-sub">TAP DIGITS 1 → 2 → 3 → 4 IN ORDER</p>
        <div className="fatality-btn-grid">
          {steps.map((num) => (
            <button
              key={num}
              type="button"
              className={`fatality-input-btn ${taskProgress + 1 === num ? 'highlight' : ''}`}
              onPointerDown={(e) => {
                e.preventDefault();
                if (taskProgress + 1 === num) {
                  triggerTactile('medium');
                  if (num === 4) {
                    setTaskProgress(null);
                    onPartyAction('mole_task_complete');
                  } else {
                    setTaskProgress(num);
                  }
                } else {
                  triggerTactile('heavy');
                  setTaskProgress(0);
                }
              }}
            >
              {num}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ctrl-btn ctrl-btn-danger ctrl-btn-compact"
          onClick={() => setTaskProgress(null)}
        >
          CANCEL TASK
        </button>
      </div>
    );
  }

  return (
    <div className="kombat-pad-shell" data-testid="mole-pad">
      <div className="kombat-telemetry-strip">
        <button
          type="button"
          className="mole-role-peek"
          onPointerDown={(e) => {
            e.preventDefault();
            triggerTactile('light');
            setRevealRole(true);
          }}
          onPointerUp={() => setRevealRole(false)}
          onPointerCancel={() => setRevealRole(false)}
          onPointerLeave={() => setRevealRole(false)}
        >
          {revealRole
            ? isMole
              ? 'SECRET ROLE: ★ THE MOLE ★'
              : 'SECRET ROLE: SYNDICATE CREW'
            : 'HOLD TO PEEK ROLE'}
        </button>
        <div className="smash-hud-pill">
          <span>TASKS</span>
          <strong>
            {hud?.taskProgress ?? 0}/{hud?.taskGoal ?? 8}
          </strong>
        </div>
      </div>

      <VirtualJoystick
        accentColor={accentColor}
        disabled={disabled || !alive}
        onVectorChange={onVectorChange}
      />

      <div className="smash-btn-deck">
        {!isMole ? (
          <button
            type="button"
            className={`km-btn ${hud?.nearStationId ? 'km-btn-super ready' : 'km-btn-block'}`}
            disabled={disabled || !alive || !hud?.nearStationId}
            onPointerDown={(e) => {
              e.preventDefault();
              triggerTactile('medium');
              setTaskProgress(0);
            }}
          >
            <strong>{hud?.nearStationId ? `DO ${hud.nearStationLabel}` : 'FIND STATION'}</strong>
            <span>TAP TO HACK</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`km-btn ${hud?.nearTargetId && (hud.killCooldownSec ?? 0) <= 0 ? 'km-btn-heavy' : 'km-btn-block'}`}
              disabled={disabled || !alive || !hud?.nearTargetId || (hud?.killCooldownSec ?? 0) > 0}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerTactile('heavy');
                onPartyAction('mole_strike');
              }}
            >
              <strong>STRIKE</strong>
              <span>{(hud?.killCooldownSec ?? 0) > 0 ? `${hud?.killCooldownSec}S` : 'SILENT KILL'}</span>
            </button>
            <button
              type="button"
              className="km-btn km-btn-special"
              disabled={disabled || !alive || (hud?.sabotageCooldownSec ?? 0) > 0}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerTactile('medium');
                onPartyAction('mole_sabotage');
              }}
            >
              <strong>LIGHTS OUT</strong>
              <span>{(hud?.sabotageCooldownSec ?? 0) > 0 ? `${hud?.sabotageCooldownSec}S` : 'SABOTAGE'}</span>
            </button>
          </>
        )}

        <button
          type="button"
          className="km-btn km-btn-throw"
          disabled={disabled || !alive}
          onPointerDown={(e) => {
            e.preventDefault();
            triggerTactile('heavy');
            onPartyAction('mole_report');
          }}
        >
          <strong>REPORT / BELL</strong>
          <span>CALL MEETING</span>
        </button>
      </div>
    </div>
  );
}

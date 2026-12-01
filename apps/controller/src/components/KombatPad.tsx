import { useState } from 'react';
import type { ControllerHudPayload, PlayerActionKind } from '../../../../shared/events/index.js';
import { CROWD_MODIFIERS, type CrowdModifierId, getKombatFighter } from '../../../../shared/game/rosters.js';
import { VirtualJoystick } from './VirtualJoystick.js';

interface KombatPadProps {
  playerId: string;
  accentColor: string;
  loadoutId?: string;
  disabled: boolean;
  hud: ControllerHudPayload['kombat'] | undefined;
  onVectorChange: (dx: number, dy: number) => void;
  onAction: (action: PlayerActionKind) => void;
  onCrowdVote: (modifierId: CrowdModifierId) => void;
}

export function KombatPad({
  playerId,
  accentColor,
  loadoutId,
  disabled,
  hud,
  onVectorChange,
  onAction,
  onCrowdVote,
}: KombatPadProps) {
  const [proLayout, setProLayout] = useState(false);
  const [votedMod, setVotedMod] = useState<CrowdModifierId | null>(null);

  const fighterDef = getKombatFighter(loadoutId);
  const myFighter = hud?.fighters.find((f) => f.playerId === playerId);
  const isQueued = hud ? !hud.activePlayerIds.includes(playerId) : false;
  const queueIdx = hud?.queuePlayerIds.indexOf(playerId) ?? -1;

  const finishState = hud?.finishHim;
  const isFatalityWinner = Boolean(finishState?.active && finishState.winnerId === playerId);

  if (isFatalityWinner && finishState) {
    const nextStep = finishState.sequence[finishState.progress];
    const btns: Array<{ label: string; symbol: string; action: PlayerActionKind }> = [
      { label: '← LEFT', symbol: 'LEFT', action: 'fatality_left' },
      { label: '↓ DOWN', symbol: 'DOWN', action: 'fatality_down' },
      { label: '→ RIGHT', symbol: 'RIGHT', action: 'fatality_right' },
      { label: 'FATAL!!', symbol: 'FATAL', action: 'fatality_exec' },
    ];
    return (
      <div className="fatality-pad" data-testid="fatality-prompt-pad">
        <div className="fatality-banner">FINISH HIM!!</div>
        <div className="fatality-sub">
          EXECUTE {fighterDef.moves.fatalityName} ({(finishState.remainingMs / 1000).toFixed(1)}S)
        </div>
        <div className="fatality-code-strip">
          {finishState.sequence.map((sym, idx) => (
            <span
              key={idx}
              className={`fatality-step ${
                idx < finishState.progress ? 'done' : idx === finishState.progress ? 'next' : ''
              }`}
            >
              {sym}
            </span>
          ))}
        </div>
        <div className="fatality-btn-grid">
          {btns.map((b) => (
            <button
              key={b.action}
              type="button"
              className={`fatality-input-btn ${nextStep === b.symbol ? 'highlight' : ''}`}
              onPointerDown={(e) => {
                e.preventDefault();
                onAction(b.action);
              }}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (isQueued) {
    return (
      <div className="spectator-queue-pad" data-testid="kombat-spectator-pad">
        <div className="queue-banner">
          NEXT CHALLENGER QUEUE #{queueIdx >= 0 ? queueIdx + 1 : 'NEXT'}
        </div>
        <p className="queue-sub">
          Vote on a live arena modifier to shake up the fight while waiting for your turn:
        </p>
        <div className="crowd-vote-grid">
          {CROWD_MODIFIERS.map((mod) => (
            <button
              key={mod.id}
              type="button"
              className={`crowd-vote-btn ${votedMod === mod.id ? 'voted' : ''}`}
              disabled={votedMod !== null}
              onClick={() => {
                setVotedMod(mod.id);
                onCrowdVote(mod.id);
              }}
            >
              <strong>{mod.label}</strong>
              <span>{mod.description}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const hpPct = myFighter ? Math.round((myFighter.hp / Math.max(1, myFighter.maxHp)) * 100) : 100;
  const meter = myFighter?.meter ?? 0;

  return (
    <div className="kombat-pad-shell" data-testid="kombat-pad">
      <div className="kombat-telemetry-strip">
        <div className="km-meter-wrap">
          <div className="km-meter-label">
            <span>{fighterDef.name} HP {hpPct}%</span>
            <span>EX METER {meter}%</span>
          </div>
          <div className="km-bar-bg">
            <div className="km-bar-hp" style={{ width: `${hpPct}%` }} />
          </div>
          <div className="km-bar-bg small">
            <div className="km-bar-ex" style={{ width: `${meter}%` }} />
          </div>
        </div>
        <button
          type="button"
          className="ctrl-btn ctrl-btn-compact km-mode-toggle"
          onClick={() => setProLayout((prev) => !prev)}
        >
          {proLayout ? 'PRO 6-BTN' : 'MODERN'}
        </button>
      </div>

      <VirtualJoystick
        accentColor={fighterDef.primaryColor || accentColor}
        disabled={disabled}
        onVectorChange={onVectorChange}
      />

      {!proLayout ? (
        <div className="kombat-btn-deck">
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
            onPointerLeave={() => onAction('block_release')}
          >
            <strong>BLOCK</strong>
            <span>TAP = PARRY</span>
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
            <strong>STRIKE</strong>
            <span>COMBO</span>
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
            <strong>HEAVY</strong>
            <span>↓ SWEEP</span>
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
            <span>N / → / ↑ / ↓</span>
          </button>
          <button
            type="button"
            className="km-btn km-btn-throw"
            disabled={disabled}
            onPointerDown={(e) => {
              e.preventDefault();
              onAction('throw');
            }}
          >
            <strong>THROW</strong>
            <span>BREAK GUARD</span>
          </button>
          <button
            type="button"
            className={`km-btn km-btn-super ${meter >= 100 ? 'ready' : ''}`}
            disabled={disabled || meter < 100}
            onPointerDown={(e) => {
              e.preventDefault();
              onAction('super');
            }}
          >
            <strong>X-RAY</strong>
            <span>{meter >= 100 ? 'READY!!' : `${meter}%`}</span>
          </button>
        </div>
      ) : (
        <div className="kombat-btn-deck pro">
          <button type="button" className="km-btn km-btn-strike" disabled={disabled} onPointerDown={(e) => { e.preventDefault(); onAction('attack'); }}><strong>LP</strong><span>JAB</span></button>
          <button type="button" className="km-btn km-btn-heavy" disabled={disabled} onPointerDown={(e) => { e.preventDefault(); onAction('heavy'); }}><strong>HP</strong><span>LAUNCH</span></button>
          <button type="button" className="km-btn km-btn-special" disabled={disabled} onPointerDown={(e) => { e.preventDefault(); onAction('special'); }}><strong>SP</strong><span>SPECIAL</span></button>
          <button type="button" className="km-btn km-btn-throw" disabled={disabled} onPointerDown={(e) => { e.preventDefault(); onAction('throw'); }}><strong>TH</strong><span>THROW</span></button>
          <button
            type="button"
            className="km-btn km-btn-block"
            disabled={disabled}
            onPointerDown={(e) => { e.preventDefault(); onAction('block'); }}
            onPointerUp={() => onAction('block_release')}
            onPointerCancel={() => onAction('block_release')}
          ><strong>BLK</strong><span>PARRY</span></button>
          <button
            type="button"
            className={`km-btn km-btn-super ${meter >= 100 ? 'ready' : ''}`}
            disabled={disabled || meter < 100}
            onPointerDown={(e) => { e.preventDefault(); onAction('super'); }}
          ><strong>EX</strong><span>{meter >= 100 ? 'SUPER' : `${meter}%`}</span></button>
        </div>
      )}
    </div>
  );
}

import { useState } from 'react';
import type { ControllerHudPayload, PartyActionKind } from '../../../../shared/events/index.js';
import type { TableClaimAction } from '../../../../shared/types/index.js';
import { triggerTactile } from '../utils/tactile.js';

interface TablePadProps {
  playerId: string;
  disabled: boolean;
  hud: ControllerHudPayload['table'] | undefined;
  onPartyAction: (kind: PartyActionKind, value?: string, targetId?: string) => void;
}

const ROLE_ACTIONS: Array<{
  action: TableClaimAction;
  title: string;
  sub: string;
  needsTarget?: boolean;
  minCash?: number;
}> = [
  { action: 'income', title: 'CLEAN INCOME', sub: '+$750 (SAFE)' },
  { action: 'tax', title: 'CLAIM BROKER', sub: '+$1,500 TAX' },
  { action: 'swap', title: 'CLAIM HACKER', sub: '+$500 & SWAP' },
  { action: 'steal', title: 'CLAIM ENFORCER', sub: 'STEAL $1,000', needsTarget: true },
  { action: 'assassinate', title: 'CLAIM ASSASSIN', sub: '-$2K • KILL CARD', needsTarget: true, minCash: 2000 },
];

export function TablePad({ playerId, disabled, hud, onPartyAction }: TablePadProps) {
  const [peeking, setPeeking] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<string>('');

  const aliveOpps = (hud?.opponents ?? []).filter((o) => o.alive);
  const effectiveTarget =
    aliveOpps.find((o) => o.playerId === selectedTarget)?.playerId ?? aliveOpps[0]?.playerId;
  const isMyTurn = hud?.phase === 'action' && hud.turnPlayerId === playerId && hud.myAlive;
  const canChallenge =
    hud?.phase === 'challenge' &&
    hud.pendingClaim &&
    hud.pendingClaim.actorId !== playerId &&
    hud.myAlive &&
    !hud.hasPassed;

  return (
    <div className="kombat-pad-shell" data-testid="table-pad">
      <div className="kombat-telemetry-strip">
        <div className="smash-hud-pill">
          <span>BANKROLL</span>
          <strong>${(hud?.myCash ?? 5000).toLocaleString('en-US')}</strong>
        </div>
        <div className="smash-hud-pill">
          <span>TURN</span>
          <strong style={{ fontSize: 15 }}>{hud?.turnPlayerName ?? 'WAIT'}</strong>
        </div>
      </div>

      {/* Hold-to-Peek Private Cards */}
      <div
        className={`table-peek-tray ${peeking ? 'revealed' : ''}`}
        onPointerDown={(e) => {
          e.preventDefault();
          triggerTactile('light');
          setPeeking(true);
        }}
        onPointerUp={() => setPeeking(false)}
        onPointerCancel={() => setPeeking(false)}
        onPointerLeave={() => setPeeking(false)}
      >
        <div className="table-peek-head">
          {peeking ? 'YOUR SECRET SYNDICATE HAND' : 'HOLD HERE TO PEEK SECRET CARDS'}
        </div>
        <div className="table-card-row">
          {(hud?.myCards ?? []).length === 0 ? (
            <span className="table-busted-tag">ELIMINATED — WATCHING SHOWDOWN</span>
          ) : (
            (hud?.myCards ?? []).map((card, idx) => (
              <div key={idx} className="table-secret-card">
                {peeking ? card : '★ CLASSIFIED ★'}
              </div>
            ))
          )}
        </div>
      </div>

      {canChallenge && hud?.pendingClaim ? (
        <div className="table-challenge-box">
          <div className="table-claim-banner">
            {hud.pendingClaim.actorName} CLAIMS {hud.pendingClaim.claimedRole}! ({hud.timeLeftSec}S)
          </div>
          <div className="table-challenge-btns">
            <button
              type="button"
              className="blitz-mega-btn wait"
              disabled={disabled}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerTactile('heavy');
                onPartyAction('table_challenge');
              }}
            >
              <strong>CALL BLUFF!!</strong>
              <span>CATCH A LIAR (+$500)</span>
            </button>
            <button
              type="button"
              className="blitz-mega-btn mash"
              disabled={disabled}
              onPointerDown={(e) => {
                e.preventDefault();
                triggerTactile('light');
                onPartyAction('table_pass');
              }}
            >
              <strong>ALLOW / PASS</strong>
              <span>BELIEVE CLAIM</span>
            </button>
          </div>
        </div>
      ) : isMyTurn ? (
        <div className="table-actions-wrap">
          {aliveOpps.length > 0 && (
            <div className="table-target-row">
              <span>TARGET:</span>
              {aliveOpps.map((o) => (
                <button
                  key={o.playerId}
                  type="button"
                  className={`table-target-pill ${effectiveTarget === o.playerId ? 'active' : ''}`}
                  onClick={() => {
                    triggerTactile('light');
                    setSelectedTarget(o.playerId);
                  }}
                >
                  {o.name} (${o.cash})
                </button>
              ))}
            </div>
          )}
          <div className="table-action-grid">
            {ROLE_ACTIONS.map((item) => {
              const tooPoor = item.minCash !== undefined && (hud?.myCash ?? 0) < item.minCash;
              return (
                <button
                  key={item.action}
                  type="button"
                  className="km-btn km-btn-special"
                  disabled={disabled || tooPoor}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    triggerTactile('medium');
                    onPartyAction(
                      'table_claim',
                      item.action,
                      item.needsTarget ? effectiveTarget : undefined
                    );
                  }}
                >
                  <strong>{item.title}</strong>
                  <span>{item.sub}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="blitz-mega-wait">
          <strong>{hud?.bannerText ?? 'WAITING FOR TABLE...'}</strong>
          <span>{hud?.myAlive ? `${hud?.timeLeftSec ?? 0}S` : 'SPECTATING'}</span>
        </div>
      )}
    </div>
  );
}

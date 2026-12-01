import { motion } from 'motion/react';
import { getProfileButtonSlots, getActionDisplay } from '../../../../shared/game/mappings.js';
import { getGameDefinition, type ConsoleState, type RoomPublicState } from '../../../../shared/types/index.js';
import { BorderBeam } from '../../../shared/ui/ViralPrimitives.js';
import { ModeTacticalMap } from './Doodles.js';

interface ConsoleOverlayProps {
  room: RoomPublicState;
  consoleState: ConsoleState;
  onResume: () => void;
  onRematch: () => void;
  onGoToSlots: () => void;
  onReturnHome: () => void;
}

export function ConsoleOverlay({
  room,
  consoleState,
  onResume,
  onRematch,
  onGoToSlots,
  onReturnHome,
}: ConsoleOverlayProps) {
  if (consoleState.launchingGameId) {
    const launching = getGameDefinition(consoleState.launchingGameId);
    const activePlayers = room.players.filter((p) => p.seated);
    const slots = getProfileButtonSlots(launching.controllerProfile);

    return (
      <div className="console-boot-overlay" data-testid="console-boot-splash">
        <motion.div
          initial={{ scale: 0.92, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="console-boot-card"
          style={{ '--boot-accent': launching.accentColor } as React.CSSProperties}
        >
          <BorderBeam colorFrom={launching.accentColor} colorTo="#22D3EE" durationSec={3} />
          <div className="console-boot-kicker">LAUNCHING CONSOLE CARTRIDGE</div>
          <h2 className="console-boot-title">{launching.name.toUpperCase()}</h2>
          <p className="console-boot-sub">{launching.tagline}</p>

          <div className="console-boot-preview">
            <ModeTacticalMap
              gameId={launching.id}
              maxPlayers={launching.maxPlayers}
              accentColor={launching.accentColor}
            />
          </div>

          <div className="console-boot-players">
            {activePlayers.map((p) => (
              <span
                key={p.id}
                className="console-boot-pill"
                style={{ borderColor: p.colorHex }}
              >
                <span className="mini-dot" style={{ backgroundColor: p.colorHex }} />
                P{(p.activeSlotIndex ?? p.slotIndex) + 1} • {p.name}
              </span>
            ))}
          </div>

          {slots.length > 0 && (
            <div className="console-boot-controls">
              {slots.slice(0, 4).map((slot) => (
                <span key={slot.slotId} className="console-control-chip">
                  <strong>{slot.badge}</strong> {getActionDisplay(launching.controllerProfile, slot.defaultAction).label}
                </span>
              ))}
            </div>
          )}
        </motion.div>
      </div>
    );
  }

  if (room.phase === 'playing' && consoleState.paused && consoleState.quickMenuOpen) {
    const game = getGameDefinition(room.gameId);
    const leader = room.players.find((p) => p.id === consoleState.leaderPlayerId);
    return (
      <div className="console-pause-backdrop" data-testid="console-pause-overlay">
        <motion.div
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="console-pause-dock"
        >
          <BorderBeam colorFrom="#22D3EE" colorTo={game.accentColor} durationSec={4.5} />
          <div className="pa-kicker">
            CONSOLE PAUSED // {leader ? `${leader.name.toUpperCase()} OPENED QUICK MENU` : 'SYSTEM OVERLAY'}
          </div>
          <h2 className="console-pause-title">{game.name.toUpperCase()}</h2>
          <p className="console-pause-sub">
            Simulation &amp; match timers frozen cleanly. Use phone PS Home menu or pick an action below:
          </p>

          <div className="console-pause-actions">
            <button type="button" className="pa-btn pa-btn-ceramic" onClick={onResume} data-testid="pause-resume-btn">
              ▶ RESUME MATCH
            </button>
            <button type="button" className="pa-btn pa-btn-tangerine" onClick={onRematch}>
              ↻ REMATCH
            </button>
            <button type="button" className="pa-btn pa-btn-glass" onClick={onGoToSlots}>
              ⊞ SWAP SLOTS / BENCH
            </button>
            <button type="button" className="pa-btn pa-btn-aqua" onClick={onReturnHome} data-testid="pause-home-btn">
              ⌂ CONSOLE HOME LIBRARY
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  return null;
}

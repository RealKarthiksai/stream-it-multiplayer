import type React from 'react';
import { motion } from 'motion/react';
import { getGameDefinition, type RoomPublicState } from '../../../../shared/types/index.js';

interface ConsoleSlotAssignerProps {
  room: RoomPublicState;
  onAddBotSlot: (targetSlotIndex: number) => void;
  onRemoveSlot: (targetSlotIndex?: number, targetPlayerId?: string) => void;
  onTransferLeader: (playerId: string) => void;
  onBenchPlayer: (playerId: string) => void;
  onLaunchGame: () => void;
  onBackToLibrary: () => void;
}

export function ConsoleSlotAssigner({
  room,
  onAddBotSlot,
  onRemoveSlot,
  onTransferLeader,
  onBenchPlayer,
  onLaunchGame,
  onBackToLibrary,
}: ConsoleSlotAssignerProps) {
  const game = getGameDefinition(room.gameId);
  const seatedBySlot = new Map(
    room.players
      .filter((p) => p.seated && p.activeSlotIndex !== null)
      .map((p) => [p.activeSlotIndex!, p])
  );
  const benchPlayers = room.players.filter((p) => !p.seated || p.activeSlotIndex === null);
  const seatedCount = seatedBySlot.size;
  const activeHumanCount = room.players.filter((p) => p.seated && !p.isBot).length;

  return (
    <div className="console-slots-stage" data-testid="console-slot-assigner">
      <div className="console-slots-header">
        <div>
          <div className="pa-kicker">
            PLAYER-TO-SLOT ASSIGNMENT // {game.name.toUpperCase()} ({game.maxPlayers} ACTIVE SEATS)
          </div>
          <h2 className="pa-roster-title">
            {seatedCount} OF {game.maxPlayers} SEATED • {benchPlayers.length} ON BENCH
          </h2>
        </div>

        <div className="console-slots-cta">
          <button type="button" className="pa-btn pa-btn-glass" onClick={onBackToLibrary}>
            ← GAME LIBRARY
          </button>
          <button
            type="button"
            className="pa-btn pa-btn-ceramic"
            disabled={seatedCount === 0}
            onClick={onLaunchGame}
            data-testid="slots-launch-btn"
          >
            LAUNCH {game.name.toUpperCase()} ({seatedCount}) →
          </button>
        </div>
      </div>

      <div className="console-slots-columns">
        <section className="pa-glass-panel console-active-seats" aria-label="Active Game Seats">
          <div className="console-section-sub">
            ACTIVE GAME SEATS — PHONES CLAIM OR SWAP SEATS LIVE FROM THEIR CONTROLLER
          </div>

          <div className="slot-grid" data-max-players={game.maxPlayers} data-testid="player-roster-grid">
            {Array.from({ length: game.maxPlayers }, (_, idx) => {
              const occupant = seatedBySlot.get(idx);
              if (!occupant) {
                return (
                  <div key={`open-${idx}`} className="player-slot console-empty-slot">
                    <div className="slot-top">
                      <span className="slot-num">SEAT {String(idx + 1).padStart(2, '0')}</span>
                      <span className="slot-open-tag">OPEN</span>
                    </div>
                    <div className="slot-open-hint">Tap on phone to claim P{idx + 1}</div>
                    <button
                      type="button"
                      className="pa-btn pa-btn-glass pa-btn-xs console-slot-btn"
                      onClick={() => onAddBotSlot(idx)}
                      data-testid={`add-bot-slot-${idx}`}
                    >
                      + PUT BOT HERE
                    </button>
                  </div>
                );
              }

              const isLeader = room.console?.leaderPlayerId === occupant.id;
              return (
                <motion.div
                  key={occupant.id}
                  layout
                  initial={{ scale: 0.94, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 24 }}
                  className={`player-slot filled ${occupant.connected ? '' : 'disconnected'}`}
                  style={{ '--slot-color': occupant.colorHex } as React.CSSProperties}
                  data-testid={`roster-player-${idx}`}
                >
                  <div className="slot-top">
                    <span className="slot-num">
                      SEAT {idx + 1} • {occupant.isBot ? 'AI' : `P${occupant.slotIndex + 1}`}
                      {isLeader ? ' 👑' : ''}
                    </span>
                    <span className={`conn-badge ${occupant.connected ? 'online' : 'offline'}`}>
                      {occupant.ready ? 'READY' : occupant.connected ? 'SEATED' : 'OFFLINE'}
                    </span>
                  </div>

                  <div className="slot-name" title={occupant.name}>
                    {occupant.name}
                  </div>

                  <div className="console-slot-map-badge">
                    {occupant.mappingPreset
                      ? `${occupant.mappingPreset} • ${occupant.mappingSummary ?? ''}`
                      : `Loadout: ${occupant.loadoutId ?? 'default'}`}
                  </div>

                  <div className="console-slot-actions">
                    {!occupant.isBot && occupant.connected && !isLeader && (
                      <button
                        type="button"
                        className="pa-btn pa-btn-glass pa-btn-xs"
                        onClick={() => onTransferLeader(occupant.id)}
                      >
                        GIVE 👑
                      </button>
                    )}
                    {!occupant.isBot && (
                      <button
                        type="button"
                        className="pa-btn pa-btn-glass pa-btn-xs"
                        onClick={() => onBenchPlayer(occupant.id)}
                      >
                        BENCH
                      </button>
                    )}
                    {occupant.isBot && (
                      <button
                        type="button"
                        className="pa-btn pa-btn-glass pa-btn-xs"
                        onClick={() => onRemoveSlot(idx, occupant.id)}
                      >
                        REMOVE BOT
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </section>

        <aside className="pa-glass-panel console-bench-rail" aria-label="Bench and Spectators">
          <div className="pa-kicker">BENCH / CROWD RAIL</div>
          <h3 className="console-bench-title">{benchPlayers.length} WAITING ON BENCH</h3>
          <p className="console-bench-desc">
            Paired phones stay connected across every game. Bench players spectate cleanly without spawning in {game.name}.
          </p>

          {benchPlayers.length === 0 ? (
            <div className="console-bench-empty">
              {activeHumanCount === 0
                ? 'Scan the QR code to pair phones.'
                : 'No players benched. Anyone can step onto Bench from their phone.'}
            </div>
          ) : (
            <div className="console-bench-list">
              {benchPlayers.map((bp) => {
                const isLeader = room.console?.leaderPlayerId === bp.id;
                return (
                  <div
                    key={bp.id}
                    className="console-bench-card"
                    style={{ borderColor: `${bp.colorHex}55` }}
                    data-testid={`bench-player-${bp.name}`}
                  >
                    <div className="console-bench-row">
                      <span className="mini-dot" style={{ backgroundColor: bp.colorHex }} />
                      <strong>
                        {bp.name}
                        {isLeader ? ' 👑' : ''}
                      </strong>
                      <span className="console-bench-tag">{bp.isBot ? 'BOT BENCH' : `P${bp.slotIndex + 1}`}</span>
                    </div>
                    <div className="console-slot-map-badge">
                      {bp.connected ? 'Tap an open seat on phone to play' : 'Offline — preserving spot'}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

import { useMemo } from 'react';
import { motion } from 'motion/react';
import type { RoomPublicState } from '../../../../shared/types/index.js';
import type { HostPhaseCommand } from '../hooks/useHostSocket.js';

interface PlayerRosterProps {
  room: RoomPublicState | null;
  maxPlayers: number;
  pingByPlayer: Record<string, number>;
  handleBotCommand: (kind: 'host:add_bot' | 'host:remove_bot') => void;
  sendHostCommand: (event: HostPhaseCommand) => void;
}

/** Right lobby panel: one bay per seat, bot controls and the start button. */
export function PlayerRoster({
  room,
  maxPlayers,
  pingByPlayer,
  handleBotCommand,
  sendHostCommand,
}: PlayerRosterProps) {
  const slots = useMemo(() => {
    const bySlot = new Map(
      (room?.players ?? []).map((p) => [p.slotIndex, p])
    );
    return Array.from({ length: maxPlayers }, (_, i) => bySlot.get(i) ?? null);
  }, [maxPlayers, room?.players]);
  const totalJoined = room?.players.length ?? 0;
  const connectedCount = room?.connectedCount ?? 0;

  return (
    <section className="pa-glass-panel roster-panel" aria-label="Connected Players Roster">
      <div className="pa-roster-header">
        <div>
          <div className="pa-kicker">SQUAD WAITING BAY</div>
          <h2 className="pa-roster-title">
            {room?.gameName?.toUpperCase() ?? 'ARENA'} // {totalJoined} OF {maxPlayers} JOINED
          </h2>
        </div>
        <div className="pa-roster-meta">
          <button
            type="button"
            className="pa-btn pa-btn-glass pa-btn-xs"
            disabled={!room || totalJoined >= maxPlayers}
            onClick={() => handleBotCommand('host:add_bot')}
            data-testid="add-bot-btn"
          >
            + ADD AI BOT
          </button>
          <button
            type="button"
            className="pa-btn pa-btn-glass pa-btn-xs"
            disabled={!room || !room.players.some((p) => p.isBot)}
            onClick={() => handleBotCommand('host:remove_bot')}
            data-testid="remove-bot-btn"
          >
            - BOT
          </button>
          <span className="pa-status-chip pa-chip-aqua">
            {connectedCount} READY • {Math.max(0, maxPlayers - totalJoined)} OPEN
          </span>
        </div>
      </div>

      <div
        className="slot-grid"
        data-max-players={maxPlayers}
        data-testid="player-roster-grid"
      >
        {slots.map((player, index) =>
          player ? (
            <motion.div
              key={player.id}
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 360, damping: 24 }}
              className={`player-slot filled ${player.connected ? '' : 'disconnected'}`}
              style={{ '--slot-color': player.colorHex } as React.CSSProperties}
              data-testid={`roster-player-${player.slotIndex}`}
            >
              <div className="slot-top">
                <span className="slot-num">
                  {player.isBot ? `BOT ${String(index + 1).padStart(2, '0')}` : `P${String(index + 1).padStart(2, '0')}`}
                </span>
                <span
                  className={`conn-badge ${player.connected ? 'online' : 'offline'}`}
                >
                  {player.connected ? 'READY' : 'OFFLINE'}
                </span>
              </div>
              <div className="slot-name" title={player.name}>
                {player.name}
              </div>
              <div className="slot-meta">
                <span
                  className="color-orb"
                  style={{ backgroundColor: player.colorHex }}
                />
                <span>{player.colorName}</span>
                {player.connected && pingByPlayer[player.id] !== undefined && (
                  <span data-testid={`roster-ping-${player.slotIndex}`}>
                    {pingByPlayer[player.id]} ms
                  </span>
                )}
              </div>
            </motion.div>
          ) : (
            <div key={`empty-${index}`} className="player-slot">
              <div className="slot-top">
                <span className="slot-num">SLOT {String(index + 1).padStart(2, '0')}</span>
                <span className="slot-open-tag">OPEN</span>
              </div>
              <div className="slot-open-hint">Scan QR on phone to join</div>
            </div>
          )
        )}
      </div>

      <div className="pa-lobby-footer">
        <div className="pa-lobby-hint">
          {totalJoined === 0
            ? `Waiting for at least 1 phone or AI bot to launch (${maxPlayers} players max).`
            : `${connectedCount} player${connectedCount === 1 ? '' : 's'} connected to ${room?.gameName ?? 'Arena'}.`}
        </div>
        <button
          type="button"
          className="pa-btn pa-btn-ceramic pa-btn-lg"
          disabled={!room || totalJoined === 0}
          onClick={() => sendHostCommand('host:start_game')}
        >
          START MATCH ({connectedCount}) →
        </button>
      </div>
    </section>
  );
}

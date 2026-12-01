import type React from 'react';
import { motion } from 'motion/react';
import {
  GAME_CATALOG,
  getGameDefinition,
  type ConsoleCategory,
  type ConsoleScreen,
  type ConsoleState,
  type GameDefinition,
  type GameId,
  type NetworkInterfaceInfo,
  type RemotePolicy,
  type RoomPublicState,
  type TransportProtocol,
} from '../../../../shared/types/index.js';
import {
  getActionDisplay,
  getProfileButtonSlots,
  getProfilePresets,
} from '../../../../shared/game/mappings.js';
import { BorderBeam, TiltedCard } from '../../../shared/ui/ViralPrimitives.js';
import { ModeTacticalMap } from './Doodles.js';
import { ConsoleSlotAssigner } from './ConsoleSlotAssigner.js';

interface ConsoleLauncherProps {
  room: RoomPublicState | null;
  consoleState: ConsoleState;
  modeMeta: Record<GameId, { genreTag: string; specLabel: string; specValue: string }>;
  interfaces: NetworkInterfaceInfo[];
  customIp: string;
  onCustomIpChange: (val: string) => void;
  tlsStatus: {
    httpsEnabled: boolean;
    httpPort: number;
    httpsPort: number | null;
    caFingerprint256: string | null;
  } | null;
  copiedUrl: boolean;
  showTrustQr: boolean;
  trustQrData: { trustUrl: string; qrDataUrl: string } | null;
  onSetScreen: (screen: ConsoleScreen) => void;
  onSetCategory: (category: ConsoleCategory) => void;
  onFocusGame: (gameId: GameId) => void;
  onStageGame: (gameId: GameId) => void;
  onLaunchGame: (gameId: GameId) => void;
  onAddBotSlot: (targetSlotIndex?: number) => void;
  onRemoveSlot: (targetSlotIndex?: number, targetPlayerId?: string) => void;
  onTransferLeader: (playerId: string) => void;
  onBenchPlayer: (playerId: string) => void;
  onSetPolicy: (policy: RemotePolicy) => void;
  onCopyUrl: () => void;
  onRefreshIps: () => void;
  onSelectIp: (ip: string) => void;
  onSetProtocol: (protocol: TransportProtocol) => void;
  onToggleTrustQr: () => void;
}

const CATEGORY_TABS: ReadonlyArray<{ id: ConsoleCategory; label: string }> = [
  { id: 'all', label: 'ALL 11' },
  { id: 'party', label: 'PARTY & BLUFF' },
  { id: 'action', label: 'ACTION & BRIDGE' },
  { id: 'arcade', label: 'ARENA ARCADE' },
];

export function ConsoleLauncher({
  room,
  consoleState,
  modeMeta,
  interfaces,
  customIp,
  onCustomIpChange,
  tlsStatus,
  copiedUrl,
  showTrustQr,
  trustQrData,
  onSetScreen,
  onSetCategory,
  onFocusGame,
  onStageGame,
  onLaunchGame,
  onAddBotSlot,
  onRemoveSlot,
  onTransferLeader,
  onBenchPlayer,
  onSetPolicy,
  onCopyUrl,
  onRefreshIps,
  onSelectIp,
  onSetProtocol,
  onToggleTrustQr,
}: ConsoleLauncherProps) {
  const focusedGame: GameDefinition = getGameDefinition(consoleState.focusedGameId);
  const focusedMeta = modeMeta[focusedGame.id];
  const leaderPlayer = room?.players.find((p) => p.id === consoleState.leaderPlayerId);
  const filteredGames =
    consoleState.category === 'all'
      ? GAME_CATALOG
      : GAME_CATALOG.filter((g) => g.consoleCategory === consoleState.category);

  const activeSlots = getProfileButtonSlots(focusedGame.controllerProfile);
  const presets = getProfilePresets(focusedGame.controllerProfile);
  const seatedPlayers = room?.players.filter((p) => p.seated) ?? [];
  const benchPlayers = room?.players.filter((p) => !p.seated) ?? [];
  const isAlreadyStaged = room?.gameId === focusedGame.id;
  const projectedSeatedCount = Math.min(room?.players.length ?? 0, focusedGame.maxPlayers);

  return (
    <main className="console-launcher-root" data-testid="console-launcher">
      <div className="console-subbar">
        <div className="pa-filter-dock" role="tablist" aria-label="Console Hub Screens">
          {(
            [
              { id: 'library', label: 'LIBRARY' },
              {
                id: 'slots',
                label: `SLOTS (${seatedPlayers.length}/${room?.maxPlayers ?? focusedGame.maxPlayers}${
                  benchPlayers.length > 0 ? ` +${benchPlayers.length}` : ''
                })`,
              },
              { id: 'controls', label: 'CONTROLS' },
              { id: 'settings', label: 'SETTINGS' },
            ] as const
          ).map((tab) => {
            const active = consoleState.screen === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`pa-filter-btn ${active ? 'active' : ''}`}
                onClick={() => onSetScreen(tab.id)}
                data-testid={`console-tab-${tab.id}`}
              >
                {active && (
                  <motion.span
                    layoutId="paConsoleTabOrb"
                    className="pa-filter-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  />
                )}
                <span className="pa-filter-label">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="console-leader-strip">
          <span className="pa-status-chip">
            {leaderPlayer ? `👑 LEADER: ${leaderPlayer.name.toUpperCase()}` : 'SCAN QR TO CLAIM P1 REMOTE'}
          </span>
          <button
            type="button"
            className="pa-btn pa-btn-glass pa-btn-xs"
            onClick={() =>
              onSetPolicy(consoleState.remotePolicy === 'leader' ? 'open' : 'leader')
            }
            data-testid="toggle-remote-policy-btn"
          >
            {consoleState.remotePolicy === 'leader' ? 'REMOTE: P1 ONLY' : 'REMOTE: EVERYONE'}
          </button>
        </div>
      </div>

      {consoleState.screen === 'library' ? (
        <div className="console-library-layout">
          <section
            className="console-hero-banner pa-glass-panel"
            style={{ '--hero-accent': focusedGame.accentColor } as React.CSSProperties}
          >
            <div className="console-hero-left">
              <div className="console-hero-tags">
                <span className="pa-genre-tag">{focusedMeta.genreTag}</span>
                <span className="pa-hz-pill">{focusedGame.tickRate}HZ</span>
                <span className="pa-mode-badge">{focusedGame.badge}</span>
                {isAlreadyStaged && <span className="pa-active-stamp console-inline-stamp">STAGED</span>}
              </div>

              <h2 className="console-hero-title" data-testid="console-focused-title">
                {focusedGame.name.toUpperCase()}
              </h2>
              <p className="console-hero-desc">{focusedGame.tagline}</p>

              <div className="console-hero-controls-strip">
                <span className="console-strip-label">DEFAULT PHONE MAPPING:</span>
                {activeSlots.length > 0 ? (
                  activeSlots.slice(0, 5).map((slot) => (
                    <span key={slot.slotId} className="console-control-chip">
                      <strong>{slot.badge}</strong> {getActionDisplay(focusedGame.controllerProfile, slot.defaultAction).short}
                    </span>
                  ))
                ) : (
                  <span className="console-control-chip">
                    <strong>TOUCH</strong> GLASS PARTY PAD + HAPTICS
                  </span>
                )}
              </div>

              <div className="console-hero-actions">
                <button
                  type="button"
                  className="pa-btn pa-btn-ceramic pa-btn-lg"
                  disabled={!room || projectedSeatedCount === 0}
                  onClick={() => onLaunchGame(focusedGame.id)}
                  data-testid="console-launch-btn"
                >
                  {projectedSeatedCount === 0
                    ? 'PAIR PHONE OR +BOT TO LAUNCH'
                    : `▶ LAUNCH ${focusedGame.name.toUpperCase()} (${projectedSeatedCount}/${focusedGame.maxPlayers})`}
                </button>
                <button
                  type="button"
                  className="pa-btn pa-btn-aqua"
                  disabled={!room}
                  onClick={() => onStageGame(focusedGame.id)}
                  data-testid="console-stage-slots-btn"
                >
                  ⊞ {isAlreadyStaged ? 'OPEN SLOTS & BENCH' : 'STAGE TO SLOTS →'}
                </button>
                <button
                  type="button"
                  className="pa-btn pa-btn-glass"
                  disabled={!room || (room.players.filter((p) => p.seated).length >= room.maxPlayers)}
                  onClick={() => onAddBotSlot()}
                  data-testid="console-quick-bot-btn"
                >
                  + AI BOT
                </button>
              </div>
              <div className="console-remote-hint">
                PHONE REMOTE: D-PAD ←/→ BROWSE • ↑/↓ CATEGORY • ✕ STAGE/LAUNCH • △ SLOTS • □ CONTROLS
              </div>
            </div>

            <div className="console-hero-right">
              <div className="console-hero-map-box">
                <ModeTacticalMap
                  gameId={focusedGame.id}
                  maxPlayers={focusedGame.maxPlayers}
                  accentColor={focusedGame.accentColor}
                />
              </div>

              {room?.qrDataUrl && room.joinUrl ? (
                <div className="console-corner-qr" data-testid="console-corner-qr">
                  <img src={room.qrDataUrl} alt={`Scan to join room ${room.roomCode}`} data-testid="qr-code-image" />
                  <div className="console-corner-qr-meta">
                    <div className="pa-kicker">JOIN ANYTIME</div>
                    <strong data-testid="room-code-display">{room.roomCode}</strong>
                    <span data-testid="join-url-text">{room.joinUrl}</span>
                    <button
                      type="button"
                      className="pa-btn pa-btn-glass pa-btn-xs"
                      onClick={onCopyUrl}
                    >
                      {copiedUrl ? 'COPIED ✓' : 'COPY URL'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="warning-banner" data-testid="no-lan-warning">
                  No reachable LAN IP detected. Check Settings tab.
                </div>
              )}
            </div>
          </section>

          <section className="console-ribbon-section" aria-label="Game Library Carousel">
            <div className="console-ribbon-bar">
              <div className="pa-kicker">XMB GAME LIBRARY // {filteredGames.length} TITLES</div>
              <div className="pa-filter-dock">
                {CATEGORY_TABS.map((cat) => {
                  const active = consoleState.category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      className={`pa-filter-btn ${active ? 'active' : ''}`}
                      onClick={() => onSetCategory(cat.id)}
                    >
                      <span className="pa-filter-label">{cat.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="console-carousel-track" data-testid="console-carousel">
              {filteredGames.map((game) => {
                const isFocused = consoleState.focusedGameId === game.id;
                const isStaged = room?.gameId === game.id;
                return (
                  <TiltedCard
                    key={game.id}
                    maxTilt={4}
                    glareColor={`${game.accentColor}26`}
                    className={`console-tile ${isFocused ? 'focused' : ''} ${isStaged ? 'staged' : ''}`}
                    style={{ '--card-accent': game.accentColor } as React.CSSProperties}
                    data-testid={`game-card-${game.id}`}
                    onClick={() => onFocusGame(game.id)}
                    onDoubleClick={() => onLaunchGame(game.id)}
                  >
                    {isFocused && (
                      <BorderBeam colorFrom={game.accentColor} colorTo="#22D3EE" durationSec={4.5} />
                    )}
                    <div className="console-tile-top">
                      <span className="pa-genre-tag">{modeMeta[game.id].genreTag}</span>
                      <span className="pa-hz-pill">{game.maxPlayers}P</span>
                    </div>
                    <div className="console-tile-map">
                      <ModeTacticalMap
                        gameId={game.id}
                        maxPlayers={game.maxPlayers}
                        accentColor={game.accentColor}
                      />
                      {isStaged && <span className="pa-active-stamp">STAGED</span>}
                    </div>
                    <div className="console-tile-name">{game.name}</div>
                    <div className="console-tile-badge">{game.tickRate}HZ • {game.modeKind.toUpperCase()}</div>
                  </TiltedCard>
                );
              })}
            </div>
          </section>
        </div>
      ) : consoleState.screen === 'slots' && room ? (
        <ConsoleSlotAssigner
          room={room}
          onAddBotSlot={(slotIdx) => onAddBotSlot(slotIdx)}
          onRemoveSlot={onRemoveSlot}
          onTransferLeader={onTransferLeader}
          onBenchPlayer={onBenchPlayer}
          onLaunchGame={() => onLaunchGame(room.gameId)}
          onBackToLibrary={() => onSetScreen('library')}
        />
      ) : consoleState.screen === 'controls' ? (
        <section className="console-controls-stage" data-testid="console-controls-view">
          <div className="console-slots-header">
            <div>
              <div className="pa-kicker">PER-GAME MAPPING INSPECTOR // {focusedGame.name.toUpperCase()}</div>
              <h2 className="pa-roster-title">
                BUILT-IN PRESETS &amp; LIVE PLAYER BINDINGS
              </h2>
            </div>
            <button type="button" className="pa-btn pa-btn-glass" onClick={() => onSetScreen('library')}>
              ← BACK TO LIBRARY
            </button>
          </div>

          <div className="console-controls-grid">
            <div className="pa-glass-panel console-panel-pad">
              <div className="console-section-sub">PRESET TEMPLATES FOR {focusedGame.name.toUpperCase()}</div>
              <div className="console-presets-list">
                {presets.map((preset) => (
                  <div key={preset.id} className="console-preset-card">
                    <strong>{preset.name}</strong>
                    <span>{preset.description}</span>
                    {activeSlots.length > 0 && (
                      <div className="console-preset-chips">
                        {activeSlots.map((slot) => (
                          <span key={slot.slotId} className="console-control-chip">
                            <strong>{slot.badge}</strong>{' '}
                            {getActionDisplay(
                              focusedGame.controllerProfile,
                              preset.bindings[slot.slotId] ?? slot.defaultAction
                            ).short}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="pa-glass-panel console-panel-pad">
              <div className="console-section-sub">PAIRED CONTROLLERS MAPPING STATUS</div>
              <div className="console-player-maps">
                {(room?.players ?? []).length === 0 ? (
                  <div className="console-bench-empty">Pair phones via QR to inspect player bindings.</div>
                ) : (
                  (room?.players ?? []).map((p) => (
                    <div key={p.id} className="console-bench-card" style={{ borderColor: `${p.colorHex}55` }}>
                      <div className="console-bench-row">
                        <span className="mini-dot" style={{ backgroundColor: p.colorHex }} />
                        <strong>{p.name}</strong>
                        <span className="console-bench-tag">
                          {p.seated ? `SEAT ${(p.activeSlotIndex ?? p.slotIndex) + 1}` : 'BENCH'}
                        </span>
                      </div>
                      <div className="console-slot-map-badge">
                        {p.mappingPreset
                          ? `${p.mappingPreset}: ${p.mappingSummary ?? ''}`
                          : 'Default phone layout (edit in Controls tab on phone)'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="console-controls-stage" data-testid="console-settings-view">
          <div className="console-slots-header">
            <div>
              <div className="pa-kicker">SYSTEM SETTINGS // NETWORK, TLS GYRO &amp; COUCH POLICY</div>
              <h2 className="pa-roster-title">CONSOLE HARDWARE &amp; CONNECTION</h2>
            </div>
            <button type="button" className="pa-btn pa-btn-glass" onClick={() => onSetScreen('library')}>
              ← BACK TO LIBRARY
            </button>
          </div>

          <div className="console-controls-grid">
            <div className="pa-glass-panel console-panel-pad">
              <div className="pa-net-head">
                <label htmlFor="console-iface-select">HOST WI-FI ADAPTER</label>
                <button type="button" className="pa-btn pa-btn-glass pa-btn-xs" onClick={onRefreshIps}>
                  REFRESH
                </button>
              </div>
              <select
                id="console-iface-select"
                className="pa-select"
                value={room?.selectedHostIp ?? ''}
                onChange={(e) => {
                  if (e.target.value) onSelectIp(e.target.value);
                }}
              >
                {interfaces.length === 0 && <option value="">No LAN interface found</option>}
                {interfaces.map((iface) => (
                  <option key={`${iface.name}-${iface.address}`} value={iface.address}>
                    {iface.name} — {iface.address}
                    {iface.recommended ? ' (Recommended)' : iface.reason ? ` (${iface.reason})` : ''}
                  </option>
                ))}
              </select>

              <div className="pa-net-manual-row" style={{ marginTop: 10 }}>
                <input
                  type="text"
                  className="pa-input"
                  placeholder="Manual IP (e.g. 192.168.1.10)"
                  value={customIp}
                  onChange={(e) => onCustomIpChange(e.target.value)}
                />
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  onClick={() => {
                    if (customIp.trim()) onSelectIp(customIp.trim());
                  }}
                >
                  USE IP
                </button>
              </div>

              {tlsStatus?.httpsEnabled && (
                <div className="pa-tls-box" style={{ marginTop: 14 }}>
                  <div className="pa-tls-row">
                    <span className={`pa-tls-badge ${room?.protocol === 'http' ? 'http' : ''}`}>
                      {room?.protocol === 'https'
                        ? `HTTPS • GYRO READY (:${tlsStatus.httpsPort})`
                        : `HTTP • FAST HTTP (:${tlsStatus.httpPort})`}
                    </span>
                    <div className="pa-tls-actions">
                      <button
                        type="button"
                        className="pa-btn pa-btn-glass pa-btn-xs"
                        onClick={() => onSetProtocol(room?.protocol === 'https' ? 'http' : 'https')}
                      >
                        {room?.protocol === 'https' ? 'USE HTTP' : 'USE HTTPS'}
                      </button>
                      <button
                        type="button"
                        className="pa-btn pa-btn-glass pa-btn-xs"
                        onClick={onToggleTrustQr}
                      >
                        {showTrustQr ? 'HIDE CERT' : 'CERT QR'}
                      </button>
                    </div>
                  </div>
                  {showTrustQr && trustQrData && (
                    <div className="pa-tls-qr-card">
                      <img src={trustQrData.qrDataUrl} alt="Local CA certificate QR" />
                      <div className="pa-tls-meta">
                        Scan on iOS/Android for trusted HTTPS Gyro: <strong>{trustQrData.trustUrl}</strong>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="pa-glass-panel console-panel-pad">
              <div className="console-section-sub">COUCH REMOTE &amp; LEADER AUTHORITY</div>
              <p className="console-bench-desc">
                In P1 Leader mode, Slot 1 controls menu navigation and game launching so large party crowds do not accidentally exit matches. Every paired phone can still manage its own slot and controller mapping.
              </p>
              <div className="console-hero-actions">
                <button
                  type="button"
                  className={`pa-btn ${consoleState.remotePolicy === 'leader' ? 'pa-btn-ceramic' : 'pa-btn-glass'}`}
                  onClick={() => onSetPolicy('leader')}
                >
                  P1 LEADER LOCKED
                </button>
                <button
                  type="button"
                  className={`pa-btn ${consoleState.remotePolicy === 'open' ? 'pa-btn-aqua' : 'pa-btn-glass'}`}
                  onClick={() => onSetPolicy('open')}
                >
                  OPEN COUCH (ALL PHONES)
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

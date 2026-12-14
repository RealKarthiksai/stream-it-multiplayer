import { useCallback, useState, type ReactNode } from 'react';
import type { NetworkInterfaceInfo, RoomPublicState, TransportProtocol } from '../../../../shared/types/index.js';
import { BorderBeam } from '../../../shared/ui/ViralPrimitives.js';
import { connectionStateFromProbes } from '../../../relay/src/signaling.js';
import type { TlsStatus } from '../hooks/useHostSocket.js';
import { ConnectionDoctor } from './ConnectionDoctor.js';

interface LobbyPanelProps {
  room: RoomPublicState | null;
  maxPlayers: number;
  socketConnected: boolean;
  interfaces: NetworkInterfaceInfo[];
  tlsStatus: TlsStatus | null;
  fetchNetworkInterfaces: (forceRefresh?: boolean) => Promise<void>;
  handleSelectIp: (ip: string) => void;
  handleSetProtocol: (protocol: TransportProtocol) => void;
  /** Launch controls for external PC games; null when none are set up. */
  libraryLauncher?: ReactNode;
}

/** Left lobby panel: room code, join QR, LAN adapter picker and HTTPS toggle. */
export function LobbyPanel({
  room,
  maxPlayers,
  socketConnected,
  interfaces,
  tlsStatus,
  fetchNetworkInterfaces,
  handleSelectIp,
  handleSetProtocol,
  libraryLauncher,
}: LobbyPanelProps) {
  const [customIp, setCustomIp] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleCopyUrl = useCallback(async () => {
    if (!room?.joinUrl) return;
    try {
      await navigator.clipboard.writeText(room.joinUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure context
    }
  }, [room?.joinUrl]);

  const connectionDoctorState = connectionStateFromProbes({
    checking: !socketConnected,
    directAvailable: socketConnected && Boolean(room?.joinUrl),
    relayAvailable: false,
  });

  return (
    <section className="pa-glass-panel qr-panel" aria-label="Room QR Code and Network Setup">
      <ConnectionDoctor state={connectionDoctorState} />
      <div className="pa-room-head">
        <div>
          <div className="pa-room-sub">
            {room?.gameName?.toUpperCase() ?? 'ARENA'} // {maxPlayers} PLAYER CAPACITY
          </div>
          <div className="pa-room-code" data-testid="room-code-display">
            {room?.roomCode ?? '------'}
          </div>
        </div>
        <button
          type="button"
          className="pa-btn pa-btn-glass"
          disabled={!room?.joinUrl}
          onClick={() => void handleCopyUrl()}
        >
          {copiedUrl ? 'COPIED ✓' : 'COPY URL'}
        </button>
      </div>

      {room?.qrDataUrl && room.joinUrl ? (
        <div className="pa-qr-ticket">
          <BorderBeam colorFrom="#22D3EE" colorTo="#FF5C35" durationSec={6} />
          <div className="pa-ticket-top">
            <span className="pa-ticket-title">PHONE CONTROLLER PASS</span>
            <span className="pa-ticket-tag">SCAN CAMERA</span>
          </div>
          <div className="pa-qr-img-box">
            <img
              src={room.qrDataUrl}
              alt={`QR code to join room ${room.roomCode}`}
              data-testid="qr-code-image"
            />
          </div>
          <div className="pa-join-url" data-testid="join-url-text">
            {room.joinUrl}
          </div>
        </div>
      ) : (
        <div className="warning-banner" data-testid="no-lan-warning">
          <strong>No reachable Wi-Fi/LAN IPv4 address detected.</strong>
          <br />
          Connect to Wi-Fi or hotspot and pick your adapter below.
        </div>
      )}

      <div className="pa-network-box">
        <div className="pa-net-head">
          <label htmlFor="iface-select">HOST WI-FI ADAPTER</label>
          <button
            type="button"
            className="pa-btn pa-btn-glass pa-btn-xs"
            onClick={() => void fetchNetworkInterfaces(true)}
          >
            REFRESH
          </button>
        </div>

        <select
          id="iface-select"
          className="pa-select"
          value={room?.selectedHostIp ?? ''}
          onChange={(e) => {
            if (e.target.value) handleSelectIp(e.target.value);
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

        <div className="pa-net-manual-row">
          <input
            id="manual-lan-ip"
            name="manualLanIp"
            type="text"
            className="pa-input"
            placeholder="Manual IP (e.g. 192.168.1.10)"
            value={customIp}
            onChange={(e) => setCustomIp(e.target.value)}
          />
          <button
            type="button"
            className="pa-btn pa-btn-glass pa-btn-xs"
            onClick={() => {
              if (customIp.trim()) handleSelectIp(customIp.trim());
            }}
          >
            USE IP
          </button>
        </div>
      </div>

      {tlsStatus?.httpsEnabled && (
        <div className="pa-tls-box" data-testid="host-tls-panel">
          <div className="pa-tls-row">
            <span
              className={`pa-tls-badge ${room?.protocol === 'http' ? 'http' : ''}`}
              data-testid="host-protocol-badge"
            >
              {room?.protocol === 'https'
                ? `HTTPS • GYRO READY (:${tlsStatus.httpsPort})`
                : `HTTP • NO CERT PROMPT (:${tlsStatus.httpPort})`}
            </span>
            <div className="pa-tls-actions">
              <button
                type="button"
                className="pa-btn pa-btn-glass pa-btn-xs"
                onClick={() =>
                  handleSetProtocol(room?.protocol === 'https' ? 'http' : 'https')
                }
                data-testid="toggle-protocol-btn"
              >
                {room?.protocol === 'https' ? 'USE HTTP' : 'USE HTTPS'}
              </button>
            </div>
          </div>
        </div>
      )}

      {libraryLauncher}

      <details className="pa-troubleshoot">
        <summary>Phone connection guide</summary>
        <ul>
          <li>Ensure phone &amp; laptop share the same Wi-Fi (disable VPN / mobile data).</li>
          <li>Pick your Wi-Fi IPv4 adapter above if a virtual adapter appears.</li>
          <li>Offline LAN uses HTTP and does not require a public HTTPS certificate.</li>
          <li>
            Allow TCP ports {room?.httpPort ?? window.location.port ?? '3000'}
            {tlsStatus?.httpsPort ? ` & ${tlsStatus.httpsPort}` : ''} in Windows Firewall.
          </li>
        </ul>
      </details>
    </section>
  );
}

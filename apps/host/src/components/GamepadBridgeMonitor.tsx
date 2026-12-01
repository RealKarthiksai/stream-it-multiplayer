import type { GamepadBridgeSnapshotState } from '../../../../shared/types/index.js';

interface GamepadBridgeMonitorProps {
  gamepad: GamepadBridgeSnapshotState | undefined;
}

const PAD_BUTTONS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'START', 'BACK'] as const;

export function GamepadBridgeMonitor({ gamepad }: GamepadBridgeMonitorProps) {
  const status = gamepad?.driverStatus ?? 'monitor-only';
  const platform = gamepad?.platform ?? 'win32';
  const slots = gamepad?.slots ?? [];
  const headerTitle =
    platform === 'linux'
      ? 'LINUX /dev/uinput VIRTUAL CONTROLLER BRIDGE'
      : platform === 'darwin'
        ? 'MACOS MONITOR BRIDGE (APPLE DRIVERKIT LIMIT)'
        : 'WINDOWS VIRTUAL XBOX 360 / FIGHTSTICK BRIDGE';
  const setupCommand =
    platform === 'linux'
      ? 'pip install evdev'
      : platform === 'darwin'
        ? 'MONITOR ONLY'
        : 'pip install vgamepad';

  return (
    <div className="gamepad-monitor-stage" data-testid="gamepad-bridge-monitor">
      <div className="gamepad-driver-banner" data-status={status}>
        <div>
          <div className="gp-banner-kicker">
            {headerTitle} // {status === 'ready' ? 'DRIVER ACTIVE' : 'LIVE MONITOR MODE'}
          </div>
          <p className="gp-banner-msg">
            {gamepad?.driverMessage ??
              'Phones stream low-latency virtual gamepad inputs over LAN. Install ViGEmBus v1.22.0 + `pip install vgamepad` (Windows) or enable `/dev/uinput` + `pip install evdev` (Linux).'}
          </p>
        </div>
        <div className="gp-setup-code">{setupCommand}</div>
      </div>

      <div className="gamepad-slots-grid">
        {slots.length === 0 ? (
          <div className="gp-empty-note">
            Scan the QR Pass on smartphones to register Virtual Xbox Controller slots (P1–P8).
          </div>
        ) : (
          slots.map((slot) => (
            <article
              key={slot.playerId}
              className="gp-slot-card"
              style={{ borderColor: slot.colorHex }}
            >
              <div className="gp-slot-head">
                <span className="gp-slot-num" style={{ backgroundColor: slot.colorHex }}>
                  XBOX P{slot.slotIndex + 1}
                </span>
                <span className="gp-slot-name">{slot.name}</span>
                <span className={`gp-conn ${slot.connected ? 'on' : 'off'}`}>
                  {slot.connected ? 'LINKED' : 'MIA'}
                </span>
              </div>

              <div className="gp-telemetry-row">
                <div className="gp-stick-scope" aria-label="Left stick vector">
                  <div
                    className="gp-stick-dot"
                    style={{
                      backgroundColor: slot.colorHex,
                      transform: `translate(${slot.lx * 24}px, ${slot.ly * 24}px)`,
                    }}
                  />
                </div>

                <div className="gp-buttons-matrix">
                  {PAD_BUTTONS.map((btn) => (
                    <span
                      key={btn}
                      className={`gp-btn-pill ${slot.buttons[btn] ? 'pressed' : ''}`}
                    >
                      {btn}
                    </span>
                  ))}
                </div>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}

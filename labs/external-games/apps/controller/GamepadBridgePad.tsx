import { useCallback, useRef, useState } from 'react';
import { triggerTactile } from '../../../../apps/controller/src/utils/tactile.js';
import { VirtualJoystick } from '../../../../apps/controller/src/components/VirtualJoystick.js';

interface GamepadBridgePadProps {
  accentColor: string;
  disabled: boolean;
  onPadStateChange: (
    lx: number,
    ly: number,
    buttons: Record<string, boolean>
  ) => void;
}

export function GamepadBridgePad({
  accentColor,
  disabled,
  onPadStateChange,
}: GamepadBridgePadProps) {
  const [fightStickMode, setFightStickMode] = useState(false);
  const stickRef = useRef<{ lx: number; ly: number }>({ lx: 0, ly: 0 });
  const buttonsRef = useRef<Record<string, boolean>>({});
  const [activeBtns, setActiveBtns] = useState<Record<string, boolean>>({});

  const emitState = useCallback(() => {
    onPadStateChange(stickRef.current.lx, stickRef.current.ly, { ...buttonsRef.current });
  }, [onPadStateChange]);

  const handleVectorChange = useCallback(
    (dx: number, dy: number) => {
      stickRef.current = { lx: dx, ly: dy };
      emitState();
    },
    [emitState]
  );

  const setBtn = useCallback(
    (name: string, pressed: boolean) => {
      if (buttonsRef.current[name] === pressed) return;
      buttonsRef.current = { ...buttonsRef.current, [name]: pressed };
      setActiveBtns(buttonsRef.current);
      emitState();
      if (pressed) {
        triggerTactile('light');
      }
    },
    [emitState]
  );

  const renderBtn = (key: string, label: string, sub?: string, cls = '') => (
    <button
      key={key}
      type="button"
      className={`gp-pad-btn ${cls} ${activeBtns[key] ? 'active' : ''}`}
      disabled={disabled}
      onPointerDown={(e) => {
        e.preventDefault();
        setBtn(key, true);
      }}
      onPointerUp={() => setBtn(key, false)}
      onPointerCancel={() => setBtn(key, false)}
      onPointerLeave={() => setBtn(key, false)}
    >
      <strong>{label}</strong>
      {sub && <span>{sub}</span>}
    </button>
  );

  return (
    <div className="kombat-pad-shell" data-testid="pc-gamepad-pad">
      <div className="kombat-telemetry-strip">
        <div className="gp-shoulder-row">
          {renderBtn('LT', 'LT')}
          {renderBtn('LB', 'LB')}
          {renderBtn('BACK', 'BACK')}
          {renderBtn('START', 'START')}
          {renderBtn('RB', 'RB')}
          {renderBtn('RT', 'RT')}
        </div>
        <button
          type="button"
          className="ctrl-btn ctrl-btn-compact km-mode-toggle"
          onClick={() => setFightStickMode((prev) => !prev)}
        >
          {fightStickMode ? 'FIGHTSTICK' : 'XBOX PAD'}
        </button>
      </div>

      <VirtualJoystick accentColor={accentColor} disabled={disabled} onVectorChange={handleVectorChange} />

      {fightStickMode ? (
        <div className="kombat-btn-deck pro">
          {renderBtn('X', 'X', 'LP', 'km-btn-strike')}
          {renderBtn('Y', 'Y', 'HP', 'km-btn-heavy')}
          {renderBtn('RB', 'RB', 'BLK', 'km-btn-block')}
          {renderBtn('A', 'A', 'LK', 'km-btn-special')}
          {renderBtn('B', 'B', 'HK', 'km-btn-throw')}
          {renderBtn('RT', 'RT', 'EX', 'km-btn-super ready')}
        </div>
      ) : (
        <div className="xbox-face-grid">
          {renderBtn('Y', 'Y', undefined, 'xbox-y')}
          {renderBtn('X', 'X', undefined, 'xbox-x')}
          {renderBtn('B', 'B', undefined, 'xbox-b')}
          {renderBtn('A', 'A', undefined, 'xbox-a')}
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import './doodle-cursor.css';

export type DoodleCursorVariant =
  | 'default'
  | 'pointer'
  | 'text'
  | 'disabled'
  | 'arena';

interface ClickBurst {
  id: number;
  x: number;
  y: number;
  color: string;
}

const BURST_COLORS = ['#22D3EE', '#FF5C35', '#818CF8', '#FFFFFF'];

function detectCursorVariant(target: EventTarget | null): DoodleCursorVariant {
  if (!(target instanceof Element)) return 'default';

  const disabledEl = target.closest(
    'button:disabled, input:disabled, select:disabled, [aria-disabled="true"], .btn:disabled, .ctrl-btn:disabled, .pa-btn:disabled'
  );
  if (disabledEl) return 'disabled';

  if (target.closest('input:not([type="button"]):not([type="submit"]), textarea')) {
    return 'text';
  }

  if (
    target.closest(
      'button, a, select, summary, [role="button"], label[for], .player-slot.filled, .joystick-zone, .pa-mode-card, .vp-tilted-card'
    )
  ) {
    return 'pointer';
  }

  if (target.closest('.arena-canvas-frame, .pa-sim-viewport')) {
    return 'arena';
  }

  return 'default';
}

export function DoodleCursor() {
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const posRef = useRef<{ x: number; y: number }>({ x: -120, y: -120 });
  const rafRef = useRef<number | null>(null);
  const burstIdRef = useRef(0);

  const [visible, setVisible] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia?.('(pointer: fine)').matches ?? true
      : true
  );
  const [variant, setVariant] = useState<DoodleCursorVariant>('default');
  const [pressed, setPressed] = useState(false);
  const [bursts, setBursts] = useState<ClickBurst[]>([]);

  useEffect(() => {
    const syncPosition = () => {
      rafRef.current = null;
      if (cursorRef.current) {
        const { x, y } = posRef.current;
        cursorRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    };

    const schedulePosition = (x: number, y: number) => {
      posRef.current = { x, y };
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(syncPosition);
      }
    };

    const spawnBurst = (x: number, y: number) => {
      const id = ++burstIdRef.current;
      const color = BURST_COLORS[id % BURST_COLORS.length]!;
      setBursts((prev) => [...prev.slice(-6), { id, x, y, color }]);
      window.setTimeout(() => {
        setBursts((prev) => prev.filter((item) => item.id !== id));
      }, 380);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        setVisible(false);
        return;
      }
      setVisible(true);
      schedulePosition(e.clientX, e.clientY);
      const next = detectCursorVariant(e.target);
      setVariant((prev) => (prev === next ? prev : next));
    };

    const onPointerDown = (e: PointerEvent) => {
      spawnBurst(e.clientX, e.clientY);
      if (e.pointerType === 'touch') {
        setVisible(false);
        return;
      }
      setVisible(true);
      schedulePosition(e.clientX, e.clientY);
      setVariant(detectCursorVariant(e.target));
      setPressed(true);
    };

    const onPointerUp = () => setPressed(false);

    const onMouseLeave = () => {
      setVisible(false);
      setPressed(false);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.removeEventListener('mouseleave', onMouseLeave);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <>
      {bursts.map((burst) => (
        <div
          key={burst.id}
          className="doodle-click-burst"
          style={{ left: burst.x, top: burst.y }}
          aria-hidden="true"
        >
          <svg width="42" height="42" viewBox="0 0 42 42" fill="none">
            <circle cx="21" cy="21" r="14" stroke={burst.color} strokeWidth="2.2" />
            <circle cx="21" cy="21" r="4" fill="#FFFFFF" />
          </svg>
        </div>
      ))}

      {visible && (
        <div
          ref={cursorRef}
          className={`doodle-cursor doodle-cursor--${variant} ${pressed ? 'is-pressed' : ''}`}
          data-testid="doodle-cursor"
          data-cursor-state={pressed ? 'pressed' : variant}
          aria-hidden="true"
        >
          {variant === 'default' && (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path
                d="M3 3 L19 10.5 L11.5 13 L9 20.5 Z"
                fill="#FFFFFF"
                stroke="#090C14"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <circle cx="15" cy="15" r="2.2" fill="#22D3EE" />
            </svg>
          )}

          {variant === 'pointer' && (
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
              <circle cx="14" cy="14" r="10.5" stroke="#22D3EE" strokeWidth="1.8" />
              <circle cx="14" cy="14" r="3" fill="#FF5C35" />
            </svg>
          )}

          {variant === 'text' && (
            <svg width="22" height="28" viewBox="0 0 24 30" fill="none">
              <path
                d="M7 5 H17 M7 25 H17 M12 5 V25"
                stroke="#22D3EE"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          )}

          {variant === 'disabled' && (
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
              <circle cx="14" cy="14" r="9.5" stroke="#FF5C35" strokeWidth="2.2" />
              <path d="M8 8 L20 20" stroke="#FF5C35" strokeWidth="2.2" />
            </svg>
          )}

          {variant === 'arena' && (
            <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
              <circle cx="18" cy="18" r="11" stroke="#22D3EE" strokeWidth="1.8" />
              <path d="M18 3 V10 M18 26 V33 M3 18 H10 M26 18 H33" stroke="#FFFFFF" strokeWidth="2" />
              <circle cx="18" cy="18" r="2.8" fill="#FF5C35" />
            </svg>
          )}
        </div>
      )}
    </>
  );
}

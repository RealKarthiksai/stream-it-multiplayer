import { useEffect, useRef, useState } from 'react';
import type React from 'react';

export function TiltedCard({
  children,
  className = '',
  style,
  maxTilt = 6,
  glareColor = 'rgba(34, 211, 238, 0.14)',
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & {
  maxTilt?: number;
  glareColor?: string;
}) {
  void maxTilt;
  void glareColor;
  return (
    <div
      className={`vp-tilted-card ${className}`}
      style={style}
      {...rest}
    >
      {children}
    </div>
  );
}

export function BorderBeam({
  colorFrom = '#22D3EE',
  colorTo = '#FF5C35',
  durationSec = 6,
}: {
  colorFrom?: string;
  colorTo?: string;
  durationSec?: number;
}) {
  void colorFrom;
  void colorTo;
  void durationSec;
  return null;
}

export function NumberTicker({
  value,
  prefix = '',
}: {
  value: number;
  prefix?: string;
}) {
  const [display, setDisplay] = useState(value);
  const currentRef = useRef(value);

  useEffect(() => {
    const startVal = currentRef.current;
    const delta = value - startVal;
    if (delta === 0) return;

    let rafId = 0;
    const t0 = performance.now();
    const duration = 360;

    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = Math.round(startVal + delta * eased);
      currentRef.current = val;
      setDisplay(val);
      if (p < 1) rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return (
    <>
      {prefix}
      {display.toLocaleString('en-US')}
    </>
  );
}

export function AnimatedConnectBeam() {
  return (
    <div className="vp-connect-beam-row" aria-label="Host screen, QR pairing, and multi-phone gameplay">
      <div className="vp-beam-node">
        <div className="vp-node-icon aqua">
          <svg width="24" height="22" viewBox="0 0 28 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="24" height="16" rx="3" stroke="var(--pocket-blue)" strokeWidth="2.2" fill="var(--pocket-paper)" />
            <path d="M9 22 H19 M14 18 V22" stroke="var(--pocket-ink)" strokeWidth="2.2" />
          </svg>
        </div>
        <span>1. HOST DISPLAY</span>
      </div>

      <svg className="vp-beam-svg" viewBox="0 0 72 20" fill="none" aria-hidden="true">
          <path d="M2 10 H70" stroke="var(--pocket-line)" strokeWidth="2" strokeLinecap="round" />
        <path
          className="vp-beam-pulse"
          d="M2 10 H70"
          stroke="url(#paBeamA)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="paBeamA" x1="0" y1="0" x2="72" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="transparent" />
            <stop offset="50%" stopColor="var(--pocket-mint)" />
            <stop offset="100%" stopColor="var(--pocket-blue)" />
          </linearGradient>
        </defs>
      </svg>

      <div className="vp-beam-node">
        <div className="vp-node-icon indigo">
          <svg width="22" height="24" viewBox="0 0 24 26" fill="none" aria-hidden="true">
            <rect x="5" y="2" width="14" height="22" rx="3" stroke="var(--pocket-lavender)" strokeWidth="2.2" fill="var(--pocket-paper)" />
            <rect x="8.5" y="6.5" width="7" height="7" stroke="var(--pocket-mint)" strokeWidth="1.5" />
            <line x1="7" y1="10" x2="17" y2="10" stroke="var(--pocket-blue)" strokeWidth="1.6" />
          </svg>
        </div>
        <span>2. QR CONNECT</span>
      </div>

      <svg className="vp-beam-svg" viewBox="0 0 72 20" fill="none" aria-hidden="true">
          <path d="M2 10 H70" stroke="var(--pocket-line)" strokeWidth="2" strokeLinecap="round" />
        <path
          className="vp-beam-pulse delay"
          d="M2 10 H70"
          stroke="url(#paBeamB)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="paBeamB" x1="0" y1="0" x2="72" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="transparent" />
            <stop offset="50%" stopColor="var(--pocket-blue)" />
            <stop offset="100%" stopColor="var(--pocket-red)" />
          </linearGradient>
        </defs>
      </svg>

      <div className="vp-beam-node">
        <div className="vp-node-icon tangerine">
          <svg width="24" height="24" viewBox="0 0 26 26" fill="none" aria-hidden="true">
            <circle cx="13" cy="13" r="9.5" stroke="var(--pocket-red)" strokeWidth="2" />
            <path d="M13 2 V8 M13 18 V24 M2 13 H8 M18 13 H24" stroke="var(--pocket-ink)" strokeWidth="2" />
            <circle cx="13" cy="13" r="3" fill="var(--pocket-red)" />
          </svg>
        </div>
        <span>3. PLAY 2–16P</span>
      </div>
    </div>
  );
}

export function InlineAccent({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

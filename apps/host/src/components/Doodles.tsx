export function PlayBitDpadLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="pb-logo-icon"
    >
      <defs>
        <linearGradient id="pbLogoGrad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF8533" />
          <stop offset="100%" stopColor="#E65100" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="9" fill="url(#pbLogoGrad)" stroke="#181716" strokeWidth="1.6" />
      <path
        d="M15 9.5H21V15H26.5V21H21V26.5H15V21H9.5V15H15V9.5Z"
        fill="#F4EDE5"
      />
    </svg>
  );
}

export function HardwareVents({ className = '' }: { className?: string }) {
  return (
    <div className={`pb-vents ${className}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

export function SpeakerMatrix({
  rows = 5,
  cols = 5,
  className = '',
}: {
  rows?: number;
  cols?: number;
  className?: string;
}) {
  const dots = Array.from({ length: rows * cols }, (_, i) => i);
  return (
    <div
      className={`pb-speaker-matrix ${className}`}
      style={{ gridTemplateColumns: `repeat(${cols}, 4px)` }}
      aria-hidden="true"
    >
      {dots.map((i) => (
        <span key={i} />
      ))}
    </div>
  );
}

export function SketchSquiggle({
  width = 160,
  color = '#FF6400',
  className = '',
}: {
  width?: number;
  color?: string;
  className?: string;
}) {
  return (
    <svg
      width={width}
      height="12"
      viewBox="0 0 200 16"
      fill="none"
      aria-hidden="true"
      className={`hybrid-svg ${className}`}
    >
      <path
        d="M3 10 Q15 3 27 10 T51 10 T75 10 T99 10 T123 10 T147 10 T171 10 T197 9"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        className="hybrid-draw-path"
      />
    </svg>
  );
}

export function SketchSparkles({ className = '' }: { className?: string }) {
  return (
    <svg
      width="30"
      height="30"
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`hybrid-svg hybrid-float ${className}`}
    >
      <path
        d="M16 4 Q17 15 28 16 Q17 17 16 28 Q15 17 4 16 Q15 15 16 4 Z"
        fill="#FFE14D"
        stroke="#181716"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M36 24 Q37 31 44 32 Q37 33 36 40 Q35 33 28 32 Q35 31 36 24 Z"
        fill="#FF6400"
        stroke="#181716"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SketchCurvedArrow({ className = '' }: { className?: string }) {
  return (
    <svg
      width="46"
      height="30"
      viewBox="0 0 90 56"
      fill="none"
      aria-hidden="true"
      className={`hybrid-svg hybrid-float ${className}`}
    >
      <path
        d="M6 12 C28 4, 52 10, 68 38"
        stroke="#FF6400"
        strokeWidth="3.2"
        strokeLinecap="round"
        className="hybrid-draw-path"
      />
      <path
        d="M54 33 L70 40 L74 23"
        stroke="#FF6400"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PixelGameThumbnail({
  maxPlayers,
  accentColor,
}: {
  maxPlayers: number;
  accentColor: string;
}) {
  const dots = Array.from({ length: maxPlayers }, (_, i) => i);
  const cols = maxPlayers <= 2 ? 2 : maxPlayers <= 4 ? 2 : 4;
  return (
    <div
      className="pb-mini-screen"
      style={{ borderColor: accentColor === '#1C1C1C' ? '#FF6400' : accentColor }}
    >
      <div className="pb-mini-screen-hud">
        <span>MODE // {String(maxPlayers).padStart(2, '0')}P</span>
        <span className="pb-mini-hearts">♥♥♥</span>
      </div>
      <div
        className="pb-mini-screen-grid"
        style={{ gridTemplateColumns: `repeat(${cols}, auto)` }}
        aria-hidden="true"
      >
        {dots.map((idx) => (
          <span
            key={idx}
            className="pb-mini-pixel-node"
            style={{
              backgroundColor: idx % 2 === 0 ? '#FF6400' : '#FFE14D',
              boxShadow:
                idx % 2 === 0
                  ? '0 0 8px rgba(255, 100, 0, 0.55)'
                  : '0 0 6px rgba(255, 225, 77, 0.45)',
            }}
          />
        ))}
      </div>
      <div className="pb-mini-screen-floor" />
    </div>
  );
}

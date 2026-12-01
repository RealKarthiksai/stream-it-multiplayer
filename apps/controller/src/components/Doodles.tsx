export function PlayBitDpadLogo({ size = 24 }: { size?: number }) {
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
        <linearGradient id="ctrlLogoGrad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF8533" />
          <stop offset="100%" stopColor="#E65100" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="9" fill="url(#ctrlLogoGrad)" stroke="#181716" strokeWidth="1.6" />
      <path d="M15 9.5H21V15H26.5V21H21V26.5H15V21H9.5V15H15V9.5Z" fill="#F4EDE5" />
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
  rows = 4,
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
  width = 130,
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
      height="11"
      viewBox="0 0 180 14"
      fill="none"
      aria-hidden="true"
      className={`hybrid-svg ${className}`}
    >
      <path
        d="M3 9 Q14 3 25 9 T47 9 T69 9 T91 9 T113 9 T135 9 T157 9 T177 8"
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
      width="26"
      height="26"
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

export function DoodleJoystickArrows({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 288 288"
      fill="none"
      aria-hidden="true"
      className={`doodle-stick-arrows ${active ? 'active' : ''}`}
    >
      <path d="M144 8 L137 18 M144 8 L151 18" stroke="#FF6400" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M144 280 L137 270 M144 280 L151 270" stroke="#FF6400" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M8 144 L18 137 M8 144 L18 151" stroke="#FF6400" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M280 144 L270 137 M280 144 L270 151" stroke="#FF6400" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function DoodleBurst({
  color = '#EBB8AE',
  size = 24,
  className = '',
}: {
  color?: string;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`doodle-svg doodle-boil ${className}`}
    >
      <path
        d="M32 6 L37 23 L56 20 L42 32 L54 46 L37 41 L31 58 L26 40 L9 44 L21 32 L10 18 L27 23 Z"
        fill={color}
        stroke="#1E1D1A"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DoodleBolt({
  color = '#EFE4C4',
  size = 20,
  className = '',
}: {
  color?: string;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`doodle-svg doodle-boil-fast ${className}`}
    >
      <path
        d="M27 5 L11 26 H23 L19 43 L37 21 H25 Z"
        fill={color}
        stroke="#1E1D1A"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DoodleSquiggle({
  width = 140,
  color = '#9BB2CB',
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
      className={`doodle-svg ${className}`}
    >
      <path
        d="M3 9 Q14 3 25 9 T47 9 T69 9 T91 9 T113 9 T135 9 T157 9 T177 8"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        className="doodle-draw-path"
      />
    </svg>
  );
}

export function DoodleCrown({ className = '' }: { className?: string }) {
  return (
    <svg
      width="34"
      height="26"
      viewBox="0 0 56 40"
      fill="none"
      aria-hidden="true"
      className={`doodle-svg doodle-boil ${className}`}
    >
      <path
        d="M5 33 L9 10 L21 22 L28 5 L35 22 L47 10 L51 33 Z"
        fill="#FFE14D"
        stroke="#1E1D1A"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <rect x="6" y="32" width="44" height="5" fill="#FF4D88" stroke="#1E1D1A" strokeWidth="2" />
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
      {/* Top sketched arrow */}
      <path d="M144 6 L136 17 M144 6 L152 17" stroke="#5A564D" strokeWidth="2.4" strokeLinecap="round" />
      {/* Bottom sketched arrow */}
      <path d="M144 282 L136 271 M144 282 L152 271" stroke="#5A564D" strokeWidth="2.4" strokeLinecap="round" />
      {/* Left sketched arrow */}
      <path d="M6 144 L17 136 M6 144 L17 152" stroke="#5A564D" strokeWidth="2.4" strokeLinecap="round" />
      {/* Right sketched arrow */}
      <path d="M282 144 L271 136 M282 144 L271 152" stroke="#5A564D" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

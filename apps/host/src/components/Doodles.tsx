export function DoodleBurst({
  color = '#EBB8AE',
  size = 26,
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
      <circle cx="32" cy="32" r="4" fill="#FCF9F2" stroke="#1E1D1A" strokeWidth="1.9" />
    </svg>
  );
}

export function DoodleCurvedArrow({ className = '' }: { className?: string }) {
  return (
    <svg
      width="58"
      height="36"
      viewBox="0 0 90 56"
      fill="none"
      aria-hidden="true"
      className={`doodle-svg doodle-boil ${className}`}
    >
      <path
        d="M6 12 C28 4, 52 10, 68 38"
        stroke="#4D4A42"
        strokeWidth="2.8"
        strokeLinecap="round"
        className="doodle-draw-path"
      />
      <path
        d="M54 33 L70 40 L74 23"
        stroke="#4D4A42"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DoodleSquiggle({
  width = 160,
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
      height="12"
      viewBox="0 0 200 16"
      fill="none"
      aria-hidden="true"
      className={`doodle-svg ${className}`}
    >
      <path
        d="M3 10 Q15 3 27 10 T51 10 T75 10 T99 10 T123 10 T147 10 T171 10 T197 9"
        stroke={color}
        strokeWidth="3.2"
        strokeLinecap="round"
        className="doodle-draw-path"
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

export function DoodleSparkleCluster({ className = '' }: { className?: string }) {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`doodle-svg doodle-boil ${className}`}
    >
      <path
        d="M16 4 Q17 15 28 16 Q17 17 16 28 Q15 17 4 16 Q15 15 16 4 Z"
        fill="#FFE14D"
        stroke="#1E1D1A"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M36 24 Q37 31 44 32 Q37 33 36 40 Q35 33 28 32 Q35 31 36 24 Z"
        fill="#34E87A"
        stroke="#1E1D1A"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}

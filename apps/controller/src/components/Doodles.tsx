export function PrismPulseLogo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="40"
        height="40"
        rx="12"
        fill="#111626"
        stroke="#22D3EE"
        strokeWidth="2.4"
      />
      <circle cx="22" cy="22" r="12" stroke="#818CF8" strokeWidth="2.4" strokeDasharray="18 6" />
      <circle cx="22" cy="22" r="5.5" fill="#FF5C35" />
      <circle cx="22" cy="22" r="2" fill="#FFFFFF" />
    </svg>
  );
}

export function PrismStickArrows({ active }: { active: boolean }) {
  const spokes = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <svg
      viewBox="0 0 288 288"
      fill="none"
      aria-hidden="true"
      className={`doodle-stick-arrows ${active ? 'active' : ''}`}
    >
      <circle
        cx="144"
        cy="144"
        r="134"
        stroke="rgba(34, 211, 238, 0.25)"
        strokeWidth="2"
        strokeDasharray="10 8"
      />
      {spokes.map((deg) => (
        <line
          key={deg}
          x1="144"
          y1="14"
          x2="144"
          y2="34"
          stroke={active ? '#22D3EE' : 'rgba(129, 140, 248, 0.45)'}
          strokeWidth={deg % 90 === 0 ? '3' : '1.6'}
          transform={`rotate(${deg} 144 144)`}
        />
      ))}
    </svg>
  );
}

export const WeaponWheelArrows = PrismStickArrows;

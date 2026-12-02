export function PocketEraLogo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <rect x="5" y="3" width="34" height="38" rx="10" fill="#F6F2E8" stroke="#6D9E88" strokeWidth="2.4" />
      <rect x="10" y="7" width="24" height="15" rx="4" fill="#222B31" />
      <rect x="10" y="25" width="24" height="11" rx="3" fill="#FFFDF5" stroke="#D8D2C6" />
      <circle cx="16" cy="30.5" r="1.6" fill="#6DBA9E" />
      <circle cx="21" cy="30.5" r="1.6" fill="#73ACD1" />
      <circle cx="26" cy="30.5" r="1.6" fill="#E87B78" />
      <circle cx="31" cy="30.5" r="1.6" fill="#F1CB68" />
      <path d="M17 13h10M22 10v6" stroke="#A9DDC6" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

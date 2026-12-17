import { getArenaObstacles } from '../../../../shared/game/layouts.js';
import { getSpawnPoint } from '../../../../shared/game/spawns.js';
import { ARENA_HEIGHT, ARENA_WIDTH, type GameId } from '../../../../shared/types/index.js';

export function PocketEraLogo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <rect x="5" y="3" width="34" height="38" rx="10" fill="#F6F2E8" stroke="#6D9E88" strokeWidth="2" />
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

export function ModeTacticalMap({
  gameId,
  maxPlayers,
  accentColor,
}: {
  gameId: GameId;
  maxPlayers: number;
  accentColor: string;
}) {
  const obstacles = getArenaObstacles(gameId);
  const spawns = Array.from({ length: maxPlayers }, (_, idx) =>
    getSpawnPoint(idx, maxPlayers)
  );

  if (gameId === 'jetpack-rumble') {
    const groundY = ARENA_HEIGHT - 54;
    return (
      <svg
        viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`}
        className="pa-tactical-map"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="jetpackSky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#131A2B" />
            <stop offset="100%" stopColor="#0A0E18" />
          </linearGradient>
        </defs>
        <rect
          x="36"
          y="36"
          width={ARENA_WIDTH - 72}
          height={ARENA_HEIGHT - 72}
          rx="20"
          fill="url(#jetpackSky)"
          stroke="rgba(255, 255, 255, 0.18)"
          strokeWidth="6"
        />
        {/* Side view: a floor plus floating platforms, no top-down ring. */}
        <rect
          x="36"
          y={groundY}
          width={ARENA_WIDTH - 72}
          height={ARENA_HEIGHT - 36 - groundY}
          fill="rgba(109, 186, 158, 0.18)"
          stroke={accentColor}
          strokeWidth="4"
        />
        {obstacles.map((obs, idx) => (
          <rect
            key={idx}
            x={obs.x}
            y={obs.y}
            width={obs.w}
            height={Math.max(10, obs.h)}
            rx="6"
            fill="#1B2236"
            stroke={accentColor}
            strokeWidth="5"
          />
        ))}
        {spawns.map((spawn, idx) => (
          <rect
            key={idx}
            x={spawn.x - 14}
            y={groundY - 34}
            width="28"
            height="26"
            rx="5"
            fill={idx % 2 === 0 ? accentColor : '#FFFFFF'}
            stroke="#090C14"
            strokeWidth="4"
          />
        ))}
      </svg>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`}
      className="pa-tactical-map"
      aria-hidden="true"
    >
      <rect
        x="36"
        y="36"
        width={ARENA_WIDTH - 72}
        height={ARENA_HEIGHT - 72}
        rx="20"
        fill="#0D111D"
        stroke="rgba(255, 255, 255, 0.18)"
        strokeWidth="6"
      />
      <line x1="600" y1="36" x2="600" y2={ARENA_HEIGHT - 36} stroke="rgba(255, 255, 255, 0.06)" strokeWidth="4" strokeDasharray="20 14" />
      <line x1="36" y1="360" x2={ARENA_WIDTH - 36} y2="360" stroke="rgba(255, 255, 255, 0.06)" strokeWidth="4" strokeDasharray="20 14" />
      <circle cx="600" cy="360" r="190" fill="none" stroke="rgba(129, 140, 248, 0.22)" strokeWidth="4" />
      <rect
        x="130"
        y="130"
        width={ARENA_WIDTH - 260}
        height={ARENA_HEIGHT - 260}
        rx="12"
        fill="rgba(255, 92, 53, 0.08)"
        stroke="#FF5C35"
        strokeWidth="6"
        strokeDasharray="24 14"
      />
      {obstacles.map((obs, idx) => (
        <rect
          key={idx}
          x={obs.x}
          y={obs.y}
          width={obs.w}
          height={obs.h}
          rx="8"
          fill="#1B2236"
          stroke={accentColor}
          strokeWidth="5"
        />
      ))}
      {spawns.map((spawn, idx) => (
        <circle
          key={idx}
          cx={spawn.x}
          cy={spawn.y}
          r="20"
          fill={idx % 2 === 0 ? accentColor : '#FFFFFF'}
          stroke="#090C14"
          strokeWidth="4"
        />
      ))}
    </svg>
  );
}

export function SpatialGridHorizon() {
  return (
    <svg
      className="pa-spatial-horizon"
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="paPerspectiveFade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgba(34, 211, 238, 0)" />
          <stop offset="55%" stopColor="rgba(129, 140, 248, 0.14)" />
          <stop offset="100%" stopColor="rgba(34, 211, 238, 0.25)" />
        </linearGradient>
      </defs>
      <circle cx="1140" cy="430" r="320" fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="1.5" />
      <circle cx="1140" cy="430" r="460" fill="none" stroke="rgba(34,211,238,0.06)" strokeWidth="1.5" strokeDasharray="10 14" />
      <g stroke="url(#paPerspectiveFade)" strokeWidth="1">
        <line x1="800" y1="540" x2="-120" y2="900" />
        <line x1="800" y1="540" x2="240" y2="900" />
        <line x1="800" y1="540" x2="540" y2="900" />
        <line x1="800" y1="540" x2="800" y2="900" />
        <line x1="800" y1="540" x2="1060" y2="900" />
        <line x1="800" y1="540" x2="1360" y2="900" />
        <line x1="800" y1="540" x2="1720" y2="900" />
      </g>
    </svg>
  );
}

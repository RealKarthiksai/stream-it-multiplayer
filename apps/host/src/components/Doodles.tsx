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
  if (gameId === 'hyper-blitz') {
    return (
      <svg viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`} className="rk-tactical-map" aria-hidden="true">
        <rect x="36" y="36" width={ARENA_WIDTH - 72} height={ARENA_HEIGHT - 72} fill="#1D161E" stroke="rgba(245,197,66,0.5)" strokeWidth="6" />
        <rect x="140" y="130" width="920" height="220" rx="20" fill="#2A1828" stroke="#F5C542" strokeWidth="6" />
        <text x="600" y="265" textAnchor="middle" fill="#F5C542" fontSize="96" fontWeight="900">DRAW!!</text>
        <rect x="180" y="420" width="840" height="36" rx="8" fill="#E02835" />
        <rect x="180" y="480" width="660" height="36" rx="8" fill="#2EC4B6" />
        <rect x="180" y="540" width="740" height="36" rx="8" fill="#57CC5A" />
      </svg>
    );
  }

  if (gameId === 'vice-table') {
    return (
      <svg viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`} className="rk-tactical-map" aria-hidden="true">
        <rect x="36" y="36" width={ARENA_WIDTH - 72} height={ARENA_HEIGHT - 72} fill="#1D161E" stroke="rgba(87,204,90,0.45)" strokeWidth="6" />
        <ellipse cx="600" cy="360" rx="390" ry="200" fill="#11362A" stroke="#F5C542" strokeWidth="10" />
        <rect x="520" y="295" width="70" height="110" rx="8" fill="#C81D25" stroke="#F5C542" strokeWidth="5" />
        <rect x="610" y="295" width="70" height="110" rx="8" fill="#C81D25" stroke="#F5C542" strokeWidth="5" />
      </svg>
    );
  }

  if (gameId === 'syndicate-mole') {
    return (
      <svg viewBox={`0 0 ${ARENA_WIDTH} ${ARENA_HEIGHT}`} className="rk-tactical-map" aria-hidden="true">
        <rect x="36" y="36" width={ARENA_WIDTH - 72} height={ARENA_HEIGHT - 72} fill="#1D161E" stroke="rgba(46,196,182,0.45)" strokeWidth="6" />
        <rect x="180" y="130" width="130" height="80" rx="10" fill="#162B2D" stroke="#2EC4B6" strokeWidth="5" />
        <rect x="890" y="130" width="130" height="80" rx="10" fill="#162B2D" stroke="#2EC4B6" strokeWidth="5" />
        <rect x="180" y="510" width="130" height="80" rx="10" fill="#162B2D" stroke="#2EC4B6" strokeWidth="5" />
        <rect x="890" y="510" width="130" height="80" rx="10" fill="#162B2D" stroke="#2EC4B6" strokeWidth="5" />
        <circle cx="600" cy="360" r="68" fill="#281927" stroke="#E02835" strokeWidth="6" />
      </svg>
    );
  }

  if (gameId === 'vice-kombat') {
    return (
      <svg viewBox="0 0 400 240" className="pa-tactical-map" aria-hidden="true">
        <rect width="400" height="240" fill="#0B0E18" />
        <polygon points="90,0 140,200 40,200" fill="rgba(255, 92, 53, 0.14)" />
        <polygon points="310,0 360,200 260,200" fill="rgba(34, 211, 238, 0.14)" />
        <rect x="26" y="22" width="140" height="12" rx="6" fill="#FF5C35" />
        <rect x="234" y="22" width="140" height="12" rx="6" fill="#22D3EE" />
        <text x="200" y="33" textAnchor="middle" fill="#FFFFFF" fontSize="13" fontWeight="800">VS</text>
        <rect x="20" y="182" width="360" height="32" rx="8" fill="#171D30" stroke="rgba(255,255,255,0.16)" strokeWidth="2" />
        <circle cx="110" cy="136" r="28" fill="rgba(255,92,53,0.22)" stroke="#FF5C35" strokeWidth="2.5" />
        <text x="110" y="141" textAnchor="middle" fill="#FFFFFF" fontSize="14" fontWeight="800">P1</text>
        <circle cx="290" cy="136" r="28" fill="rgba(34,211,238,0.22)" stroke="#22D3EE" strokeWidth="2.5" />
        <text x="290" y="141" textAnchor="middle" fill="#FFFFFF" fontSize="14" fontWeight="800">P2</text>
      </svg>
    );
  }

  if (gameId === 'rooftop-smash') {
    return (
      <svg viewBox="0 0 400 240" className="pa-tactical-map" aria-hidden="true">
        <rect width="400" height="240" fill="#0B0E18" />
        <rect x="16" y="16" width="368" height="208" rx="10" fill="none" stroke="rgba(34,211,238,0.28)" strokeWidth="2" strokeDasharray="8 6" />
        <rect x="65" y="96" width="95" height="10" rx="5" fill="#22D3EE" />
        <rect x="240" y="96" width="95" height="10" rx="5" fill="#FF5C35" />
        <rect x="148" y="56" width="104" height="10" rx="5" fill="#818CF8" />
        <rect x="75" y="170" width="250" height="24" rx="8" fill="#171D30" stroke="#22D3EE" strokeWidth="2" />
        <circle cx="115" cy="150" r="13" fill="#FF5C35" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="200" cy="150" r="13" fill="#22D3EE" stroke="#090C14" strokeWidth="2" />
        <circle cx="285" cy="150" r="13" fill="#818CF8" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="200" cy="40" r="11" fill="#10B981" stroke="#090C14" strokeWidth="2" />
      </svg>
    );
  }

  if (gameId === 'syndicate-raid') {
    return (
      <svg viewBox="0 0 400 240" className="pa-tactical-map" aria-hidden="true">
        <rect width="400" height="240" fill="#0B0E18" />
        <circle cx="200" cy="120" r="88" fill="none" stroke="rgba(129, 140, 248, 0.25)" strokeWidth="2" strokeDasharray="10 8" />
        <circle cx="200" cy="120" r="54" fill="rgba(255, 92, 53, 0.14)" stroke="#FF5C35" strokeWidth="2.5" />
        <polygon points="200,84 232,120 200,156 168,120" fill="#818CF8" stroke="#FFFFFF" strokeWidth="2.5" />
        <text x="200" y="125" textAnchor="middle" fill="#FFFFFF" fontSize="12" fontWeight="900">TITAN</text>
        <circle cx="80" cy="64" r="15" fill="#22D3EE" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="320" cy="64" r="15" fill="#10B981" stroke="#090C14" strokeWidth="2" />
        <circle cx="80" cy="176" r="15" fill="#FF5C35" stroke="#FFFFFF" strokeWidth="2" />
        <circle cx="320" cy="176" r="15" fill="#FFFFFF" stroke="#090C14" strokeWidth="2" />
      </svg>
    );
  }

  if (gameId === 'pc-gamepad') {
    return (
      <svg viewBox="0 0 400 240" className="pa-tactical-map" aria-hidden="true">
        <rect width="400" height="240" fill="#0B0E18" />
        <rect x="64" y="42" width="272" height="156" rx="28" fill="#171D30" stroke="#10B981" strokeWidth="2.5" />
        <circle cx="132" cy="120" r="34" fill="#090C14" stroke="#22D3EE" strokeWidth="2.5" />
        <circle cx="132" cy="120" r="13" fill="#22D3EE" />
        <circle cx="268" cy="88" r="12" fill="#818CF8" />
        <circle cx="300" cy="120" r="12" fill="#FF5C35" />
        <circle cx="236" cy="120" r="12" fill="#22D3EE" />
        <circle cx="268" cy="152" r="12" fill="#10B981" />
        <rect x="176" y="110" width="48" height="20" rx="10" fill="rgba(16,185,129,0.2)" stroke="#10B981" strokeWidth="1.5" />
        <text x="200" y="124" textAnchor="middle" fill="#10B981" fontSize="11" fontWeight="800">PAD</text>
      </svg>
    );
  }

  const obstacles = getArenaObstacles(gameId);
  const spawns = Array.from({ length: maxPlayers }, (_, idx) =>
    getSpawnPoint(idx, maxPlayers)
  );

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

      {gameId === 'mega-arena' && (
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
      )}

      {obstacles.map((obs, idx) => (
        <g key={idx}>
          <rect
            x={obs.x}
            y={obs.y}
            width={obs.w}
            height={obs.h}
            rx="8"
            fill="#1B2236"
            stroke={accentColor}
            strokeWidth="5"
          />
        </g>
      ))}

      {spawns.map((sp, idx) => (
        <g key={idx}>
          <circle
            cx={sp.x}
            cy={sp.y}
            r="34"
            fill="none"
            stroke={idx % 2 === 0 ? accentColor : '#FFFFFF'}
            strokeWidth="3"
            opacity="0.3"
          />
          <circle
            cx={sp.x}
            cy={sp.y}
            r="20"
            fill={idx % 2 === 0 ? accentColor : '#FFFFFF'}
            stroke="#090C14"
            strokeWidth="4"
          />
        </g>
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

      {/* Concentric Orbital Rings */}
      <circle cx="1140" cy="430" r="320" fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="1.5" />
      <circle cx="1140" cy="430" r="460" fill="none" stroke="rgba(34,211,238,0.06)" strokeWidth="1.5" strokeDasharray="10 14" />

      {/* Perspective Acoustic/Spatial Horizon Mesh */}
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

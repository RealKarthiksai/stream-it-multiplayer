import { WEAPONS } from '../../../../shared/game/layouts.js';
import type { GameId, WeaponId } from '../../../../shared/types/index.js';

interface LobbyLoadoutPickerProps {
  gameId: GameId;
  selectedLoadoutId: string | undefined;
  onSelectLoadout: (loadoutId: string) => void;
}

const WEAPON_TAGLINES: Record<WeaponId, string> = {
  standard: 'Balanced blaster • reliable velocity',
  rapid: 'High fire-rate • extended ammo mag',
  heavy: '2 DMG heavy shot • wide blast radius',
  sniper: '2 DMG rail slug • 1x wall ricochet',
};

export function LobbyLoadoutPicker({
  gameId,
  selectedLoadoutId,
  onSelectLoadout,
}: LobbyLoadoutPickerProps) {
  if (gameId !== 'mega-arena') return null;
  const activeId = (selectedLoadoutId as WeaponId | undefined) ?? 'standard';

  return (
    <div className="loadout-picker" data-testid="weapon-loadout-picker">
      <div className="loadout-title">CHOOSE YOUR WEAPON</div>
      <div className="loadout-grid">
        {WEAPONS.map((w) => {
          const active = activeId === w.id;
          return (
            <button
              key={w.id}
              type="button"
              className={`loadout-card ${active ? 'active' : ''}`}
              onClick={() => onSelectLoadout(w.id)}
              data-testid={`loadout-card-${w.id}`}
            >
              <div className="loadout-head">
                <strong>{w.name.toUpperCase()}</strong>
                <span>{w.damage} DMG{w.bounces > 0 ? ` • ${w.bounces}x BOUNCE` : ''}</span>
              </div>
              <div className="loadout-sub">{WEAPON_TAGLINES[w.id]}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

import {
  KOMBAT_FIGHTERS,
  RAID_CLASSES,
  type KombatFighterId,
  type RaidClassId,
} from '../../../../shared/game/rosters.js';
import type { GameId } from '../../../../shared/types/index.js';

interface LobbyLoadoutPickerProps {
  gameId: GameId;
  selectedLoadoutId: string | undefined;
  onSelectLoadout: (loadoutId: string) => void;
}

export function LobbyLoadoutPicker({
  gameId,
  selectedLoadoutId,
  onSelectLoadout,
}: LobbyLoadoutPickerProps) {
  if (gameId === 'vice-kombat') {
    const activeId = (selectedLoadoutId as KombatFighterId | undefined) ?? 'vex';
    return (
      <div className="loadout-picker" data-testid="kombat-fighter-picker">
        <div className="loadout-title">PICK YOUR FIGHTER</div>
        <div className="loadout-grid">
          {KOMBAT_FIGHTERS.map((f) => {
            const active = activeId === f.id;
            return (
              <button
                key={f.id}
                type="button"
                className={`loadout-card ${active ? 'active' : ''}`}
                style={{ '--card-color': f.primaryColor } as React.CSSProperties}
                onClick={() => onSelectLoadout(f.id)}
              >
                <div className="loadout-head">
                  <strong>{f.name}</strong>
                  <span>{f.archetype}</span>
                </div>
                <div className="loadout-sub">{f.title}</div>
                <div className="loadout-moves">
                  N+SP: {f.moves.neutralSpecial} • ↑+SP: {f.moves.upSpecial}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (gameId === 'syndicate-raid') {
    const activeId = (selectedLoadoutId as RaidClassId | undefined) ?? 'striker';
    return (
      <div className="loadout-picker" data-testid="raid-class-picker">
        <div className="loadout-title">CHOOSE RAID ROLE</div>
        <div className="loadout-grid">
          {RAID_CLASSES.map((c) => {
            const active = activeId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                className={`loadout-card ${active ? 'active' : ''}`}
                style={{ '--card-color': c.color } as React.CSSProperties}
                onClick={() => onSelectLoadout(c.id)}
              >
                <div className="loadout-head">
                  <strong>{c.name}</strong>
                  <span>{c.roleLabel}</span>
                </div>
                <div className="loadout-sub">{c.description}</div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
}

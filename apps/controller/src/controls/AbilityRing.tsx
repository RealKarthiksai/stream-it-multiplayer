export type AbilityState = 'ready' | 'cooldown' | 'charging' | 'locked' | 'disabled' | 'held';

export function AbilityRing({
  state,
  pct = 1,
  remainingMs,
}: {
  state: AbilityState;
  pct?: number;
  remainingMs?: number;
}) {
  return (
    <span className={`ability-ring ability-ring-${state}`} aria-hidden="true">
      {state === 'cooldown' && remainingMs != null && (
        <span className="ability-cooldown">{(remainingMs / 1000).toFixed(remainingMs < 3000 ? 1 : 0)}</span>
      )}
      {state === 'charging' && (
        <span className="ability-charge" style={{ height: `${Math.max(0, Math.min(1, pct)) * 100}%` }} />
      )}
    </span>
  );
}

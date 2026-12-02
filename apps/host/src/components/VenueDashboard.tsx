export interface VenueCounters {
  roomsCreated: number;
  activeRooms: number;
  matchesPlayed: number;
  playersJoined: number;
}

export interface VenueDashboardProps {
  counters: VenueCounters;
  kickNameFilter?: (name: string) => boolean;
  onKick?: (guestId: string) => void;
  transparent?: boolean;
}

export function VenueDashboard({
  counters,
  transparent = false,
}: VenueDashboardProps) {
  return (
    <aside
      className="venue-dashboard"
      data-transparent={transparent ? 'true' : 'false'}
      aria-label="Venue counters"
    >
      <div><span>ROOMS</span><strong>{counters.roomsCreated}</strong></div>
      <div><span>ACTIVE</span><strong>{counters.activeRooms}</strong></div>
      <div><span>MATCHES</span><strong>{counters.matchesPlayed}</strong></div>
      <div><span>PLAYERS</span><strong>{counters.playersJoined}</strong></div>
    </aside>
  );
}

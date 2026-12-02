import type { PlayerPublicState } from '../../../../shared/types/index.js';

export interface SessionRecapProps {
  roomCode: string;
  roomLink?: string;
  matches?: number;
  mvpName?: string;
  streak?: number;
  funniestMoment?: string;
  rivalry?: string;
  players?: PlayerPublicState[];
  onPlayAgain?: () => void;
  onShare?: () => void;
}

export function SessionRecap({
  roomCode,
  roomLink,
  matches = 1,
  mvpName,
  streak = 0,
  funniestMoment = 'No highlight selected',
  rivalry = 'A rivalry is waiting to form',
  players = [],
  onPlayAgain,
  onShare,
}: SessionRecapProps) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return (
    <section className="session-recap" aria-label="Session recap">
      <header>
        <span>MATCH RECAP</span>
        <strong>ROOM {roomCode}</strong>
      </header>
      <dl>
        <div><dt>Matches</dt><dd>{matches}</dd></div>
        <div><dt>MVP</dt><dd>{mvpName ?? sorted[0]?.name ?? 'Pending'}</dd></div>
        <div><dt>Streak</dt><dd>{streak}</dd></div>
      </dl>
      <div className="session-recap-moment"><strong>Funniest moment</strong><p>{funniestMoment}</p></div>
      <div className="session-recap-rivalry"><strong>Rivalry</strong><p>{rivalry}</p></div>
      {roomLink && <div className="session-recap-link">CREW LINK<br /><code>{roomLink}</code></div>}
      <div className="ended-actions">
        <button type="button" className="pa-btn pa-btn-tangerine" onClick={onPlayAgain}>PLAY AGAIN</button>
        <button type="button" className="pa-btn pa-btn-ceramic" onClick={onShare}>SHARE CARD</button>
      </div>
    </section>
  );
}

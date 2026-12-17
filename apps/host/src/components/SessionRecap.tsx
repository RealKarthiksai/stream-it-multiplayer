import { useEffect, useRef, useState } from 'react';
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
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const shareTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    },
    []
  );

  const handleShare = async () => {
    const link = roomLink ?? (typeof window !== 'undefined' ? window.location.href : '');
    try {
      await navigator.clipboard.writeText(link);
      setShareStatus('copied');
      onShare?.();
    } catch {
      setShareStatus('failed');
    }
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => setShareStatus('idle'), 1800);
  };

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
        <button type="button" className="pa-btn pa-btn-ceramic" onClick={() => void handleShare()}>
          {shareStatus === 'copied' ? 'LINK COPIED!' : shareStatus === 'failed' ? 'COPY FAILED' : 'SHARE CARD'}
        </button>
      </div>
    </section>
  );
}

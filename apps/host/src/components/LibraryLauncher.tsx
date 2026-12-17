import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../../shared/events/index.js';
import type { LibraryState } from '../../../../shared/library/state.js';
import type { RoomPublicState } from '../../../../shared/types/index.js';

type HostSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type LibraryGame = { id: string; name: string; installed: boolean };

interface LibraryLauncherProps {
  socketRef: RefObject<HostSocket | null>;
  hostTokenRef: RefObject<string | null>;
  room: RoomPublicState | null;
}

const EXIT_TEXT: Record<NonNullable<LibraryState['lastExit']>['reason'], string> = {
  quit: 'The game was closed.',
  crashed: 'The game crashed and was not restarted.',
  stopped: 'The game was stopped.',
  'launch-failed': 'The game could not start.',
};

/**
 * Launch and stop for external library games. Shown only on the host PC itself, and only for
 * games that `npm run games:fetch` has set up in games/local.json.
 */
export function LibraryLauncher({ socketRef, hostTokenRef, room }: LibraryLauncherProps) {
  const [games, setGames] = useState<LibraryGame[]>([]);
  const [localHost, setLocalHost] = useState(false);
  const [state, setState] = useState<LibraryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const roomCode = room?.roomCode ?? null;

  useEffect(() => {
    const socket = socketRef.current;
    const hostToken = hostTokenRef.current;
    if (!socket || !roomCode || !hostToken) return;
    const onState = (next: LibraryState) => setState(next);
    // Listen before asking: the list reply also pushes the current state to this socket.
    socket.on('library:state', onState);
    socket.emit('host:library_list', { roomCode, hostToken }, (res) => {
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setLocalHost(res.localHost);
      setGames(res.games.filter((game) => game.installed));
    });
    return () => {
      socket.off('library:state', onState);
    };
  }, [hostTokenRef, roomCode, socketRef]);

  const send = useCallback(
    (event: 'host:library_launch' | 'host:library_stop', libraryId?: string) => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      if (!socket || !roomCode || !hostToken) return;
      setBusy(true);
      setError(null);
      const done = (res: { ok: true } | { ok: false; error: string }) => {
        setBusy(false);
        if (!res.ok) setError(res.error);
      };
      if (event === 'host:library_launch') {
        socket.emit(event, { roomCode, hostToken, libraryId: libraryId ?? '' }, done);
      } else {
        socket.emit(event, { roomCode, hostToken }, done);
      }
    },
    [hostTokenRef, roomCode, socketRef]
  );

  if (!localHost || games.length === 0) return null;
  const running = state !== null && state.phase !== 'idle' ? state : null;

  return (
    <div className="pa-tls-box" data-testid="library-launcher">
      <div className="pa-tls-row">
        <span className="pa-tls-badge">PC GAMES • PHONES BECOME GAMEPADS</span>
      </div>
      {games.map((game) => (
        <div className="pa-tls-row" key={game.id}>
          <span>{game.name}</span>
          <div className="pa-tls-actions">
            {running?.libraryId === game.id ? (
              <button
                type="button"
                className="pa-btn pa-btn-glass pa-btn-xs"
                disabled={busy || running.phase === 'stopping'}
                onClick={() => send('host:library_stop')}
                data-testid={`library-stop-${game.id}`}
              >
                STOP
              </button>
            ) : (
              <button
                type="button"
                className="pa-btn pa-btn-glass pa-btn-xs"
                disabled={busy || running !== null}
                onClick={() => send('host:library_launch', game.id)}
                data-testid={`library-launch-${game.id}`}
              >
                LAUNCH
              </button>
            )}
          </div>
        </div>
      ))}
      <div className="pa-tls-row" data-testid="library-status">
        {running
          ? `${running.phase.toUpperCase()}${running.pads ? ` • PADS: ${running.pads.driverStatus} (${running.pads.driverMessage})` : ''}`
          : state?.lastExit
            ? EXIT_TEXT[state.lastExit.reason]
            : 'No PC game running.'}
      </div>
      {error && (
        <div className="pa-tls-row" role="alert" data-testid="library-error">
          {error}
        </div>
      )}
    </div>
  );
}

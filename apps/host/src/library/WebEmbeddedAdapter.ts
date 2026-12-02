import { isHapticEventId, type HapticEventId } from '../../../../shared/haptics.js';
import type {
  AdapterCapabilities,
  CameraState,
  GameAdapter,
  LaunchPlayer,
} from '../../../../shared/library/adapter.js';
import type { InputFrame } from '../../../../shared/library/inputFrame.js';

// Messages to the game:   library:launch {players} | library:input {playerId, frame}
//                         library:haptic {playerId, eventId, intensity} | library:camera {state}
// Messages from the game: library:ready | library:haptic {playerId, eventId, intensity?}

const READY_TIMEOUT_MS = 15_000;

export interface WebEmbeddedOptions {
  id: string;
  /** Same-origin URL of the game page. */
  url: string;
  container: HTMLElement;
  capabilities: AdapterCapabilities;
  /** The game asked for a cue on one player's phone. */
  onHaptic?: (playerId: string, eventId: HapticEventId, intensity?: number) => void;
}

/** Embedded games may only come from our own server. */
export function resolveSameOrigin(url: string, base: string): string {
  const resolved = new URL(url, base);
  if (resolved.origin !== new URL(base).origin || !/^https?:$/.test(resolved.protocol)) {
    throw new Error('Embedded games must come from this server.');
  }
  return resolved.href;
}

/** Runs a game page in a same-origin iframe and talks to it with postMessage. */
export class WebEmbeddedAdapter implements GameAdapter {
  readonly id: string;
  readonly capabilities: AdapterCapabilities;
  private iframe: HTMLIFrameElement | null = null;
  private ready = false;
  private playerIds = new Set<string>();
  private settleReady: ((err?: Error) => void) | null = null;

  constructor(private readonly options: WebEmbeddedOptions) {
    this.id = options.id;
    this.capabilities = options.capabilities;
  }

  async launch(players: readonly LaunchPlayer[]): Promise<void> {
    if (this.iframe) throw new Error('This game is already running.');
    if (players.length === 0 || players.length > this.capabilities.maxPlayers) {
      throw new Error(`This game takes 1 to ${this.capabilities.maxPlayers} players.`);
    }
    const iframe = document.createElement('iframe');
    iframe.src = resolveSameOrigin(this.options.url, window.location.href);
    iframe.title = this.id;
    // Only guards against accidents such as popups: a same-origin page with scripts can undo its own
    // sandbox, so embedded games are trusted code and resolveSameOrigin is the boundary.
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
    iframe.style.cssText = 'width:100%;height:100%;border:0;display:block';
    this.iframe = iframe;
    this.playerIds = new Set(players.map(({ playerId }) => playerId));
    window.addEventListener('message', this.onMessage);

    let timer: number | undefined;
    const started = new Promise<void>((resolve, reject) => {
      this.settleReady = (err) => (err ? reject(err) : resolve());
      timer = window.setTimeout(() => reject(new Error('The game did not start.')), READY_TIMEOUT_MS);
    });
    this.options.container.append(iframe);
    try {
      await started;
    } catch (err) {
      await this.teardown();
      throw err;
    } finally {
      window.clearTimeout(timer);
      this.settleReady = null;
    }
    this.post({ type: 'library:launch', players });
  }

  onInput(playerId: string, frame: InputFrame): void {
    this.post({ type: 'library:input', playerId, frame });
  }

  onHaptic(playerId: string, eventId: HapticEventId, intensity?: number): void {
    this.post({ type: 'library:haptic', playerId, eventId, intensity });
  }

  setCamera(state: CameraState): void {
    this.post({ type: 'library:camera', state });
  }

  teardown(): Promise<void> {
    window.removeEventListener('message', this.onMessage);
    this.settleReady?.(new Error('The game was stopped.'));
    this.iframe?.remove();
    this.iframe = null;
    this.ready = false;
    this.playerIds.clear();
    return Promise.resolve();
  }

  private post(message: object): void {
    if (this.ready) this.iframe?.contentWindow?.postMessage(message, window.location.origin);
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    if (event.origin !== window.location.origin || event.source !== this.iframe?.contentWindow) return;
    const data = event.data;
    if (typeof data !== 'object' || data === null || !('type' in data)) return;
    if (data.type === 'library:ready') {
      this.ready = true;
      this.settleReady?.();
    } else if (data.type === 'library:haptic' && 'playerId' in data && 'eventId' in data) {
      const { playerId, eventId } = data;
      if (typeof playerId !== 'string' || !this.playerIds.has(playerId)) return;
      if (typeof eventId !== 'string' || !isHapticEventId(eventId)) return;
      const intensity = 'intensity' in data && typeof data.intensity === 'number' ? data.intensity : undefined;
      this.options.onHaptic?.(playerId, eventId, intensity);
    }
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { SESSION_PROTOCOL_VERSION } from '../../../shared/session/protocol.js';

type AspectMode = 'contain' | 'cover';
type DisplayStatus =
  | 'hdmi'
  | 'pairing'
  | 'connecting'
  | 'streaming'
  | 'reconnecting'
  | 'disconnected'
  | 'session-closed'
  | 'error';

interface SessionParams {
  sessionId: string;
  token: string;
  roomCode: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Reads sessionId from /display/:sessionId and token from #token= or ?token=. */
function readSessionParams(): SessionParams {
  const pathMatch = /^\/display\/([^/?#]+)/.exec(window.location.pathname);
  let sessionId = '';
  if (pathMatch?.[1]) {
    try {
      sessionId = decodeURIComponent(pathMatch[1]);
    } catch {
      sessionId = pathMatch[1];
    }
  }

  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const roomCode = query.get('room')?.trim() || null;
  let token = hash.get('token') ?? query.get('token') ?? '';

  if (token || query.has('token')) {
    // Strip the token from the URL bar immediately.
    query.delete('token');
    hash.delete('token');
    const search = query.toString();
    const hashText = hash.toString();
    const cleanUrl =
      `${window.location.pathname}${search ? `?${search}` : ''}${hashText ? `#${hashText}` : ''}`;
    window.history.replaceState(null, '', cleanUrl);
    if (hashText && hash.get('token') !== null) hash.delete('token');
  }

  return { sessionId, token, roomCode };
}

const INITIAL_PARAMS = readSessionParams();

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

export function App() {
  const { sessionId, token, roomCode } = INITIAL_PARAMS;
  const isHdmiMode = sessionId.toLowerCase() === 'hdmi';
  const [status, setStatus] = useState<DisplayStatus>(() =>
    isHdmiMode ? 'hdmi' : !sessionId || !token ? 'error' : 'pairing'
  );
  const [message, setMessage] = useState<string>(() =>
    isHdmiMode
      ? 'HDMI / Local Mirror Ready — drag to your external display and enter fullscreen.'
      : !sessionId
        ? 'This display link is missing a session ID.'
        : !token
          ? 'This display link is missing a token. Pair again from the host.'
          : 'Waiting for the host to start the stream…'
  );
  const [aspect, setAspect] = useState<AspectMode>('contain');
  const [hasVideo, setHasVideo] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescSetRef = useRef(false);
  const sessionClosedRef = useRef(false);

  const closePeerConnection = useCallback(() => {
    const pc = pcRef.current;
    if (!pc) return;
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.oniceconnectionstatechange = null;
    try {
      pc.close();
    } catch {
      // Ignore close errors.
    }
    pcRef.current = null;
    pendingIceRef.current = [];
    remoteDescSetRef.current = false;
  }, []);

  useEffect(() => {
    if (isHdmiMode || !sessionId || !token) return;

    let cancelled = false;
    let iceServers: RTCIceServer[] = [];
    const displayDeviceIdRef = { current: '' };

    const socket = io('/session-signal', {
      transports: ['websocket'],
      forceNew: true,
      reconnection: true,
      auth: { token, sessionId, deviceLabel: 'TV Display' },
    });
    socketRef.current = socket;

    const emitDisplayReady = () => {
      if (!displayDeviceIdRef.current || cancelled) return;
      socket.emit('signal:display-ready', {
        type: 'ready',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId,
        senderDeviceId: displayDeviceIdRef.current,
        targetRole: 'host',
        status: 'display-ready',
      });
    };

    const emitIce = (candidate: RTCIceCandidate) => {
      if (!displayDeviceIdRef.current || cancelled) return;
      socket.emit('signal:ice', {
        type: 'ice',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId,
        senderDeviceId: displayDeviceIdRef.current,
        targetRole: 'host',
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    };

    const flushPendingIce = async (pc: RTCPeerConnection) => {
      const queued = pendingIceRef.current.splice(0);
      for (const candidate of queued) {
        await pc.addIceCandidate(candidate).catch(() => undefined);
      }
    };

    const handleOffer = async (payload: unknown) => {
      if (cancelled || !isRecord(payload) || typeof payload.sdp !== 'string') return;
      // Always close any prior peer connection first.
      closePeerConnection();
      setStatus('connecting');
      setMessage('Connecting to the host stream…');

      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;
      remoteDescSetRef.current = false;
      pendingIceRef.current = [];

      pc.onicecandidate = ({ candidate }) => {
        if (candidate) emitIce(candidate);
      };

      pc.ontrack = (event) => {
        const stream =
          event.streams[0] ?? (pcRef.current === pc ? new MediaStream([event.track]) : null);
        if (!stream) return;
        const video = videoRef.current;
        if (video) {
          if (video.srcObject !== stream) video.srcObject = stream;
          void video.play().catch(() => undefined);
        }
        setHasVideo(true);
        setStatus('streaming');
        setMessage('');
      };

      pc.onconnectionstatechange = () => {
        if (pcRef.current !== pc || cancelled) return;
        const ct = pc.connectionState;
        if (ct === 'connected') {
          setStatus('streaming');
          setMessage('');
        } else if (ct === 'disconnected') {
          setStatus('reconnecting');
          setMessage('Connection lost. Trying to reconnect…');
        } else if (ct === 'failed') {
          setStatus('reconnecting');
          setMessage('Stream connection failed. Waiting for the host…');
        }
      };

      try {
        await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
        remoteDescSetRef.current = true;
        await flushPendingIce(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pcRef.current !== pc || cancelled) return;
        socket.emit('signal:answer', {
          type: 'answer',
          protocolVersion: SESSION_PROTOCOL_VERSION,
          sessionId,
          senderDeviceId: displayDeviceIdRef.current,
          targetRole: 'host',
          sdp: answer.sdp ?? '',
        });
      } catch (err) {
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Could not answer the host offer.');
      }
    };

    const handleRemoteIce = async (payload: unknown) => {
      if (cancelled || !isRecord(payload) || typeof payload.candidate !== 'string') return;
      const candidate: RTCIceCandidateInit = {
        candidate: payload.candidate,
        sdpMid: typeof payload.sdpMid === 'string' ? payload.sdpMid : undefined,
        sdpMLineIndex: typeof payload.sdpMLineIndex === 'number' ? payload.sdpMLineIndex : undefined,
      };
      const pc = pcRef.current;
      if (!pc || !remoteDescSetRef.current) {
        pendingIceRef.current.push(candidate);
        return;
      }
      await pc.addIceCandidate(candidate).catch(() => undefined);
    };

    // Fetch TURN credentials, then connect signaling.
    const boot = async () => {
      try {
        const res = await fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}/turn-credentials`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (res.ok) {
          const json = (await res.json()) as { ok?: boolean; iceServers?: RTCIceServer[] };
          if (json.ok && Array.isArray(json.iceServers)) iceServers = json.iceServers;
        }
      } catch {
        // Continue with no ICE servers; LAN candidates may still work.
      }
    };

    void boot().finally(() => {
      if (cancelled) return;
      socket.on('connect', () => {
        if (sessionClosedRef.current) return;
        setStatus((prev) => (prev === 'streaming' ? prev : 'pairing'));
      });

      socket.on('session:joined', (payload: unknown) => {
        if (isRecord(payload) && typeof payload.deviceId === 'string') {
          displayDeviceIdRef.current = payload.deviceId;
        }
        setMessage('Waiting for the host to start the stream…');
        emitDisplayReady();
      });

      socket.on('signal:host-ready', () => {
        emitDisplayReady();
      });

      socket.on('signal:offer', (payload: unknown) => {
        void handleOffer(payload);
      });

      socket.on('signal:ice', (payload: unknown) => {
        void handleRemoteIce(payload);
      });

      socket.on('signal:ice-restart', () => {
        // Host will send a fresh offer; show reconnecting meanwhile.
        setStatus((prev) => (prev === 'session-closed' ? prev : 'reconnecting'));
        setMessage('Host is restarting the connection…');
        emitDisplayReady();
      });

      socket.on('signal:session-closed', () => {
        sessionClosedRef.current = true;
        closePeerConnection();
        setStatus('session-closed');
        setMessage('The session has ended.');
        setHasVideo(false);
      });

      socket.on('signal:error', (payload: unknown) => {
        const code = isRecord(payload) && typeof payload.code === 'string' ? payload.code : 'SIGNAL_ERROR';
        const errMsg =
          isRecord(payload) && typeof payload.message === 'string' ? payload.message : code;
        if (code === 'TOKEN_REVOKED' || code === 'SESSION_EXPIRED') {
          sessionClosedRef.current = true;
          closePeerConnection();
          setStatus(code === 'SESSION_EXPIRED' ? 'session-closed' : 'error');
          setMessage(errMsg);
        }
      });

      socket.on('disconnect', () => {
        if (sessionClosedRef.current || cancelled) return;
        setStatus('reconnecting');
        setMessage('Disconnected from the host. Reconnecting…');
      });

      socket.io.on('reconnect', () => {
        if (sessionClosedRef.current || cancelled) return;
        setStatus('pairing');
        setMessage('Reconnected. Waiting for the host stream…');
      });
    });

    return () => {
      cancelled = true;
      socket.removeAllListeners();
      socket.io.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      closePeerConnection();
      const video = videoRef.current;
      if (video) video.srcObject = null;
    };
  }, [isHdmiMode, sessionId, token, closePeerConnection]);

  // Best-effort screen wake lock (needs HTTPS or localhost; ignore refusal).
  useEffect(() => {
    type WakeLockNavigator = Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    const nav = navigator as WakeLockNavigator;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    if (typeof nav.wakeLock?.request !== 'function') return;
    void nav.wakeLock
      .request('screen')
      .then((lock) => {
        if (cancelled) void lock.release().catch(() => undefined);
        else sentinel = lock;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (sentinel) void sentinel.release().catch(() => undefined);
    };
  }, []);

  const enterFullscreen = useCallback(async () => {
    setNotice(null);
    const el = document.documentElement;
    const request = el.requestFullscreen?.bind(el);
    if (!request) {
      setNotice('Fullscreen is not supported in this browser.');
      return;
    }
    try {
      await request();
    } catch {
      setNotice('Fullscreen was refused by the browser.');
    }
  }, []);

  const isError = status === 'error' || status === 'session-closed';
  const showOverlay = !hasVideo || status !== 'streaming';
  const statusClass =
    status === 'error' || status === 'session-closed'
      ? 'error'
      : status === 'reconnecting' || status === 'disconnected'
        ? 'warn'
        : '';

  return (
    <div className="display-shell" data-testid="display-shell" data-status={status}>
      <video
        ref={videoRef}
        className={`display-video ${aspect === 'cover' ? 'cover' : 'contain'}`}
        autoPlay
        playsInline
        controls={false}
      />

      {showOverlay && (
        <div className="display-stage" data-testid="display-stage">
          <div className="display-kicker">
            {isHdmiMode ? 'PULSE ARENA // HDMI TV DISPLAY' : 'PULSE ARENA // TV DISPLAY'}
          </div>
          <h1 className="display-brand">
            PULSE <span>ARENA</span>
          </h1>
          {!isError && status !== 'pairing' && status !== 'hdmi' && (
            <div className="display-spinner" />
          )}
          <div
            className={`display-status ${statusClass}`}
            role={isError ? 'alert' : 'status'}
            data-testid="display-status"
          >
            {statusText(status, message)}
          </div>
          {isHdmiMode ? (
            <>
              {roomCode && <div className="display-session">ROOM {roomCode}</div>}
              <div className="display-hdmi-card" data-testid="hdmi-instructions">
                <p>
                  <strong>OS Extend mode:</strong> Drag this window (or the main host game window)
                  to your external display, then click <strong>Enter Fullscreen</strong> below.
                </p>
                <p>
                  <strong>OS Duplicate mode:</strong> Mirror your displays in OS settings and keep
                  the main game window visible while phone controllers stay connected.
                </p>
                <p className="display-hdmi-note">
                  Web JavaScript cannot change OS display settings or force monitor placement. No
                  WebRTC network stream is opened in HDMI mode.
                </p>
                <button
                  type="button"
                  className="display-btn display-btn-primary"
                  onClick={() => void enterFullscreen()}
                  data-testid="hdmi-fullscreen-btn"
                >
                  Enter Fullscreen
                </button>
              </div>
            </>
          ) : (
            sessionId && <div className="display-session">SESSION {sessionId.slice(0, 16)}</div>
          )}
        </div>
      )}

      <div className="display-controls">
        {!isHdmiMode && (
          <button
            type="button"
            className="display-btn"
            onClick={() => setAspect((prev) => (prev === 'contain' ? 'cover' : 'contain'))}
            data-testid="aspect-toggle"
          >
            Aspect: {aspect}
          </button>
        )}
        <button
          type="button"
          className="display-btn"
          onClick={() => void enterFullscreen()}
          data-testid="fullscreen-btn"
        >
          Enter Fullscreen
        </button>
      </div>
      {notice && (
        <div
          className="display-stage"
          style={{ zIndex: 12, background: 'rgba(5,7,12,0.82)' }}
          onClick={() => setNotice(null)}
          role="alert"
        >
          <div className="display-status warn">{notice}</div>
        </div>
      )}
    </div>
  );
}

function statusText(status: DisplayStatus, message: string): string {
  switch (status) {
    case 'hdmi':
      return message || 'HDMI / Local Mirror Ready — drag to your external display and enter fullscreen.';
    case 'pairing':
      return message || 'Waiting for the host to start the stream…';
    case 'connecting':
      return message || 'Connecting to the host stream…';
    case 'streaming':
      return '';
    case 'reconnecting':
      return message || 'Connection lost. Trying to reconnect…';
    case 'disconnected':
      return message || 'Disconnected from the host.';
    case 'session-closed':
      return message || 'The session has ended.';
    case 'error':
      return message || 'Something went wrong.';
  }
}

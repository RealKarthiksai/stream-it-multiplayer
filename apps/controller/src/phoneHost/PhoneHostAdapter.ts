import { io, type Socket } from 'socket.io-client';
import { SESSION_PROTOCOL_VERSION } from '../../../../shared/session/protocol.js';
import { detectPhoneHostCapability } from './phoneHostCapability.js';

export type PhoneHostState =
  | 'idle'
  | 'starting'
  | 'waiting-for-display'
  | 'connecting'
  | 'streaming'
  | 'paused_backgrounded'
  | 'stopped'
  | 'error';

export interface PhoneHostSnapshot {
  state: PhoneHostState;
  sessionId: string | null;
  gameId: string | null;
  /** Route the TV/display page should open. Null until a session exists. */
  displayUrl: string | null;
  /** Short-lived display join token for the share URL. Null until minted. */
  displayToken: string | null;
  /** Always shown while hosting: the phone must stay awake and in front. */
  foregroundWarning: string;
  /** Set when sustained slow/dropped frames are seen. */
  thermalWarning: string | null;
  /** Truthful status notice, for example when backgrounded or locked. */
  notice: string | null;
  error: string | null;
}

export type PhoneHostListener = (snapshot: PhoneHostSnapshot) => void;

export interface PhoneHostStartOptions {
  gameId: string;
  /** Dedicated game canvas, separate from the controller UI. */
  canvas: HTMLCanvasElement;
  /** API origin. Defaults to window.location.origin. */
  baseUrl?: string;
}

interface CreateSessionResponse {
  ok: boolean;
  sessionId?: string;
  hostDeviceId?: string;
  hostToken?: string;
  error?: string;
}

interface MintTokenResponse {
  ok: boolean;
  deviceId?: string;
  joinToken?: string;
  error?: string;
}

interface TurnResponse {
  ok: boolean;
  iceServers?: RTCIceServer[];
}

const CAPTURE_FPS = 30;
const STATS_POLL_MS = 2_000;
const SLOW_FRAME_MS = 50;
const SLOW_FRAMES_FOR_WARNING = 5;
const GOOD_FRAMES_TO_CLEAR = 10;
const ELECTRIC_WS_PATH = '/socket.io';

export const PHONE_HOST_FOREGROUND_WARNING =
  'Keep this phone awake and in front. If you lock the phone or switch apps, the game pauses and the TV stream stops.';
export const PHONE_HOST_BACKGROUND_NOTICE =
  'Phone is in the background or locked. The game is paused and the display stream is disconnected until you return.';
export const PHONE_HOST_THERMAL_WARNING =
  'The phone is overloaded or hot: frames are slow or dropped. Move to normal phone play or a laptop/cloud host.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Phone host adapter: streams a dedicated game canvas to /display/:sessionId
 * over Project 1 signaling and WebRTC. Foreground-only.
 */
export class PhoneHostAdapter {
  private state: PhoneHostState = 'idle';
  private sessionId: string | null = null;
  private hostDeviceId: string | null = null;
  private hostToken: string | null = null;
  private displayToken: string | null = null;
  private gameId: string | null = null;
  private baseUrl = '';
  private signalUrl = '';

  private stream: MediaStream | null = null;
  private pc: RTCPeerConnection | null = null;
  private socket: Socket | null = null;
  private listeners = new Set<PhoneHostListener>();

  private error: string | null = null;
  private notice: string | null = null;
  private thermalWarning: string | null = null;
  private resumeState: PhoneHostState | null = null;

  private offerStarted = false;
  private remoteDescriptionSet = false;
  private pendingRemoteIce: RTCIceCandidateInit[] = [];

  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private rafId: number | null = null;
  private lastFrameAt = 0;
  private slowFrames = 0;
  private goodFrames = 0;
  private prevFramesDropped = 0;
  private visibilityHandler: (() => void) | null = null;

  getState(): PhoneHostSnapshot {
    return {
      state: this.state,
      sessionId: this.sessionId,
      gameId: this.gameId,
      displayUrl: this.sessionId
        ? `${this.baseUrl}/display/${encodeURIComponent(this.sessionId)}`
        : null,
      displayToken: this.displayToken,
      foregroundWarning: PHONE_HOST_FOREGROUND_WARNING,
      thermalWarning: this.thermalWarning,
      notice: this.notice,
      error: this.error,
    };
  }

  subscribe(listener: PhoneHostListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  async start(options: PhoneHostStartOptions): Promise<PhoneHostSnapshot> {
    if (this.state !== 'idle' && this.state !== 'stopped' && this.state !== 'error') {
      throw new Error('PhoneHostAdapter is already running');
    }
    const capability = detectPhoneHostCapability(options.gameId);
    if (!capability.capable) {
      throw new Error(capability.reason);
    }
    if (typeof options.canvas.captureStream !== 'function') {
      throw new Error('Canvas captureStream is not available');
    }

    this.resetRuntime();
    this.gameId = options.gameId;
    const origin =
      options.baseUrl ??
      (typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'http://127.0.0.1:3000');
    this.baseUrl = origin.replace(/\/+$/, '');
    this.signalUrl = `${this.baseUrl}/session-signal`;
    this.setState('starting');

    try {
      // 1. Capture the dedicated game canvas at 30 fps.
      this.stream = options.canvas.captureStream(CAPTURE_FPS);
      const videoTrack = this.stream.getVideoTracks()[0];
      if (!videoTrack) throw new Error('Canvas capture stream has no video track');
      videoTrack.addEventListener('ended', () => {
        this.error = 'Canvas capture track ended';
        this.setState('error');
      });

      // 2. Create a phone-hosted session and mint a short-lived display token.
      const created = await this.requestJson<CreateSessionResponse>('/api/sessions', {
        method: 'POST',
        body: {
          gameId: options.gameId,
          hostType: 'phone',
          supportedTransports: ['webrtc', 'turn-relay'],
        },
      });
      if (!created.ok || !created.sessionId || !created.hostDeviceId || !created.hostToken) {
        throw new Error(created.error ?? 'Session creation failed');
      }
      this.sessionId = created.sessionId;
      this.hostDeviceId = created.hostDeviceId;
      this.hostToken = created.hostToken;

      const minted = await this.requestJson<MintTokenResponse>(
        `/api/sessions/${encodeURIComponent(created.sessionId)}/tokens`,
        {
          method: 'POST',
          token: created.hostToken,
          body: { role: 'display', ttlSeconds: 180, deviceLabel: 'TV Display' },
        }
      );
      if (!minted.ok || !minted.joinToken) {
        throw new Error(minted.error ?? 'Display token mint failed');
      }
      this.displayToken = minted.joinToken;

      const turn = await this.requestJson<TurnResponse>(
        `/api/sessions/${encodeURIComponent(created.sessionId)}/turn-credentials`,
        { method: 'POST', token: created.hostToken }
      );
      const iceServers = turn.ok && Array.isArray(turn.iceServers) ? turn.iceServers : [];

      // 3. Peer connection, signaling, foreground and overload monitors.
      this.createPeerConnection(iceServers);
      this.connectSignaling();
      this.attachVisibilityListener();
      this.startFrameMonitor();
      this.startStatsPolling();
      this.setState('waiting-for-display');
      return this.getState();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Start failed';
      await this.cleanup(true);
      this.setState('error');
      throw err;
    }
  }

  async stop(): Promise<void> {
    await this.cleanup(true);
    this.sessionId = null;
    this.gameId = null;
    this.thermalWarning = null;
    this.notice = null;
    this.error = null;
    this.setState('stopped');
  }

  private async cleanup(closeSession: boolean): Promise<void> {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
    this.visibilityHandler = null;

    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      try {
        this.pc.close();
      } catch {
        // Ignore close errors.
      }
      this.pc = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.pendingRemoteIce = [];
    this.remoteDescriptionSet = false;
    this.offerStarted = false;

    if (closeSession && this.sessionId && this.hostToken) {
      try {
        await this.requestJson(`/api/sessions/${encodeURIComponent(this.sessionId)}/close`, {
          method: 'POST',
          token: this.hostToken,
        });
      } catch {
        // Session may already be closed or expired.
      }
    }
  }

  private resetRuntime(): void {
    this.error = null;
    this.notice = null;
    this.thermalWarning = null;
    this.resumeState = null;
    this.sessionId = null;
    this.hostDeviceId = null;
    this.hostToken = null;
    this.displayToken = null;
    this.slowFrames = 0;
    this.goodFrames = 0;
    this.prevFramesDropped = 0;
    this.lastFrameAt = 0;
  }

  private attachVisibilityListener(): void {
    if (typeof document === 'undefined') return;
    this.visibilityHandler = () => {
      if (document.hidden) {
        if (this.state !== 'paused_backgrounded' && this.state !== 'stopped' && this.state !== 'error') {
          this.resumeState = this.state;
          this.notice = PHONE_HOST_BACKGROUND_NOTICE;
          this.setState('paused_backgrounded');
        }
      } else if (this.state === 'paused_backgrounded') {
        this.notice = null;
        this.lastFrameAt = 0;
        this.setState(this.resumeState ?? 'connecting');
        this.resumeState = null;
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private startFrameMonitor(): void {
    if (typeof requestAnimationFrame !== 'function') return;
    const tick = (now: number) => {
      if (this.state === 'stopped' || this.state === 'error') return;
      if (this.state !== 'paused_backgrounded') {
        if (this.lastFrameAt > 0) {
          const delta = now - this.lastFrameAt;
          if (delta > SLOW_FRAME_MS) {
            this.slowFrames += 1;
            this.goodFrames = 0;
            if (this.slowFrames >= SLOW_FRAMES_FOR_WARNING && this.thermalWarning === null) {
              this.thermalWarning = PHONE_HOST_THERMAL_WARNING;
              this.emit();
            }
          } else {
            this.goodFrames += 1;
            this.slowFrames = 0;
            if (this.goodFrames >= GOOD_FRAMES_TO_CLEAR && this.thermalWarning !== null) {
              this.thermalWarning = null;
              this.emit();
            }
          }
        }
        this.lastFrameAt = now;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private startStatsPolling(): void {
    if (this.statsTimer !== null) return;
    this.statsTimer = setInterval(() => {
      void this.pollStats();
    }, STATS_POLL_MS);
  }

  private async pollStats(): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      return;
    }
    let framesDropped = 0;
    let qualityLimited = false;
    report.forEach((stat) => {
      const s = stat as unknown as Record<string, unknown>;
      if (s.type === 'outbound-rtp' && (s.kind === 'video' || s.mediaType === 'video')) {
        framesDropped = num(s.framesDropped);
        if (typeof s.qualityLimitationReason === 'string' && s.qualityLimitationReason !== 'none') {
          qualityLimited = true;
        }
      }
    });
    const droppedDelta = Math.max(0, framesDropped - this.prevFramesDropped);
    this.prevFramesDropped = framesDropped;
    if (droppedDelta > 0 || qualityLimited) {
      this.slowFrames += 1;
      this.goodFrames = 0;
      if (this.slowFrames >= SLOW_FRAMES_FOR_WARNING && this.thermalWarning === null) {
        this.thermalWarning = PHONE_HOST_THERMAL_WARNING;
        this.emit();
      }
    }
  }

  private createPeerConnection(iceServers: RTCIceServer[]): void {
    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;
    this.remoteDescriptionSet = false;
    this.pendingRemoteIce = [];

    if (this.stream) {
      for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
    }

    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || !this.sessionId || !this.hostDeviceId) return;
      this.socket?.emit('signal:ice', {
        type: 'ice',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId: this.sessionId,
        senderDeviceId: this.hostDeviceId,
        targetRole: 'display',
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    };

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc || this.state === 'paused_backgrounded') return;
      if (pc.connectionState === 'connected') {
        this.setState('streaming');
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        if (this.state === 'streaming') this.setState('connecting');
      }
    };
  }

  private connectSignaling(): void {
    if (!this.sessionId || !this.hostToken) return;
    const socket = io(this.signalUrl, {
      path: ELECTRIC_WS_PATH,
      transports: ['websocket'],
      forceNew: true,
      reconnection: true,
      auth: {
        token: this.hostToken,
        sessionId: this.sessionId,
        deviceLabel: 'Phone Host',
      },
    });
    this.socket = socket;

    socket.on('connect', () => this.emitHostReady());
    socket.on('session:joined', () => this.emitHostReady());
    socket.on('session:peer-joined', (payload: unknown) => {
      if (isRecord(payload) && payload.role === 'display') {
        this.emitHostReady();
        void this.renegotiate();
      }
    });
    socket.on('signal:display-ready', () => void this.renegotiate());
    socket.on('signal:answer', (payload: unknown) => void this.handleAnswer(payload));
    socket.on('signal:ice', (payload: unknown) => void this.handleRemoteIce(payload));
    socket.on('signal:session-closed', () => {
      this.error = 'Session was closed';
      void this.cleanup(false).then(() => this.setState('stopped'));
    });
    socket.on('signal:error', (payload: unknown) => {
      const code = isRecord(payload) && typeof payload.code === 'string' ? payload.code : 'SIGNAL_ERROR';
      const message = isRecord(payload) && typeof payload.message === 'string' ? payload.message : code;
      if (code === 'TOKEN_REVOKED' || code === 'SESSION_EXPIRED') {
        this.error = message;
        void this.cleanup(false).then(() => this.setState('error'));
      }
    });
  }

  private emitHostReady(): void {
    if (!this.sessionId || !this.hostDeviceId) return;
    this.socket?.emit('signal:host-ready', {
      type: 'ready',
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId: this.sessionId,
      senderDeviceId: this.hostDeviceId,
      targetRole: 'display',
      status: 'host-ready',
    });
  }

  private async renegotiate(): Promise<void> {
    const pc = this.pc;
    if (!pc || !this.socket?.connected || !this.sessionId || !this.hostDeviceId) return;
    if (this.offerStarted) return;
    this.offerStarted = true;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.socket.emit('signal:offer', {
        type: 'offer',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId: this.sessionId,
        senderDeviceId: this.hostDeviceId,
        targetRole: 'display',
        sdp: offer.sdp ?? '',
      });
      if (this.state === 'waiting-for-display') this.setState('connecting');
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Offer failed';
      this.offerStarted = false;
      this.emit();
    }
  }

  private async handleAnswer(payload: unknown): Promise<void> {
    const pc = this.pc;
    if (!pc || !isRecord(payload) || typeof payload.sdp !== 'string') return;
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
      this.remoteDescriptionSet = true;
      for (const candidate of this.pendingRemoteIce.splice(0)) {
        await pc.addIceCandidate(candidate).catch(() => undefined);
      }
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Answer failed';
      this.emit();
    }
  }

  private async handleRemoteIce(payload: unknown): Promise<void> {
    const pc = this.pc;
    if (!pc || !isRecord(payload) || typeof payload.candidate !== 'string') return;
    const candidate: RTCIceCandidateInit = {
      candidate: payload.candidate,
      sdpMid: typeof payload.sdpMid === 'string' ? payload.sdpMid : undefined,
      sdpMLineIndex: typeof payload.sdpMLineIndex === 'number' ? payload.sdpMLineIndex : undefined,
    };
    if (!this.remoteDescriptionSet) {
      this.pendingRemoteIce.push(candidate);
      return;
    }
    await pc.addIceCandidate(candidate).catch(() => undefined);
  }

  private async requestJson<T = { ok?: boolean; error?: string }>(
    routePath: string,
    options: { method?: string; token?: string; body?: unknown } = {}
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.baseUrl}${routePath}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) {
      const message = isRecord(json) && typeof json.error === 'string' ? json.error : `HTTP ${res.status}`;
      throw new Error(message);
    }
    return json as T;
  }

  private setState(state: PhoneHostState): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Listener errors must not break the adapter.
      }
    }
  }
}

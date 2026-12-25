import { io, type Socket } from 'socket.io-client';
import {
  SESSION_PROTOCOL_VERSION,
  type ClientTelemetryReport,
} from '../../../../shared/session/protocol.js';
import {
  captureCanvasStream,
  captureDisplayStream,
  stopMediaStream,
} from './captureAdapter.js';
import {
  BitrateHysteresisController,
  QUALITY_PROFILES,
  type QualityProfile,
  type QualityProfileId,
  type RtcDiagnosticsSnapshot,
} from './qualityProfiles.js';

export interface LaptopHostStartOptions {
  canvas?: HTMLCanvasElement;
  useDisplayFallback?: boolean;
  gameId: string;
  qualityProfile: QualityProfileId;
  aspectRatio?: number;
  /** API origin. Defaults to window.location.origin. */
  baseUrl?: string;
  /** TTL for the display join token (30..3600 seconds). */
  displayTokenTtlSeconds?: number;
}

export type LaptopHostState =
  | 'idle'
  | 'starting'
  | 'waiting-for-display'
  | 'connecting'
  | 'streaming'
  | 'stopped'
  | 'error';

export interface LaptopHostSnapshot {
  state: LaptopHostState;
  sessionId: string | null;
  hostDeviceId: string | null;
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  gameId: string | null;
  qualityProfile: QualityProfileId;
  aspectRatio: number | null;
  captureMode: 'canvas' | 'display' | null;
  error: string | null;
  errorCode: string | null;
}

export type LaptopHostListener = (snapshot: LaptopHostSnapshot) => void;

export interface SessionParticipant {
  deviceId: string;
  role: 'host' | 'display' | 'controller' | 'observer';
  deviceLabel?: string;
  connected: boolean;
  socketId: string | null;
  joinedAt: number;
  lastSeenAt: number;
}

interface CreateSessionResponse {
  ok: boolean;
  sessionId?: string;
  hostDeviceId?: string;
  hostToken?: string;
  pairingCode?: string;
  pairingExpiresAt?: number;
  error?: string;
}

interface GetSessionResponse {
  ok: boolean;
  session?: {
    sessionId: string;
    pairingExpiresAt?: number;
    devices?: SessionParticipant[];
  };
  error?: string;
}

interface MintTokenResponse {
  ok: boolean;
  deviceId?: string;
  joinToken?: string;
  expiresAt?: number;
  error?: string;
}

interface TurnResponse {
  ok: boolean;
  iceServers?: RTCIceServer[];
  error?: string;
}

const STATS_POLL_MS = 2_000;
const ELECTRIC_WS_PATH = '/socket.io';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Laptop host adapter for Phase 2: captures a canvas (or screen fallback),
 * creates a Project 1 session, and publishes the stream to one display/TV
 * receiver over WebRTC via /session-signal.
 */
export class LaptopHostAdapter {
  private state: LaptopHostState = 'idle';
  private error: string | null = null;
  private errorCode: string | null = null;
  private sessionId: string | null = null;
  private hostDeviceId: string | null = null;
  private hostToken: string | null = null;
  private pairingCode: string | null = null;
  private pairingExpiresAt: number | null = null;
  private displayDeviceId: string | null = null;
  private displayToken: string | null = null;
  private gameId: string | null = null;
  private profile: QualityProfile = QUALITY_PROFILES.balanced;
  private aspectRatio: number | null = null;
  private captureMode: 'canvas' | 'display' | null = null;
  private baseUrl = '';
  private signalUrl = '';

  private stream: MediaStream | null = null;
  private pc: RTCPeerConnection | null = null;
  private socket: Socket | null = null;
  private bitrate: BitrateHysteresisController;
  private diagnostics: RtcDiagnosticsSnapshot | null = null;
  private statsTimer: number | null = null;
  private listeners = new Set<LaptopHostListener>();
  private peerListeners = new Set<() => void>();

  private offerStarted = false;
  private remoteDescriptionSet = false;
  private pendingRemoteIce: RTCIceCandidateInit[] = [];
  private connectedAtMs = 0;
  private reconnectCount = 0;
  private prevPacketsLost = 0;
  private prevFramesSent = 0;
  private turnExpiresAt: number | null = null;

  constructor() {
    this.bitrate = new BitrateHysteresisController(this.profile);
  }

  getState(): LaptopHostSnapshot {
    return {
      state: this.state,
      sessionId: this.sessionId,
      hostDeviceId: this.hostDeviceId,
      pairingCode: this.pairingCode,
      pairingExpiresAt: this.pairingExpiresAt,
      gameId: this.gameId,
      qualityProfile: this.profile.id,
      aspectRatio: this.aspectRatio,
      captureMode: this.captureMode,
      error: this.error,
      errorCode: this.errorCode,
    };
  }

  getDiagnostics(): RtcDiagnosticsSnapshot | null {
    return this.diagnostics;
  }

  /** Active session ID, or null when no session is running. */
  getSessionId(): string | null {
    return this.sessionId;
  }

  /** Host bearer token for authenticated host REST requests. */
  getHostToken(): string | null {
    return this.hostToken;
  }

  /** Temporary 6-character pairing code returned by POST /api/sessions. */
  getPairingCode(): string | null {
    return this.pairingCode;
  }

  /** Short-lived display join token for the TV page. Null until start succeeds. */
  getDisplayToken(): string | null {
    return this.displayToken;
  }

  subscribe(listener: LaptopHostListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribePeerEvents(listener: () => void): () => void {
    this.peerListeners.add(listener);
    return () => {
      this.peerListeners.delete(listener);
    };
  }

  async fetchParticipants(): Promise<SessionParticipant[]> {
    if (!this.sessionId || !this.hostToken) return [];
    const res = await this.requestJson<GetSessionResponse>(
      `/api/sessions/${encodeURIComponent(this.sessionId)}`,
      {
        method: 'GET',
        token: this.hostToken,
      }
    );
    if (!res.ok || !res.session) {
      throw new Error(res.error ?? 'Failed to fetch participants');
    }
    if (typeof res.session.pairingExpiresAt === 'number') {
      this.pairingExpiresAt = res.session.pairingExpiresAt;
    }
    return Array.isArray(res.session.devices) ? res.session.devices : [];
  }

  async revokeDevice(deviceId: string): Promise<void> {
    if (!this.sessionId || !this.hostToken) {
      throw new Error('No active session');
    }
    const res = await this.requestJson<{ ok: boolean; error?: string }>(
      `/api/sessions/${encodeURIComponent(this.sessionId)}/revoke`,
      {
        method: 'POST',
        token: this.hostToken,
        body: { deviceId },
      }
    );
    if (!res.ok) {
      throw new Error(res.error ?? 'Failed to revoke device');
    }
  }

  async start(options: LaptopHostStartOptions): Promise<LaptopHostSnapshot> {
    if (this.state !== 'idle' && this.state !== 'stopped' && this.state !== 'error') {
      throw new Error('LaptopHostAdapter is already running');
    }

    this.resetRuntime();
    this.profile = QUALITY_PROFILES[options.qualityProfile];
    this.bitrate = new BitrateHysteresisController(this.profile);
    this.gameId = options.gameId;
    this.aspectRatio = options.aspectRatio ?? null;
    const origin =
      options.baseUrl ??
      (typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'http://127.0.0.1:3000');
    this.baseUrl = origin.replace(/\/+$/, '');
    this.signalUrl = `${this.baseUrl}/session-signal`;
    this.setSnapshot('starting', null, null);

    try {
      // 1. Capture media before creating a session.
      if (options.useDisplayFallback) {
        this.stream = await captureDisplayStream(this.profile.fps);
        this.captureMode = 'display';
      } else if (options.canvas) {
        this.stream = captureCanvasStream(options.canvas, this.profile.fps);
        this.captureMode = 'canvas';
      } else {
        throw new Error('No canvas or display fallback selected');
      }

      const videoTrack = this.stream.getVideoTracks()[0];
      if (!videoTrack) throw new Error('Capture stream has no video track');
      await this.applyTrackConstraints(videoTrack);
      for (const track of this.stream.getTracks()) {
        track.addEventListener('ended', () => this.handleTrackEnded(track.kind));
      }

      // 2. Create session and mint a short-lived display join token.
      const created = await this.requestJson<CreateSessionResponse>('/api/sessions', {
        method: 'POST',
        body: {
          gameId: options.gameId,
          hostType: 'laptop',
          supportedTransports: ['webrtc', 'turn-relay'],
        },
      });
      if (!created.ok || !created.sessionId || !created.hostDeviceId || !created.hostToken) {
        throw new Error(created.error ?? 'Session creation failed');
      }
      this.sessionId = created.sessionId;
      this.hostDeviceId = created.hostDeviceId;
      this.hostToken = created.hostToken;
      this.pairingCode = created.pairingCode ?? null;
      this.pairingExpiresAt =
        typeof created.pairingExpiresAt === 'number' ? created.pairingExpiresAt : null;

      const minted = await this.requestJson<MintTokenResponse>(
        `/api/sessions/${encodeURIComponent(created.sessionId)}/tokens`,
        {
          method: 'POST',
          token: created.hostToken,
          body: {
            role: 'display',
            ttlSeconds: Math.max(30, Math.min(3600, options.displayTokenTtlSeconds ?? 180)),
            deviceLabel: 'TV Display',
          },
        }
      );
      if (!minted.ok || !minted.joinToken || !minted.deviceId) {
        throw new Error(minted.error ?? 'Display token mint failed');
      }
      this.displayDeviceId = minted.deviceId;
      this.displayToken = minted.joinToken;

      // 3. ICE servers (TURN credentials when configured).
      const turn = await this.requestJson<TurnResponse>(
        `/api/sessions/${encodeURIComponent(created.sessionId)}/turn-credentials`,
        { method: 'POST', token: created.hostToken }
      );
      const iceServers = turn.ok && Array.isArray(turn.iceServers) ? turn.iceServers : [];

      // 4. Peer connection + signaling.
      this.createPeerConnection(iceServers);
      this.connectSignaling();
      this.setSnapshot('waiting-for-display', null, null);
      return this.getState();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Start failed';
      this.errorCode =
        err instanceof Error && 'code' in err && typeof err.code === 'string'
          ? err.code
          : 'START_FAILED';
      this.error = message;
      await this.stopInternal(false);
      this.setSnapshot('error', message, this.errorCode);
      throw err;
    }
  }

  setQualityProfile(profileId: QualityProfileId): void {
    const profile = QUALITY_PROFILES[profileId];
    this.profile = profile;
    this.bitrate.setProfile(profile);
    if (this.stream) {
      const videoTrack = this.stream.getVideoTracks()[0];
      if (videoTrack) void this.applyTrackConstraints(videoTrack).catch(() => undefined);
    }
    void this.applySenderParameters();
    this.emit();
  }

  async stop(): Promise<void> {
    const sessionId = this.sessionId;
    const token = this.hostToken;
    await this.stopInternal(true, sessionId, token);
    this.sessionId = null;
    this.hostDeviceId = null;
    this.hostToken = null;
    this.pairingCode = null;
    this.pairingExpiresAt = null;
    this.gameId = null;
    this.setSnapshot('stopped', null, null);
  }

  private async stopInternal(
    closeSession: boolean,
    sessionId: string | null = this.sessionId,
    token: string | null = this.hostToken
  ): Promise<void> {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      try {
        this.pc.close();
      } catch {
        // Ignore close errors.
      }
      this.pc = null;
    }
    stopMediaStream(this.stream);
    this.stream = null;
    this.captureMode = null;
    this.diagnostics = null;
    this.pendingRemoteIce = [];
    this.remoteDescriptionSet = false;
    this.offerStarted = false;

    if (closeSession && sessionId && token) {
      try {
        await this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/close`, {
          method: 'POST',
          token,
        });
      } catch {
        // Session may already be closed or expired.
      }
    }
  }

  private resetRuntime(): void {
    this.error = null;
    this.errorCode = null;
    this.sessionId = null;
    this.hostDeviceId = null;
    this.hostToken = null;
    this.pairingCode = null;
    this.pairingExpiresAt = null;
    this.displayDeviceId = null;
    this.displayToken = null;
    this.connectedAtMs = 0;
    this.reconnectCount = 0;
    this.prevPacketsLost = 0;
    this.prevFramesSent = 0;
    this.turnExpiresAt = null;
    this.diagnostics = null;
  }

  private createPeerConnection(iceServers: RTCIceServer[]): void {
    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;
    this.remoteDescriptionSet = false;
    this.pendingRemoteIce = [];

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        const sender = pc.addTrack(track, this.stream);
        if (track.kind === 'video') this.preferCodecs(sender);
      }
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
      if (!this.pc) return;
      const ct = pc.connectionState;
      if (ct === 'connected') {
        if (!this.connectedAtMs) this.connectedAtMs = Date.now();
        this.setSnapshot('streaming', null, null);
        void this.applySenderParameters();
      } else if (ct === 'disconnected' || ct === 'failed') {
        if (this.state === 'streaming') {
          this.reconnectCount += 1;
          this.setSnapshot('connecting', null, null);
          if (ct === 'failed' && this.socket?.connected) {
            void this.renegotiate(true);
          }
        }
      }
    };
  }

  private preferCodecs(sender: RTCRtpSender): void {
    try {
      const caps = RTCRtpSender.getCapabilities?.('video');
      if (!caps || caps.codecs.length === 0) return;
      const rank = (mime: string): number => {
        const m = mime.toLowerCase();
        if (m.includes('h264')) return 0;
        if (m.includes('vp8')) return 1;
        return 2;
      };
      const ordered = [...caps.codecs].sort((a, b) => rank(a.mimeType) - rank(b.mimeType));
      const transceiver = this.pc
        ?.getTransceivers()
        .find((t) => t.sender === sender);
      if (transceiver && typeof transceiver.setCodecPreferences === 'function') {
        transceiver.setCodecPreferences(ordered);
      }
    } catch {
      // Codec preference is best-effort.
    }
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
        deviceLabel: 'Laptop Host',
      },
    });
    this.socket = socket;

    socket.on('connect', () => {
      if (this.state === 'connecting') this.reconnectCount += 1;
      this.emitHostReady();
    });

    socket.on('session:joined', () => {
      this.emitHostReady();
      this.notifyPeerChange();
    });

    socket.on('session:peer-joined', (payload: unknown) => {
      if (isRecord(payload) && payload.role === 'display') {
        this.emitHostReady();
        void this.renegotiate(false);
      }
      this.notifyPeerChange();
    });

    socket.on('session:peer-left', () => {
      this.notifyPeerChange();
    });

    socket.on('signal:display-ready', (payload: unknown) => {
      if (isRecord(payload) && typeof payload.senderDeviceId === 'string') {
        this.displayDeviceId = payload.senderDeviceId;
      }
      void this.renegotiate(false);
      this.notifyPeerChange();
    });

    socket.on('signal:answer', (payload: unknown) => {
      void this.handleAnswer(payload);
    });

    socket.on('signal:ice', (payload: unknown) => {
      void this.handleRemoteIce(payload);
    });

    socket.on('signal:ice-restart', () => {
      void this.renegotiate(true);
    });

    socket.on('signal:session-closed', () => {
      this.error = 'Session was closed';
      this.errorCode = 'SESSION_CLOSED';
      void this.stopInternal(false);
      this.setSnapshot('stopped', this.error, this.errorCode);
    });

    socket.on('signal:error', (payload: unknown) => {
      const code = isRecord(payload) && typeof payload.code === 'string' ? payload.code : 'SIGNAL_ERROR';
      const message = isRecord(payload) && typeof payload.message === 'string' ? payload.message : code;
      if (code === 'TOKEN_REVOKED' || code === 'SESSION_EXPIRED') {
        this.error = message;
        this.errorCode = code;
        void this.stopInternal(false);
        this.setSnapshot('error', message, code);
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

  private async renegotiate(iceRestart: boolean): Promise<void> {
    const pc = this.pc;
    if (!pc || !this.socket?.connected || !this.sessionId || !this.hostDeviceId) return;
    if (!iceRestart && this.offerStarted) return;
    if (!iceRestart) this.offerStarted = true;
    try {
      if (iceRestart) pc.restartIce();
      const offer = await pc.createOffer({ iceRestart });
      await pc.setLocalDescription(offer);
      this.socket.emit('signal:offer', {
        type: 'offer',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId: this.sessionId,
        senderDeviceId: this.hostDeviceId,
        targetRole: 'display',
        sdp: offer.sdp ?? '',
      });
      if (this.state === 'waiting-for-display') this.setSnapshot('connecting', null, null);
      this.startStatsPolling();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Offer failed';
      this.errorCode = 'OFFER_FAILED';
      if (!iceRestart) this.offerStarted = false;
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
      await this.applySenderParameters();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Answer failed';
      this.errorCode = 'ANSWER_FAILED';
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

  private handleTrackEnded(kind: string): void {
    this.error = `Capture ${kind} track ended`;
    this.errorCode = 'TRACK_ENDED';
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.state !== 'stopped') {
      this.setSnapshot('error', this.error, this.errorCode);
    }
  }

  private async applyTrackConstraints(track: MediaStreamTrack): Promise<void> {
    if (typeof track.applyConstraints !== 'function') return;
    const constraints: MediaTrackConstraints = {
      width: { ideal: this.profile.width },
      height: { ideal: this.profile.height },
      frameRate: { ideal: this.profile.fps, max: this.profile.fps },
    };
    if (this.aspectRatio) constraints.aspectRatio = this.aspectRatio;
    try {
      await track.applyConstraints(constraints);
    } catch {
      // Constraints are best-effort; the capture stream keeps its native size.
    }
  }

  private async applySenderParameters(): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    const senders = pc.getSenders().filter((s) => s.track?.kind === 'video');
    for (const sender of senders) {
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        for (const encoding of params.encodings) {
          encoding.maxBitrate = this.bitrate.currentBitrateBps;
          encoding.maxFramerate = this.profile.fps;
        }
        await sender.setParameters(params);
      } catch {
        // Some browsers reject parameter changes before negotiation.
      }
    }
  }

  private startStatsPolling(): void {
    if (this.statsTimer !== null) return;
    this.statsTimer = window.setInterval(() => {
      void this.pollStats();
    }, STATS_POLL_MS);
  }

  private async pollStats(): Promise<void> {
    const pc = this.pc;
    if (!pc || !this.sessionId || !this.hostDeviceId) return;
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      return;
    }

    let rttMs = 0;
    let availableOutgoingBitrateBps = 0;
    let framesSent = 0;
    let framesDropped = 0;
    let packetsLost = 0;
    let jitterMs = 0;
    let fractionLost = 0;
    let bytesSent = 0;
    let bytesReceived = 0;
    let selectedCandidateType: RtcDiagnosticsSnapshot['selectedCandidateType'] = 'unknown';
    let transportProtocol: ClientTelemetryReport['transportProtocol'] = 'unknown';
    let codec = '';
    let outboundCodecId = '';

    const candidates = new Map<string, Record<string, unknown>>();
    let selectedPairId: string | null = null;

    report.forEach((stat) => {
      const s = stat as unknown as Record<string, unknown>;
      if (s.type === 'local-candidate' || s.type === 'remote-candidate') {
        candidates.set(String(s.id), s);
      } else if (s.type === 'transport' && typeof s.selectedCandidatePairId === 'string') {
        selectedPairId = s.selectedCandidatePairId;
        bytesSent = Math.max(bytesSent, num(s.bytesSent));
        bytesReceived = Math.max(bytesReceived, num(s.bytesReceived));
      }
    });

    let selectedPair: Record<string, unknown> | null = null;
    report.forEach((stat) => {
      const s = stat as unknown as Record<string, unknown>;
      if (s.type === 'candidate-pair') {
        if (
          (selectedPairId && s.id === selectedPairId) ||
          (!selectedPair && (s.selected === true || (s.nominated === true && s.state === 'succeeded')))
        ) {
          selectedPair = s;
        }
      }
    });

    if (selectedPair) {
      const pair = selectedPair as Record<string, unknown>;
      rttMs = num(pair.currentRoundTripTime) * 1000;
      availableOutgoingBitrateBps = num(pair.availableOutgoingBitrate);
      bytesSent = Math.max(bytesSent, num(pair.bytesSent));
      bytesReceived = Math.max(bytesReceived, num(pair.bytesReceived));
      const local = typeof pair.localCandidateId === 'string' ? candidates.get(pair.localCandidateId) : undefined;
      if (local) {
        const ct = String(local.candidateType ?? 'unknown');
        selectedCandidateType =
          ct === 'host' || ct === 'srflx' || ct === 'prflx' || ct === 'relay' ? ct : 'unknown';
        const proto = String(local.protocol ?? 'unknown').toLowerCase();
        transportProtocol = proto === 'udp' || proto === 'tcp' || proto === 'tls' ? proto : 'unknown';
      }
    }

    report.forEach((stat) => {
      const s = stat as unknown as Record<string, unknown>;
      if (s.type === 'outbound-rtp' && (s.kind === 'video' || s.mediaType === 'video')) {
        framesSent = num(s.framesSent);
        framesDropped = num(s.framesDropped);
        if (typeof s.codecId === 'string') outboundCodecId = s.codecId;
      } else if (s.type === 'remote-inbound-rtp' && (s.kind === 'video' || s.mediaType === 'video')) {
        packetsLost = num(s.packetsLost);
        jitterMs = num(s.jitter) * 1000;
        if (typeof s.roundTripTime === 'number' && rttMs === 0) rttMs = s.roundTripTime * 1000;
        fractionLost = num(s.fractionLost);
      } else if (s.type === 'codec' && outboundCodecId && s.id === outboundCodecId) {
        codec = String(s.mimeType ?? '');
      }
    });
    if (!codec) {
      report.forEach((stat) => {
        const s = stat as unknown as Record<string, unknown>;
        if (!codec && s.type === 'codec' && typeof s.mimeType === 'string' && s.mimeType.includes('video')) {
          codec = s.mimeType;
        }
      });
    }

    const deltaLost = Math.max(0, packetsLost - this.prevPacketsLost);
    const deltaSent = Math.max(0, framesSent - this.prevFramesSent);
    const packetLossPct =
      deltaSent > 0
        ? (deltaLost / (deltaSent + deltaLost)) * 100
        : Math.max(0, fractionLost) * 100;
    this.prevPacketsLost = packetsLost;
    this.prevFramesSent = framesSent;

    const targetBitrateBps = this.bitrate.update({ packetLossPct, rttMs });
    const connectionDurationMs = this.connectedAtMs ? Math.max(0, Date.now() - this.connectedAtMs) : 0;

    this.diagnostics = {
      rttMs,
      availableOutgoingBitrateBps,
      targetBitrateBps,
      framesSent,
      framesDropped,
      packetsLost,
      jitterMs,
      selectedCandidateType,
      codec,
      iceConnectionState: pc.iceConnectionState,
      connectionState: pc.connectionState,
    };
    this.emit();
    await this.applySenderParameters();
    await this.postTelemetry({
      rttMs,
      packetsLost,
      jitterMs,
      bytesSent,
      bytesReceived,
      selectedCandidateType,
      transportProtocol,
      iceState: pc.iceConnectionState,
      connectionDurationMs,
    });
  }

  private async postTelemetry(input: {
    rttMs: number;
    packetsLost: number;
    jitterMs: number;
    bytesSent: number;
    bytesReceived: number;
    selectedCandidateType: RtcDiagnosticsSnapshot['selectedCandidateType'];
    transportProtocol: ClientTelemetryReport['transportProtocol'];
    iceState: string;
    connectionDurationMs: number;
  }): Promise<void> {
    if (!this.sessionId || !this.hostDeviceId || !this.hostToken) return;
    const iceState = (
      ['new', 'checking', 'connected', 'completed', 'disconnected', 'failed', 'closed'] as const
    ).find((s) => s === input.iceState) ?? 'unknown';
    const report: ClientTelemetryReport = {
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId: this.sessionId,
      deviceId: this.hostDeviceId,
      role: 'host',
      iceState,
      selectedCandidateType: input.selectedCandidateType,
      transportProtocol: input.transportProtocol,
      rttMs: Math.max(0, Math.min(60000, input.rttMs)),
      packetsLost: Math.max(0, Math.floor(input.packetsLost)),
      jitterMs: Math.max(0, Math.min(60000, input.jitterMs)),
      bytesSent: Math.max(0, Math.floor(input.bytesSent)),
      bytesReceived: Math.max(0, Math.floor(input.bytesReceived)),
      reconnectCount: this.reconnectCount,
      connectionDurationMs: Math.max(0, input.connectionDurationMs),
      timestamp: Date.now(),
    };
    try {
      await this.requestJson(
        `/api/sessions/${encodeURIComponent(this.sessionId)}/telemetry`,
        { method: 'POST', token: this.hostToken, body: report }
      );
    } catch {
      // Telemetry is best-effort.
    }
    // Refresh TURN credentials before they expire on long sessions.
    if (this.turnExpiresAt && Date.now() / 1000 > this.turnExpiresAt - 60) {
      await this.refreshTurnCredentials();
    }
  }

  private async refreshTurnCredentials(): Promise<void> {
    if (!this.sessionId || !this.hostToken) return;
    try {
      const turn = await this.requestJson<TurnResponse>(
        `/api/sessions/${encodeURIComponent(this.sessionId)}/turn-credentials`,
        { method: 'POST', token: this.hostToken }
      );
      if (turn.ok && Array.isArray(turn.iceServers)) {
        this.turnExpiresAt = null;
        // New ICE credentials take effect on the next ICE restart.
      }
    } catch {
      // Best-effort refresh.
    }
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
      const err = isRecord(json) && typeof json.error === 'string' ? json.error : `HTTP ${res.status}`;
      const error = new Error(err) as Error & { code?: string };
      if (isRecord(json) && typeof json.code === 'string') error.code = json.code;
      throw error;
    }
    return json as T;
  }

  private setSnapshot(state: LaptopHostState, error: string | null, errorCode: string | null): void {
    this.state = state;
    this.error = error;
    this.errorCode = errorCode;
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

  private notifyPeerChange(): void {
    for (const listener of this.peerListeners) {
      try {
        listener();
      } catch {
        // Peer listener errors must not break signaling.
      }
    }
  }
}

import {
  RTCIceCandidate,
  RTCPeerConnection,
  RTCSessionDescription,
  type RTCDataChannel,
  type RTCIceServer,
} from 'werift';
import type { RtcIceCandidateInit } from '../../shared/events/index.js';
import { decodeFrame, type InputFrame } from '../../shared/library/inputFrame.js';
import { RtcDataPacketSchema, type RtcDataPacket } from '../../shared/schemas/index.js';

interface ManagedPeer {
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  remoteDescSet: boolean;
  pendingCandidates: RtcIceCandidateInit[];
}

/** ICE candidates cannot pile up without limit; a broken client would grow memory. */
const MAX_PENDING_CANDIDATES = 64;
/** Candidates that arrive before the offer are held this long, then dropped. */
const EARLY_CANDIDATE_TTL_MS = 30_000;
const MAX_EARLY_CANDIDATES = 32;
/** A peer stuck in "disconnected" is closed after this long. */
const DISCONNECTED_GRACE_MS = 10_000;

interface EarlyCandidates {
  at: number;
  list: RtcIceCandidateInit[];
}

export class WebRtcPeerManager {
  private readonly peers = new Map<string, ManagedPeer>();
  private readonly earlyCandidates = new Map<string, EarlyCandidates>();
  private readonly iceServers: RTCIceServer[];

  constructor(options: { iceServers?: RTCIceServer[] } = {}) {
    this.iceServers = options.iceServers ?? [];
  }

  async handleOffer(params: {
    socketId: string;
    sdp: string;
    onAnswer: (answer: { sdp: string; type: 'answer' }) => void;
    onIceCandidate: (candidate: RtcIceCandidateInit | null) => void;
    onPacket: (packet: RtcDataPacket) => void;
    onFrame: (frame: InputFrame) => void;
    onChannelState?: (open: boolean) => void;
  }): Promise<void> {
    // ICE that arrived before this offer belongs to it: carry it over the close.
    const early = this.takeEarlyCandidates(params.socketId);
    this.closePeer(params.socketId);

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry: ManagedPeer = {
      pc,
      channel: null,
      remoteDescSet: false,
      pendingCandidates: early.slice(0, MAX_PENDING_CANDIDATES),
    };
    this.peers.set(params.socketId, entry);

    pc.onicecandidate = ({ candidate }) => {
      // Only the live peer may speak: a replaced offer must not send stale ICE.
      if (this.peers.get(params.socketId) !== entry) return;
      if (!candidate) {
        params.onIceCandidate(null);
        return;
      }
      params.onIceCandidate({
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    };

    pc.onconnectionstatechange = () => {
      if (this.peers.get(params.socketId) !== entry) return;
      const state = pc.connectionState;
      if (state === 'failed' || state === 'closed') {
        this.closePeer(params.socketId);
        return;
      }
      if (state === 'disconnected') {
        // A short drop can recover; a long one would otherwise linger until disconnect.
        setTimeout(() => {
          if (this.peers.get(params.socketId) !== entry) return;
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            this.closePeer(params.socketId);
          }
        }, DISCONNECTED_GRACE_MS).unref?.();
      }
    };

    pc.ondatachannel = ({ channel }) => {
      entry.channel = channel;
      channel.onopen = () => {
        params.onChannelState?.(true);
      };
      channel.onclose = () => {
        params.onChannelState?.(false);
      };
      channel.onmessage = ({ data }) => {
        try {
          if (typeof data !== 'string') {
            const frame = data instanceof Blob ? null : decodeFrame(data);
            if (frame) params.onFrame(frame);
            return;
          }
          const parsedJson: unknown = JSON.parse(data);
          const validated = RtcDataPacketSchema.safeParse(parsedJson);
          if (validated.success) {
            if (validated.data.t === 'k') {
              if (channel.readyState === 'open') {
                channel.send(JSON.stringify(validated.data));
              }
              return;
            }
            params.onPacket(validated.data);
          }
        } catch {
          // Drop malformed unreliable datagram without blocking
        }
      };
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(params.sdp, 'offer'));
      entry.remoteDescSet = true;

      for (const pending of entry.pendingCandidates) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(pending));
        } catch {
          // Ignore stale/unsupported candidate formats
        }
      }
      entry.pendingCandidates.length = 0;

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (this.peers.get(params.socketId) === entry && answer.sdp) {
        params.onAnswer({ sdp: answer.sdp, type: 'answer' });
      }
    } catch (err) {
      this.closePeer(params.socketId);
      throw err;
    }
  }

  async handleIce(socketId: string, candidate: RtcIceCandidateInit | null): Promise<void> {
    if (!candidate || !candidate.candidate) return;
    const entry = this.peers.get(socketId);

    if (!entry) {
      // The offer may still be on the wire; keep a short, bounded list for it.
      this.storeEarlyCandidate(socketId, candidate);
      return;
    }

    if (!entry.remoteDescSet) {
      if (entry.pendingCandidates.length < MAX_PENDING_CANDIDATES) {
        entry.pendingCandidates.push(candidate);
      }
      return;
    }

    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore transient ICE candidate failures
    }
  }

  private storeEarlyCandidate(socketId: string, candidate: RtcIceCandidateInit): void {
    const now = Date.now();
    let bucket = this.earlyCandidates.get(socketId);
    if (!bucket || now - bucket.at > EARLY_CANDIDATE_TTL_MS) {
      bucket = { at: now, list: [] };
      this.earlyCandidates.set(socketId, bucket);
    }
    bucket.at = now;
    if (bucket.list.length < MAX_EARLY_CANDIDATES) bucket.list.push(candidate);
  }

  private takeEarlyCandidates(socketId: string): RtcIceCandidateInit[] {
    const bucket = this.earlyCandidates.get(socketId);
    if (!bucket) return [];
    this.earlyCandidates.delete(socketId);
    if (Date.now() - bucket.at > EARLY_CANDIDATE_TTL_MS) return [];
    return bucket.list;
  }

  getOpenChannelCount(): number {
    let count = 0;
    for (const entry of this.peers.values()) {
      if (entry.channel?.readyState === 'open') count += 1;
    }
    return count;
  }

  peerCount(): number {
    return this.peers.size;
  }

  closePeer(socketId: string): void {
    this.earlyCandidates.delete(socketId);
    const existing = this.peers.get(socketId);
    if (!existing) return;
    this.peers.delete(socketId);
    existing.pc.onicecandidate = null;
    existing.pc.onconnectionstatechange = null;
    try {
      existing.channel?.close();
    } catch {
      // Ignore close errors
    }
    try {
      void existing.pc.close();
    } catch {
      // Ignore close errors
    }
  }

  /** Drops early candidates whose socket never sent an offer. */
  sweepEarlyCandidates(now = Date.now()): void {
    for (const [socketId, bucket] of this.earlyCandidates) {
      if (now - bucket.at > EARLY_CANDIDATE_TTL_MS) this.earlyCandidates.delete(socketId);
    }
  }

  closeAll(): void {
    for (const socketId of [...this.peers.keys()]) {
      this.closePeer(socketId);
    }
    this.earlyCandidates.clear();
  }
}

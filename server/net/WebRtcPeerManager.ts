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

export class WebRtcPeerManager {
  private readonly peers = new Map<string, ManagedPeer>();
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
    this.closePeer(params.socketId);

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry: ManagedPeer = {
      pc,
      channel: null,
      remoteDescSet: false,
      pendingCandidates: [],
    };
    this.peers.set(params.socketId, entry);

    pc.onicecandidate = ({ candidate }) => {
      if (!this.peers.has(params.socketId)) return;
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
    const entry = this.peers.get(socketId);
    if (!entry || !candidate || !candidate.candidate) return;

    if (!entry.remoteDescSet) {
      entry.pendingCandidates.push(candidate);
      return;
    }

    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore transient ICE candidate failures
    }
  }

  getOpenChannelCount(): number {
    let count = 0;
    for (const entry of this.peers.values()) {
      if (entry.channel?.readyState === 'open') count += 1;
    }
    return count;
  }

  closePeer(socketId: string): void {
    const existing = this.peers.get(socketId);
    if (!existing) return;
    this.peers.delete(socketId);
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

  closeAll(): void {
    for (const socketId of [...this.peers.keys()]) {
      this.closePeer(socketId);
    }
  }
}

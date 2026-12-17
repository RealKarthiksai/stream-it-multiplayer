import type { RtcIceCandidateInit } from '../../../../shared/events/index.js';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 15_000;
/** An offer the server never answers fires no event on the peer, so it needs its own limit. */
const OPEN_TIMEOUT_MS = 15_000;

export function retryDelayMs(attempt: number): number {
  return Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** attempt);
}

interface RtcInputLinkOptions {
  createPeer: () => RTCPeerConnection;
  sendOffer: (sdp: string) => void;
  sendCandidate: (candidate: RtcIceCandidateInit) => void;
  /** The open channel, or null while there is none and input must use Socket.IO. */
  onChannel: (channel: RTCDataChannel | null) => void;
  onMessage: (text: string) => void;
}

/**
 * Keeps one unordered, no-retransmit data channel to the server alive, re-offering with capped
 * backoff after a failure. At most one peer exists at a time.
 */
export class RtcInputLink {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;

  constructor(private readonly options: RtcInputLinkOptions) {}

  start(): void {
    const pc = this.options.createPeer();
    const dc = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    this.pc = pc;
    this.dc = dc;
    const fail = () => {
      if (this.pc === pc) this.retry();
    };
    this.setTimer(fail, OPEN_TIMEOUT_MS);

    dc.onopen = () => {
      if (this.pc !== pc) return;
      this.clearTimer();
      this.attempt = 0;
      this.options.onChannel(dc);
    };
    dc.onmessage = (event) => {
      if (this.pc === pc && typeof event.data === 'string') this.options.onMessage(event.data);
    };
    dc.onclose = fail;
    dc.onerror = fail;
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') fail();
    };
    pc.onicecandidate = ({ candidate }) => {
      if (this.pc !== pc || !candidate) return;
      this.options.sendCandidate({
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    };
    void this.offer(pc).catch(fail);
  }

  async acceptAnswer(sdp: string): Promise<void> {
    try {
      await this.pc?.setRemoteDescription({ type: 'answer', sdp });
    } catch {
      // An answer to an earlier offer; the open timeout covers a link that never completes
    }
  }

  async acceptCandidate(candidate: RTCIceCandidateInit | null): Promise<void> {
    if (!candidate) return;
    try {
      await this.pc?.addIceCandidate(candidate);
    } catch {
      // Ignore stale ICE candidates
    }
  }

  /**
   * Restarts the negotiation soon without growing the backoff. The server uses this
   * when an offer raced the join handshake: retrying at once is cheap and correct.
   */
  retrySoon(delayMs = 300): void {
    if (!this.pc) return;
    this.clearTimer();
    this.setTimer(() => {
      if (!this.pc) return;
      this.stop();
      this.start();
    }, delayMs);
  }

  stop(): void {
    this.clearTimer();
    const { pc, dc } = this;
    this.pc = null;
    this.dc = null;
    this.options.onChannel(null);
    dc?.close();
    pc?.close();
  }

  private async offer(pc: RTCPeerConnection): Promise<void> {
    const offer = await pc.createOffer();
    if (this.pc !== pc) return;
    await pc.setLocalDescription(offer);
    if (this.pc === pc && offer.sdp) this.options.sendOffer(offer.sdp);
  }

  private retry(): void {
    this.stop();
    this.setTimer(() => this.start(), retryDelayMs(this.attempt));
    this.attempt += 1;
  }

  private setTimer(run: () => void, ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      run();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}

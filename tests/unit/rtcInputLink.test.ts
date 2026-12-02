import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RtcInputLink, retryDelayMs } from '../../apps/controller/src/utils/RtcInputLink.js';

class FakeChannel {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close() {
    this.onclose?.();
  }
}

class FakePeer {
  static live = 0;
  static all: FakePeer[] = [];
  connectionState = 'new';
  onconnectionstatechange: (() => void) | null = null;
  readonly channel = new FakeChannel();
  constructor() {
    FakePeer.live += 1;
    FakePeer.all.push(this);
  }
  createDataChannel() {
    return this.channel;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'sdp' };
  }
  async setLocalDescription() {}
  close() {
    FakePeer.live -= 1;
  }
  fail() {
    this.connectionState = 'failed';
    this.onconnectionstatechange?.();
  }
}

describe('RtcInputLink', () => {
  let link: RtcInputLink;
  let channels: unknown[];
  let offers: number;
  const last = () => FakePeer.all.at(-1)!;

  beforeEach(() => {
    vi.useFakeTimers();
    FakePeer.live = 0;
    FakePeer.all = [];
    channels = [];
    offers = 0;
    link = new RtcInputLink({
      createPeer: () => new FakePeer() as unknown as RTCPeerConnection,
      sendOffer: () => {
        offers += 1;
      },
      sendCandidate: () => undefined,
      onChannel: (channel) => channels.push(channel),
      onMessage: () => undefined,
    });
    link.start();
  });

  afterEach(() => {
    link.stop();
    vi.useRealTimers();
  });

  it('backs off from 1 s to a 15 s cap', () => {
    expect([0, 1, 2, 3, 4, 50].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });

  it('falls back at once and re-offers with a growing delay, one peer at a time', async () => {
    last().channel.onopen?.();
    expect(channels.at(-1)).toBe(last().channel);

    // Closing a channel also errors it and fails the peer: still one retry
    const first = last();
    first.channel.onerror?.();
    first.channel.onclose?.();
    first.fail();
    expect(channels.at(-1)).toBeNull();
    expect(FakePeer.live).toBe(0);
    await vi.advanceTimersByTimeAsync(999);
    expect(FakePeer.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakePeer.all).toHaveLength(2);
    expect(offers).toBe(2);

    last().fail();
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakePeer.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakePeer.all).toHaveLength(3);
    expect(FakePeer.live).toBe(1);

    last().channel.onopen?.();
    last().channel.onclose?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakePeer.all).toHaveLength(4);
  });

  it('re-offers when an offer is never answered', async () => {
    await vi.advanceTimersByTimeAsync(16_000);
    expect(FakePeer.all).toHaveLength(2);
    expect(FakePeer.live).toBe(1);
  });

  it('never re-offers after stop, even with a retry pending', async () => {
    last().fail();
    link.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakePeer.all).toHaveLength(1);
    expect(FakePeer.live).toBe(0);
  });
});

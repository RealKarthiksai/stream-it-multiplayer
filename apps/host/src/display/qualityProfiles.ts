/**
 * Initial quality hypotheses for host-to-TV streaming.
 * These are starting values only: benchmark on real networks and Cast hardware
 * before treating them as tuned defaults.
 */
export type QualityProfileId = 'low' | 'balanced' | 'high';

export interface QualityProfile {
  id: QualityProfileId;
  label: string;
  width: number;
  height: number;
  fps: number;
  maxBitrateBps: number;
}

export const QUALITY_PROFILES: Record<QualityProfileId, QualityProfile> = {
  low: { id: 'low', label: '720p30', width: 1280, height: 720, fps: 30, maxBitrateBps: 1_500_000 },
  balanced: { id: 'balanced', label: '720p60', width: 1280, height: 720, fps: 60, maxBitrateBps: 3_000_000 },
  high: { id: 'high', label: '1080p60', width: 1920, height: 1080, fps: 60, maxBitrateBps: 6_000_000 },
};

export interface RtcDiagnosticsSnapshot {
  rttMs: number;
  availableOutgoingBitrateBps: number;
  targetBitrateBps: number;
  framesSent: number;
  framesDropped: number;
  packetsLost: number;
  jitterMs: number;
  selectedCandidateType: 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown';
  codec: string;
  iceConnectionState: string;
  connectionState: string;
}

export interface BitrateSample {
  /** Packet loss for this sample, in percent (0..100). */
  packetLossPct: number;
  rttMs: number;
}

export const MIN_BITRATE_BPS = 300_000;
const DEGRADED_PACKET_LOSS_PCT = 3;
const DEGRADED_RTT_MS = 180;
const STEP_DOWN_FACTOR = 0.75;
const STEP_UP_FACTOR = 1.15;
const DEGRADED_STREAK_TO_STEP_DOWN = 2;
const CLEAN_STREAK_TO_STEP_UP = 4;

/**
 * Adjusts the target video bitrate from RTC stats samples.
 * Steps down 25% after 2 degraded samples (loss > 3% or RTT > 180 ms) and
 * steps up 15% after 4 clean samples. Clamped to [300 kbps, profile.maxBitrateBps].
 */
export class BitrateHysteresisController {
  private profile: QualityProfile;
  private bitrateBps: number;
  private degradedStreak = 0;
  private cleanStreak = 0;

  constructor(profile: QualityProfile) {
    this.profile = profile;
    this.bitrateBps = profile.maxBitrateBps;
  }

  get currentBitrateBps(): number {
    return this.bitrateBps;
  }

  get maxBitrateBps(): number {
    return this.profile.maxBitrateBps;
  }

  setProfile(profile: QualityProfile): number {
    this.profile = profile;
    this.bitrateBps = this.clamp(profile.maxBitrateBps);
    this.degradedStreak = 0;
    this.cleanStreak = 0;
    return this.bitrateBps;
  }

  reset(): void {
    this.bitrateBps = this.clamp(this.profile.maxBitrateBps);
    this.degradedStreak = 0;
    this.cleanStreak = 0;
  }

  update(sample: BitrateSample): number {
    const degraded =
      sample.packetLossPct > DEGRADED_PACKET_LOSS_PCT ||
      sample.rttMs > DEGRADED_RTT_MS;

    if (degraded) {
      this.cleanStreak = 0;
      this.degradedStreak += 1;
      if (this.degradedStreak >= DEGRADED_STREAK_TO_STEP_DOWN) {
        this.bitrateBps = this.clamp(Math.floor(this.bitrateBps * STEP_DOWN_FACTOR));
        this.degradedStreak = 0;
      }
    } else {
      this.degradedStreak = 0;
      this.cleanStreak += 1;
      if (this.cleanStreak >= CLEAN_STREAK_TO_STEP_UP) {
        this.bitrateBps = this.clamp(Math.floor(this.bitrateBps * STEP_UP_FACTOR));
        this.cleanStreak = 0;
      }
    }

    return this.bitrateBps;
  }

  private clamp(value: number): number {
    return Math.max(MIN_BITRATE_BPS, Math.min(this.profile.maxBitrateBps, value));
  }
}

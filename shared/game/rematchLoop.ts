export type RematchParticipantRole = 'player' | 'spectator';

export class RematchLoop {
  private readonly participants = new Map<string, RematchParticipantRole>();
  private readonly votes = new Set<string>();
  private countdownMs = 0;
  private startPending = false;
  private readonly countdownLengthMs = 5_000;

  registerParticipant(participantId: string, role: RematchParticipantRole): void {
    this.participants.set(participantId, role);
  }

  vote(participantId: string): boolean {
    if (this.votes.has(participantId)) return false;
    if (!this.participants.has(participantId)) return false;
    this.votes.add(participantId);
    if (this.countdownMs === 0 && !this.startPending) {
      this.countdownMs = this.countdownLengthMs;
    }
    return true;
  }

  requestRematch(participantId: string, role: RematchParticipantRole): boolean {
    this.registerParticipant(participantId, role);
    return this.vote(participantId);
  }

  tick(deltaMs: number): void {
    if (this.countdownMs <= 0 || this.startPending) return;
    this.countdownMs = Math.max(0, this.countdownMs - Math.max(0, deltaMs));
    if (this.countdownMs === 0) this.startPending = true;
  }

  getCountdownSeconds(): number {
    if (this.countdownMs <= 0) return this.startPending ? 0 : 0;
    return Math.ceil(this.countdownMs / 1000);
  }

  consumeStart(): boolean {
    if (!this.startPending) return false;
    this.startPending = false;
    this.countdownMs = 0;
    return true;
  }

  canAct(participantId: string): boolean {
    return this.participants.has(participantId);
  }

  reset(): void {
    this.votes.clear();
    this.countdownMs = 0;
    this.startPending = false;
  }
}

export interface BakeOffInputs {
  rematch5Rate: number;
  firstFunSeconds: number;
  phoneNativeValue: number;
  participation: number;
  clipWorthiness: number;
  precisionTolerance: number;
  buildCost: number;
  uniqueness: number;
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

export function computeBakeOffScore(inputs: BakeOffInputs): number {
  const fastFun = 1 - clamp(inputs.firstFunSeconds / 60);
  const lowerCost = 1 - clamp(inputs.buildCost);
  return (
    clamp(inputs.rematch5Rate) * 0.25 +
    fastFun * 0.15 +
    clamp(inputs.phoneNativeValue) * 0.15 +
    clamp(inputs.participation) * 0.15 +
    clamp(inputs.clipWorthiness) * 0.10 +
    clamp(inputs.precisionTolerance) * 0.08 +
    lowerCost * 0.05 +
    clamp(inputs.uniqueness) * 0.07
  );
}

export interface BakeOffCandidate {
  id: string;
  score: number;
  medianTimeToFirstFunSeconds: number;
}

export function rankBakeOffCandidates(
  candidates: readonly BakeOffCandidate[]
): BakeOffCandidate[] {
  return [...candidates].sort((left, right) =>
    right.score - left.score ||
    left.medianTimeToFirstFunSeconds - right.medianTimeToFirstFunSeconds
  );
}

export const MEGA_ARENA_ROUND_TARGET_MS = { min: 90_000, max: 150_000 };
export const MEGA_ARENA_ESCALATION_INTERVAL_MS = 30_000;

export function getRoundArcState(elapsedMs: number): {
  targetWindow: 'warmup' | 'core' | 'escalation' | 'overtime';
  escalationCount: number;
  inTargetWindow: boolean;
} {
  const escalationCount = Math.floor(Math.max(0, elapsedMs) / MEGA_ARENA_ESCALATION_INTERVAL_MS);
  const targetWindow =
    elapsedMs < 30_000 ? 'warmup'
      : elapsedMs < 90_000 ? 'core'
        : elapsedMs < 150_000 ? 'escalation'
          : 'overtime';
  return {
    targetWindow,
    escalationCount,
    inTargetWindow:
      elapsedMs >= MEGA_ARENA_ROUND_TARGET_MS.min &&
      elapsedMs <= MEGA_ARENA_ROUND_TARGET_MS.max,
  };
}

export function computeComebackBonus(score: number, leaderScore: number): number {
  const deficit = Math.max(0, leaderScore - score);
  return Math.min(0.20, deficit * 0.04);
}

export function createInitialPracticeRound(): {
  practice: true;
  botGuided: true;
  durationTargetSeconds: number;
} {
  return { practice: true, botGuided: true, durationTargetSeconds: 60 };
}

export function createRecapHook(input: {
  decisiveMoment: string;
  mvpId: string | null;
  highlights: readonly string[];
}): { decisiveMoment: string; mvpId: string | null; highlights: readonly string[] } {
  return {
    decisiveMoment: input.decisiveMoment,
    mvpId: input.mvpId,
    highlights: [...input.highlights],
  };
}

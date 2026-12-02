export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number
  ) {}

  check(key: string, now = Date.now(), cost = 1): RateLimitResult {
    let state = this.windows.get(key);
    if (!state || now >= state.resetAt) {
      state = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, state);
    }
    if (state.count + cost > this.limit) {
      return {
        allowed: false,
        remaining: Math.max(0, this.limit - state.count),
        retryAfterMs: Math.max(0, state.resetAt - now),
      };
    }
    state.count += cost;
    return {
      allowed: true,
      remaining: Math.max(0, this.limit - state.count),
      retryAfterMs: Math.max(0, state.resetAt - now),
    };
  }

  clear(key?: string): void {
    if (key) this.windows.delete(key);
    else this.windows.clear();
  }
}

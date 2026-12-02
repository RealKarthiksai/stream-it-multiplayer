export type TickCallback = (now: number) => void;

export class GameLoopScheduler {
  private handle: ReturnType<typeof setTimeout> | null = null;
  private rate = 30;
  private running = false;

  start(callback: TickCallback): void {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      if (!this.running) return;
      callback(performance.now());
      this.handle = setTimeout(tick, 1000 / this.rate);
    };
    this.handle = setTimeout(tick, 1000 / this.rate);
  }

  stop(): void {
    this.running = false;
    if (this.handle) {
      clearTimeout(this.handle);
      this.handle = null;
    }
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0 || rate > 240) {
      throw new RangeError('Scheduler rate must be between 1 and 240 Hz');
    }
    this.rate = rate;
  }

  isRunning(): boolean {
    return this.running;
  }
}

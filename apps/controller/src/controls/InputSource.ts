export interface PadIntentFrame {
  lx: number; ly: number; rx: number; ry: number; buttons: number; gesture?: number;
}
export interface InputSource {
  emitIntent(frame: PadIntentFrame): void;
  release(): void;
  stop(): void;
}
export type InputIntentEmitter = (frame: PadIntentFrame) => void;
const NEUTRAL: PadIntentFrame = { lx: 0, ly: 0, rx: 0, ry: 0, buttons: 0 };

export class TouchInputSource implements InputSource {
  constructor(private readonly emit: InputIntentEmitter) {}
  emitIntent(frame: PadIntentFrame): void { this.emit({ ...frame }); }
  release(): void { this.emit({ ...NEUTRAL }); }
  stop(): void { this.release(); }
}

export interface KeyboardInputOptions {
  windowTarget: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
}
export class KeyboardInputSource implements InputSource {
  constructor(
    private readonly emit: InputIntentEmitter,
    _options: KeyboardInputOptions = { windowTarget: typeof window !== 'undefined' ? window : null },
  ) {}
  emitIntent(frame: PadIntentFrame): void { this.emit({ ...frame }); }
  release(): void { this.emit({ ...NEUTRAL }); }
  stop(): void { this.release(); }
}

export interface GamepadInputOptions {
  getGamepads: () => readonly (Gamepad | null)[];
  raf: (callback: FrameRequestCallback) => number;
  cancelRaf: (handle: number) => void;
}
export class GamepadInputSource implements InputSource {
  private rafHandle: number | null = null;
  private stopped = false;
  constructor(
    private readonly emit: InputIntentEmitter,
    private readonly options: GamepadInputOptions = {
      getGamepads: () => (typeof navigator !== 'undefined' ? navigator.getGamepads?.() ?? [] : []),
      raf: (callback) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) : 1),
      cancelRaf: (handle) => { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle); },
    },
  ) {}
  emitIntent(frame: PadIntentFrame): void { this.emit({ ...frame }); }
  start(): void {
    this.stopped = false;
    const poll = () => {
      if (this.stopped) return;
      const gamepad = this.options.getGamepads()[0];
      if (gamepad) {
        const pressed = gamepad.buttons.reduce((mask, button, index) => mask | (button.pressed ? 1 << index : 0), 0);
        this.emitIntent({
          lx: gamepad.axes[0] ?? 0,
          ly: -(gamepad.axes[1] ?? 0),
          rx: gamepad.axes[2] ?? 0,
          ry: -(gamepad.axes[3] ?? 0),
          buttons: pressed,
        });
      }
      this.rafHandle = this.options.raf(poll);
    };
    this.rafHandle = this.options.raf(poll);
  }
  release(): void { this.emit({ ...NEUTRAL }); }
  stop(): void {
    this.stopped = true;
    if (this.rafHandle !== null) this.options.cancelRaf(this.rafHandle);
    this.rafHandle = null;
    this.release();
  }
}

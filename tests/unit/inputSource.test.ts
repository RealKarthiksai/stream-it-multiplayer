import { describe, expect, it, vi } from 'vitest';
import {
  GamepadInputSource,
  KeyboardInputSource,
  TouchInputSource,
  type PadIntentFrame,
} from '../../apps/controller/src/controls/InputSource.js';

function frameShape(frame: PadIntentFrame) {
  return { lx: frame.lx, ly: frame.ly, rx: frame.rx, ry: frame.ry, buttons: frame.buttons };
}

describe('unified input sources', () => {
  it('touch, keyboard, and gamepad emit the same PadIntentFrame shape', () => {
    const frames: PadIntentFrame[] = [];
    const touch = new TouchInputSource((frame) => frames.push(frame));
    const keyboard = new KeyboardInputSource((frame) => frames.push(frame), { windowTarget: null });
    const gamepad = new GamepadInputSource((frame) => frames.push(frame), {
      getGamepads: () => [null],
      raf: () => 1,
      cancelRaf: vi.fn(),
    });

    touch.emitIntent({ lx: 0.5, ly: -0.5, rx: 0, ry: 0, buttons: 0 });
    keyboard.emitIntent({ lx: 1, ly: 0, rx: 0, ry: 0, buttons: 0 });
    gamepad.emitIntent({ lx: 0, ly: 1, rx: 0, ry: 0, buttons: 0 });

    expect(frames.map(frameShape)).toEqual([
      { lx: 0.5, ly: -0.5, rx: 0, ry: 0, buttons: 0 },
      { lx: 1, ly: 0, rx: 0, ry: 0, buttons: 0 },
      { lx: 0, ly: 1, rx: 0, ry: 0, buttons: 0 },
    ]);
  });

  it('stops stale touch and keyboard sources after release', () => {
    const frames: PadIntentFrame[] = [];
    const touch = new TouchInputSource((frame) => frames.push(frame));
    touch.emitIntent({ lx: 1, ly: 0, rx: 0, ry: 0, buttons: 1 });
    touch.release();
    expect(frames.at(-1)?.lx).toBe(0);
    expect(frames.at(-1)?.buttons).toBe(0);

    const keyboard = new KeyboardInputSource((frame) => frames.push(frame), { windowTarget: null });
    keyboard.emitIntent({ lx: 0, ly: -1, rx: 0, ry: 0, buttons: 2 });
    keyboard.release();
    expect(frames.at(-1)?.lx).toBe(0);
    expect(frames.at(-1)?.ly).toBe(0);
    expect(frames.at(-1)?.buttons).toBe(0);
  });

  it('gamepad release emits a neutral frame and stops polling', () => {
    const frames: PadIntentFrame[] = [];
    const cancelRaf = vi.fn();
    const gamepad = new GamepadInputSource((frame) => frames.push(frame), {
      getGamepads: () => [null],
      raf: () => 7,
      cancelRaf,
    });
    gamepad.start();
    gamepad.emitIntent({ lx: 0.25, ly: 0.5, rx: 0, ry: 0, buttons: 4 });
    gamepad.stop();
    expect(frames.at(-1)).toMatchObject({ lx: 0, ly: 0, rx: 0, ry: 0, buttons: 0 });
    expect(cancelRaf).toHaveBeenCalledWith(7);
  });
});

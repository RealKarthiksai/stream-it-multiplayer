import { describe, expect, it } from 'vitest';
import {
  BUTTON_BITS,
  buttonMask,
  decodeFrame,
  encodeFrame,
  isNewerSeq,
  isPressed,
  type InputFrame,
} from '../../shared/library/inputFrame.js';

const base: InputFrame = {
  slot: 3,
  seq: 513,
  t: 40000,
  lx: 1,
  ly: -1,
  rx: 0.5,
  ry: 0,
  buttons: buttonMask(['A', 'RT', 'RIGHT']),
};

describe('input frame codec', () => {
  it('round-trips a base frame in 12 bytes', () => {
    const bytes = encodeFrame(base);
    expect(bytes.byteLength).toBe(12);
    const out = decodeFrame(bytes)!;
    expect(out).toMatchObject({ slot: 3, seq: 513, t: 40000, lx: 1, ly: -1, ry: 0, buttons: base.buttons });
    expect(out.rx).toBeCloseTo(0.5, 2);
    expect(out.gyro).toBeUndefined();
  });

  it('round-trips gyro in 18 bytes and clamps out-of-range rates', () => {
    const bytes = encodeFrame({ ...base, gyro: { x: 12.3, y: -500.4, z: 99999 } });
    expect(bytes.byteLength).toBe(18);
    const gyro = decodeFrame(bytes)!.gyro!;
    expect(gyro.x).toBeCloseTo(12.3, 5);
    expect(gyro.y).toBeCloseTo(-500.4, 5);
    expect(gyro.z).toBeCloseTo(3276.7, 5);
  });

  it('wraps seq and t to u16 and clamps slot and axes', () => {
    const out = decodeFrame(encodeFrame({ ...base, seq: 0x10005, t: 70000, slot: 99, lx: 9, ly: Number.NaN }))!;
    expect(out).toMatchObject({ seq: 5, t: 70000 - 65536, slot: 15, lx: 1, ly: 0 });
  });

  it('never sets reserved button bits', () => {
    expect(decodeFrame(encodeFrame({ ...base, buttons: 0xffff }))!.buttons).toBe(0x3fff);
  });

  it('decodes subarray views at their own offset', () => {
    const bytes = encodeFrame(base);
    const padded = new Uint8Array(bytes.byteLength + 5);
    padded.set(bytes, 5);
    expect(decodeFrame(padded.subarray(5))).toEqual(decodeFrame(bytes));
  });

  it('round-trips an optional gesture in a 13-byte frame', () => {
    const bytes = encodeFrame({ ...base, gesture: 9 });
    expect(bytes.byteLength).toBe(13);
    expect(decodeFrame(bytes)?.gesture).toBe(9);
  });

  it('round-trips gesture with gyro in a 19-byte frame and clamps gesture', () => {
    const bytes = encodeFrame({
      ...base,
      gyro: { x: 12.3, y: -500.4, z: 99999 },
      gesture: 255,
    });
    expect(bytes.byteLength).toBe(19);
    expect(decodeFrame(bytes)?.gesture).toBe(10);
  });

  it('rejects malformed and truncated gesture frame lengths', () => {
    expect(decodeFrame(new Uint8Array(13))).toBeNull();
  });

  it('rejects bad length, magic and version', () => {
    const good = encodeFrame(base);
    expect(decodeFrame(good.subarray(0, 11))).toBeNull();
    expect(decodeFrame(new Uint8Array(13))).toBeNull();
    const gyroFlagOnBase = good.slice();
    gyroFlagOnBase[0] = 0xa1;
    expect(decodeFrame(gyroFlagOnBase)).toBeNull();
    const badMagic = good.slice();
    badMagic[0] = 0x7b;
    expect(decodeFrame(badMagic)).toBeNull();
    const badVersion = good.slice();
    badVersion[0] = 0xa2;
    expect(decodeFrame(badVersion)).toBeNull();
    const badSlot = good.slice();
    badSlot[1] = 16;
    expect(decodeFrame(badSlot)).toBeNull();
    expect(decodeFrame(new TextEncoder().encode('{"t":"k","ts":1}'))).toBeNull();
  });

  it('has button bits in the documented order', () => {
    expect(BUTTON_BITS.A).toBe(0);
    expect(BUTTON_BITS.RT).toBe(7);
    expect(BUTTON_BITS.RIGHT).toBe(13);
    expect(isPressed(buttonMask(['LB']), 'LB')).toBe(true);
    expect(isPressed(buttonMask(['LB']), 'RB')).toBe(false);
  });
});

describe('isNewerSeq', () => {
  it('orders across the u16 wrap', () => {
    expect(isNewerSeq(1, 0)).toBe(true);
    expect(isNewerSeq(0, 0xffff)).toBe(true);
    expect(isNewerSeq(0xffff, 0)).toBe(false);
    expect(isNewerSeq(5, 5)).toBe(false);
    expect(isNewerSeq(0x8000, 0)).toBe(false);
    expect(isNewerSeq(0x7fff, 0)).toBe(true);
  });
});

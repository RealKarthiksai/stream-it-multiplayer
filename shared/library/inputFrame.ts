// Binary input frame shared by phone and server. Layout (little-endian):
//  0 u8  magic 0xA0 | flags (bit0 gyro, bits1-3 version = 0); never 0x7B, so it can share a channel with JSON
//  1 u8  slot (0-15, informational: the server trusts the socket's player)
//  2 u16 seq     4 u16 t (ms mod 65536)
//  6 i8  lx, ly, rx, ry (x127)     10 u16 buttons (bits 0-13)
// 12 i16 gx, gy, gz (gyro frames only; deg/s x10)

export const BUTTON_NAMES = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT',
  'START', 'BACK', 'UP', 'DOWN', 'LEFT', 'RIGHT',
] as const;
export type ButtonName = (typeof BUTTON_NAMES)[number];

/** Bit index of each button in the u16 mask; names match the quarantined ViGEm bridge. */
export const BUTTON_BITS = Object.fromEntries(
  BUTTON_NAMES.map((name, bit) => [name, bit]),
) as Readonly<Record<ButtonName, number>>;

const BUTTON_MASK = (1 << BUTTON_NAMES.length) - 1;

export interface InputFrame {
  slot: number;
  seq: number;
  t: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  buttons: number;
  /** Optional gesture code: 0 none, 1-8 flick direction, 9 charge-start, 10 charge-release. */
  gesture?: number;
  /** deg/s */
  gyro?: { x: number; y: number; z: number };
}

export const BASE_FRAME_BYTES = 12;
export const GYRO_FRAME_BYTES = 18;
export const GESTURE_FRAME_BYTES = 13;
export const GESTURE_GYRO_FRAME_BYTES = 19;

const MAGIC = 0xa0;
const MAGIC_MASK = 0xf0;
const FLAG_GYRO = 0x01;
const VERSION_MASK = 0x0e;

export function buttonMask(pressed: Iterable<ButtonName>): number {
  let mask = 0;
  for (const name of pressed) mask |= 1 << BUTTON_BITS[name];
  return mask;
}

export function isPressed(mask: number, name: ButtonName): boolean {
  return ((mask >> BUTTON_BITS[name]) & 1) === 1;
}

/** True when `a` is ahead of `b` in u16 wrap-around order. */
export function isNewerSeq(a: number, b: number): boolean {
  const diff = (a - b) & 0xffff;
  return diff >= 1 && diff <= 0x7fff;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function axisToI8(value: number): number {
  return Math.round(clamp(finiteOrZero(value), -1, 1) * 127);
}

function i8ToAxis(raw: number): number {
  return Math.max(-1, raw / 127);
}

function gyroToI16(degPerSec: number): number {
  return Math.round(clamp(finiteOrZero(degPerSec) * 10, -32768, 32767));
}

export function encodeFrame(frame: InputFrame): Uint8Array {
  const gyro = frame.gyro;
  const hasGesture = frame.gesture !== undefined;
  const bytes = new Uint8Array(
    gyro
      ? hasGesture
        ? GESTURE_GYRO_FRAME_BYTES
        : GYRO_FRAME_BYTES
      : hasGesture
        ? GESTURE_FRAME_BYTES
        : BASE_FRAME_BYTES
  );
  const view = new DataView(bytes.buffer);
  view.setUint8(0, MAGIC | (gyro ? FLAG_GYRO : 0));
  view.setUint8(1, clamp(Math.trunc(finiteOrZero(frame.slot)), 0, 15));
  view.setUint16(2, Math.trunc(finiteOrZero(frame.seq)) & 0xffff, true);
  view.setUint16(4, Math.trunc(finiteOrZero(frame.t)) & 0xffff, true);
  view.setInt8(6, axisToI8(frame.lx));
  view.setInt8(7, axisToI8(frame.ly));
  view.setInt8(8, axisToI8(frame.rx));
  view.setInt8(9, axisToI8(frame.ry));
  view.setUint16(10, Math.trunc(finiteOrZero(frame.buttons)) & BUTTON_MASK, true);
  if (gyro) {
    view.setInt16(12, gyroToI16(gyro.x), true);
    view.setInt16(14, gyroToI16(gyro.y), true);
    view.setInt16(16, gyroToI16(gyro.z), true);
  }
  if (hasGesture) {
    view.setUint8(gyro ? 18 : 12, clamp(Math.trunc(finiteOrZero(frame.gesture ?? 0)), 0, 10));
  }
  return bytes;
}

/** Returns null for any payload that is not a well-formed version-0 frame. */
export function decodeFrame(data: ArrayBuffer | ArrayBufferView): InputFrame | null {
  const view = ArrayBuffer.isView(data)
    ? new DataView(data.buffer, data.byteOffset, data.byteLength)
    : new DataView(data);
  if (view.byteLength < BASE_FRAME_BYTES) return null;
  const magic = view.getUint8(0);
  if ((magic & MAGIC_MASK) !== MAGIC || (magic & VERSION_MASK) !== 0) return null;
  const hasGyro = (magic & FLAG_GYRO) !== 0;
  const expectedLength = hasGyro
    ? view.byteLength === GESTURE_GYRO_FRAME_BYTES
      ? GESTURE_GYRO_FRAME_BYTES
      : GYRO_FRAME_BYTES
    : view.byteLength === GESTURE_FRAME_BYTES
      ? GESTURE_FRAME_BYTES
      : BASE_FRAME_BYTES;
  if (view.byteLength !== expectedLength) return null;

  const slot = view.getUint8(1);
  if (slot > 15) return null;

  const frame: InputFrame = {
    slot,
    seq: view.getUint16(2, true),
    t: view.getUint16(4, true),
    lx: i8ToAxis(view.getInt8(6)),
    ly: i8ToAxis(view.getInt8(7)),
    rx: i8ToAxis(view.getInt8(8)),
    ry: i8ToAxis(view.getInt8(9)),
    buttons: view.getUint16(10, true) & BUTTON_MASK,
  };
  if (hasGyro) {
    frame.gyro = {
      x: view.getInt16(12, true) / 10,
      y: view.getInt16(14, true) / 10,
      z: view.getInt16(16, true) / 10,
    };
  }
  if (view.byteLength === (hasGyro ? GESTURE_GYRO_FRAME_BYTES : GESTURE_FRAME_BYTES)) {
    frame.gesture = view.getUint8(hasGyro ? 18 : 12);
  }
  return frame;
}

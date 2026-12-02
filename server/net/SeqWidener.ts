import { isNewerSeq } from '../../shared/library/inputFrame.js';

/**
 * Turns the u16 seq of binary frames into the monotonic int the simulations compare.
 * Create one per data channel: the first frame always counts, whatever its raw seq.
 */
export class SeqWidener {
  private last: number | null = null;

  /**
   * `floor` is the newest seq already applied for this player on any transport; the phone
   * shares one counter between the data channel and the Socket.IO fallback.
   * Returns null for duplicate, reordered or overtaken frames.
   */
  widen(raw: number, floor: number): number | null {
    let wide: number;
    if (this.last === null) {
      wide = floor + ((raw - floor) & 0xffff);
    } else {
      if (!isNewerSeq(raw, this.last & 0xffff)) return null;
      wide = this.last + ((raw - this.last) & 0xffff);
      if (wide < floor) {
        // The fallback ran ahead of this channel: re-anchor on it, as a signed distance.
        wide = floor + (((raw - floor) << 16) >> 16);
        if (wide < floor) return null;
      }
    }
    this.last = wide;
    return wide;
  }
}

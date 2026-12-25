export type CaptureErrorCode =
  | 'CAPTURE_TAINTED'
  | 'CAPTURE_UNSUPPORTED'
  | 'PERMISSION_DENIED'
  | 'TRACK_ENDED';

export class CaptureError extends Error {
  readonly code: CaptureErrorCode;

  constructor(code: CaptureErrorCode, message: string) {
    super(message);
    this.name = 'CaptureError';
    this.code = code;
  }
}

/**
 * Captures a browser canvas as a MediaStream.
 * Throws CAPTURE_TAINTED if the canvas is cross-origin tainted.
 */
export function captureCanvasStream(canvas: HTMLCanvasElement, fps: number): MediaStream {
  if (typeof canvas.captureStream !== 'function') {
    throw new CaptureError('CAPTURE_UNSUPPORTED', 'canvas.captureStream is not available');
  }
  try {
    return canvas.captureStream(fps);
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'SecurityError') {
      throw new CaptureError('CAPTURE_TAINTED', 'Canvas is tainted by cross-origin content');
    }
    throw new CaptureError(
      'CAPTURE_UNSUPPORTED',
      err instanceof Error ? err.message : 'Canvas capture failed'
    );
  }
}

/**
 * User-triggered fallback capture of a screen or window.
 * Must only be called from a clear user gesture (button click, key press).
 */
export async function captureDisplayStream(fps: number): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new CaptureError('CAPTURE_UNSUPPORTED', 'getDisplayMedia is not available');
  }
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: fps },
      audio: true,
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'AbortError') {
      throw new CaptureError('PERMISSION_DENIED', 'Screen capture permission was denied or cancelled');
    }
    if (name === 'NotSupportedError' || name === 'TypeError') {
      throw new CaptureError('CAPTURE_UNSUPPORTED', 'Screen capture is not supported in this browser');
    }
    throw new CaptureError(
      'CAPTURE_UNSUPPORTED',
      err instanceof Error ? err.message : 'Display capture failed'
    );
  }
}

/** Stops every track on a stream. Safe with null or already-stopped tracks. */
export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore tracks that are already stopped.
    }
  }
}

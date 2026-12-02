export interface HighlightMetadata {
  capturedAt: string;
  durationMs: number;
  roomLink: string | null;
  mimeType: string;
  width: 1080;
  height: 1920;
}

export function buildRecapCard(canvas: HTMLCanvasElement, width = 1080, height = 1920): Blob {
  const context = canvas.getContext?.('2d');
  if (context) {
    context.save();
    context.fillStyle = '#090B12';
    context.fillRect(0, 0, width, height);
    context.restore();
  }
  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL('image/png');
    if (dataUrl?.startsWith('data:image/png')) {
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      if (typeof atob === 'function') {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes], { type: 'image/png' });
      }
    }
  }
  throw new TypeError('Canvas 2D export is unavailable');
}

export async function captureHighlightWindow(
  stream: MediaStream,
  durationMs = 15_000
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is unavailable');
  }
  const mimeType = MediaRecorder.isTypeSupported?.('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: BlobPart[] = [];
  return new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => reject(new Error('Highlight recording failed'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.start();
    setTimeout(() => recorder.stop(), durationMs);
  });
}

export function createHighlightMetadata(
  roomLink: string | null,
  durationMs: number,
  mimeType: string
): HighlightMetadata {
  return {
    capturedAt: new Date().toISOString(),
    durationMs,
    roomLink,
    mimeType,
    width: 1080,
    height: 1920,
  };
}

export function exportHighlightMetadata(metadata: HighlightMetadata): Blob {
  return new Blob([JSON.stringify(metadata, null, 2)], { type: 'application/json' });
}

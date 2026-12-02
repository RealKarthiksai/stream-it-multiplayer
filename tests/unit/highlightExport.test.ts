import { describe, expect, it, vi } from 'vitest';
import { buildRecapCard, createHighlightMetadata, exportHighlightMetadata } from '../../apps/host/src/utils/highlightRecorder.js';

describe('highlight export', () => {
  it('exports a portrait 1080x1920 recap card and local metadata', () => {
    const context = { save: vi.fn(), fillStyle: '', fillRect: vi.fn(), restore: vi.fn() };
    const canvas = {
      getContext: () => context,
      toDataURL: () => 'data:image/png;base64,aGVsbG8=',
    } as unknown as HTMLCanvasElement;
    const card = buildRecapCard(canvas);
    expect(card.type).toBe('image/png');
    expect(card.size).toBeGreaterThan(0);

    const metadata = createHighlightMetadata('https://example.test/join/ABC123', 15_000, 'video/webm');
    expect(metadata).toMatchObject({ width: 1080, height: 1920, roomLink: 'https://example.test/join/ABC123' });
    expect(exportHighlightMetadata(metadata).type).toBe('application/json');
  });
});

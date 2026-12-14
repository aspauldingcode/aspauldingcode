import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTrackPreview } from '@/lib/previewAudio';

afterEach(() => vi.unstubAllGlobals());

describe('TIDAL preview metadata', () => {
  it('only requests the selected ID and uses the audio-only endpoint', async () => {
    const signal = new AbortController().signal;
    const request = vi.fn().mockResolvedValue(Response.json({ tracks: [{ id: '11', uri: null }, { id: '22', uri: '/demo' }] }));
    vi.stubGlobal('fetch', request);
    await expect(getTrackPreview('22', signal)).resolves.toMatchObject({ uri: '/demo' });
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/tidal-tracks?media=audio&ids=22', { signal });
  });

  it('propagates upstream failures and lets a subsequent call retry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ tracks: [] }))
      .mockResolvedValueOnce(Response.json({ tracks: [{ id: '22', uri: null }] })));
    await expect(getTrackPreview('22')).rejects.toThrow('Preview service unavailable');
    await expect(getTrackPreview('22')).rejects.toThrow('Preview response missing the selected track');
    await expect(getTrackPreview('22')).resolves.toMatchObject({ uri: null });
  });
});

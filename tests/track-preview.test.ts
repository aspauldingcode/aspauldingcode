import { describe, expect, it, vi } from 'vitest';
import { createPreviewLoader } from '@/lib/trackPreview';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

describe('ModernOrange preview requests', () => {
  it('shares the first track preload and click without requesting the catalog', async () => {
    let release!: (response: Response) => void;
    const request = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    const load = createPreviewLoader(request as typeof fetch);
    const preload = load('414437123');
    const click = load('414437123');
    expect(click).toBe(preload);
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/tidal-tracks?media=audio&ids=414437123', { signal: undefined });
    release(json({ tracks: [{ id: '414437123', uri: '/preview.m3u8' }] }));
    await expect(click).resolves.toMatchObject({ uri: '/preview.m3u8' });
  });

  it('does not make a selected track wait for a different track preload', async () => {
    const request = vi.fn((url: string) =>
      url.endsWith('414338312')
        ? Promise.resolve(json({ tracks: [{ id: '414338312', uri: '/donuts.m3u8' }] }))
        : new Promise<Response>(() => undefined)
    );
    const load = createPreviewLoader(request as typeof fetch);
    void load('414437123');
    await expect(load('414338312')).resolves.toMatchObject({ uri: '/donuts.m3u8' });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failed lookup and retries on the next tap', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(json({ error: 'temporarily unavailable' }, 503))
      .mockResolvedValueOnce(json({ tracks: [{ id: '414338312', uri: '/donuts.m3u8' }] }));
    const load = createPreviewLoader(request as typeof fetch);
    await expect(load('414338312')).rejects.toThrow('Preview service unavailable');
    await expect(load('414338312')).resolves.toMatchObject({ uri: '/donuts.m3u8' });
  });
});

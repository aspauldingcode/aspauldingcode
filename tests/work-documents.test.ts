import { describe, expect, it, vi } from 'vitest';
import { createWorkDocuments } from '@/lib/workDocuments';

describe('project document handoff', () => {
  it('shares the pending document across hover, focus and the first project tap', async () => {
    let finish!: (html: string) => void;
    const response = new Promise<string>((resolve) => { finish = resolve; });
    const load = vi.fn(() => response);
    const docs = createWorkDocuments(load);
    docs.start('wawona');
    docs.start('wawona');
    const taken = docs.take('wawona');
    finish('<main>Wawona</main>');
    await expect(taken).resolves.toBe('<main>Wawona</main>');
    expect(load).toHaveBeenCalledExactlyOnceWith('/work/wawona');
  });

  it('hands off a preloaded body or retries a failed speculative fetch', async () => {
    const load = vi.fn<(path: string) => Promise<string | null>>()
      .mockResolvedValueOnce('loaded')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('retry');
    const docs = createWorkDocuments(load);
    docs.start('wawona');
    await Promise.resolve();
    await expect(docs.take('wawona')).resolves.toBe('loaded');
    expect(load).toHaveBeenCalledTimes(1);
    docs.start('whisperer');
    await Promise.resolve();
    await expect(docs.take('whisperer')).resolves.toBe('retry');
    expect(load.mock.calls).toEqual([['/work/wawona'], ['/work/whisperer'], ['/work/whisperer']]);
  });
  it('retries a pending speculative failure when the visitor is already waiting', async () => {
    let finish!: (html: null) => void;
    const initial = new Promise<null>((resolve) => { finish = resolve; });
    const load = vi.fn<(path: string) => Promise<string | null>>()
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce('retry');
    const docs = createWorkDocuments(load);
    docs.start('wawona');
    const taken = docs.take('wawona');
    finish(null);
    await expect(taken).resolves.toBe('retry');
    expect(load).toHaveBeenCalledTimes(2);
  });

});

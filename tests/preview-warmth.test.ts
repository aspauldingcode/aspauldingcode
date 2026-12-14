import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreviewWarmth } from '@/lib/previewWarmth';

const started = vi.hoisted(() => vi.fn());
vi.mock('@/lib/previewAudio', () => ({
  PreviewUnavailable: class extends Error {},
  createPreviewAudioLoader: (context: () => BaseAudioContext) => {
    const buffers = new Map<string, AudioBuffer>();
    return Object.assign(async (id: string, signal: AbortSignal) => {
      if (buffers.has(id)) return buffers.get(id);
      const buffer = await started(id, signal, context());
      buffers.set(id, buffer);
      return buffer;
    }, { has: (id: string) => buffers.has(id) });
  },
}));

function deferred() {
  let resolve!: (b: AudioBuffer) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<AudioBuffer>((a, b) => { resolve = a; reject = b; });
  return { resolve, reject, promise };
}
const signal = () => new AbortController().signal;
const clip = {} as AudioBuffer;

beforeEach(() => {
  started.mockReset();
  vi.stubGlobal('OfflineAudioContext', class {});
});
afterEach(() => vi.unstubAllGlobals());

describe('silent warm-up', () => {
  it('joins the same decoding job on tap and preloads at most one neighbor at a time', async () => {
    const first = deferred();
    started.mockReturnValueOnce(first.promise).mockResolvedValue(clip);
    const pool = createPreviewWarmth();
    pool.prefetch(['first', 'next', 'previous']);
    expect(started.mock.calls.map(([id]) => id)).toEqual(['first']);
    expect(started.mock.calls[0]?.[2]).toBeInstanceOf(OfflineAudioContext);
    const tapped = pool.load('first', signal());
    first.resolve(clip);
    await expect(tapped).resolves.toBe(clip);
    await vi.waitFor(() => expect(pool.has('previous')).toBe(true));
    expect(started.mock.calls.map(([id]) => id)).toEqual(['first', 'next', 'previous']);
    await expect(pool.load('next', signal())).resolves.toBe(clip);
    expect(started).toHaveBeenCalledTimes(3);
    pool.close();
  });

  it('does not duplicate audio retrieval if the first tap beat the idle warm-up', async () => {
    const first = deferred();
    started.mockReturnValue(first.promise);
    const pool = createPreviewWarmth();
    const tapped = pool.load('first', signal());
    pool.prefetch(['first']);
    expect(started).toHaveBeenCalledTimes(1);
    first.resolve(clip);
    await expect(tapped).resolves.toBe(clip);
  });

  it('retries a failed warm-up through the playback context', async () => {
    const first = deferred(), context = {} as AudioContext;
    started.mockReturnValueOnce(first.promise).mockResolvedValueOnce(clip);
    const pool = createPreviewWarmth();
    pool.prefetch(['first']);
    pool.attach(context);
    const tapped = pool.load('first', signal());
    first.reject(new Error('Empty response'));
    await expect(tapped).resolves.toBe(clip);
    expect(started.mock.calls[1]?.[2]).toBe(context);
  });

  it('aborts background preview work on teardown and does not start neighbors', async () => {
    started.mockImplementation((_id, sig: AbortSignal) => new Promise((_resolve, reject) => {
      sig.addEventListener('abort', () => reject(sig.reason), { once: true });
    }));
    const pool = createPreviewWarmth();
    pool.prefetch(['first', 'next']);
    pool.close();
    await Promise.resolve();
    expect((started.mock.calls[0]?.[1] as AbortSignal).aborted).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
  });
});

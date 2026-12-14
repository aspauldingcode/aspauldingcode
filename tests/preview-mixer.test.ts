import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreviewMixer, type PreviewState } from '@/lib/previewMixer';
import { PreviewUnavailable } from '@/lib/previewAudio';
import type { PreviewWarmth } from '@/lib/previewWarmth';

const clip: AudioBuffer = {
  duration: 30, sampleRate: 1000, length: 1000, numberOfChannels: 1,
  getChannelData: () => new Float32Array(1000),
  copyFromChannel() {}, copyToChannel() {},
};
const flush = () => vi.advanceTimersByTimeAsync(0);
const deferred = () => {
  let resolve!: (audio: AudioBuffer) => void;
  const promise = new Promise<AudioBuffer>((done) => { resolve = done; });
  return { resolve, promise };
};

function fixture(warm = false) {
  vi.useFakeTimers({ now: 0 });
  const node = () => ({ connect: vi.fn((x: unknown) => x), disconnect: vi.fn() });
  const gain = () => ({
    ...node(),
    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setValueCurveAtTime: vi.fn() },
  });
  const source = () => ({ ...node(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null });
  const gains: ReturnType<typeof gain>[] = [];
  const sources: ReturnType<typeof source>[] = [];
  const context = {
    destination: node(), get currentTime() { return Date.now() / 1000; },
    createGain: () => (gains.push(gain()), gains.at(-1)!),
    createBufferSource: () => (sources.push(source()), sources.at(-1)!),
  };
  const load = vi.fn<(id: string, signal: AbortSignal) => Promise<AudioBuffer>>().mockResolvedValue(clip);
  const state = vi.fn<(state: PreviewState) => void>();
  const progress = vi.fn();
  const warmth = { attach: vi.fn(), prefetch: vi.fn(), load, has: () => warm, close: vi.fn() } satisfies PreviewWarmth;
  const mixer = createPreviewMixer(context as unknown as AudioContext, ['a', 'b', 'c'], state, progress, warmth, true);
  return { mixer, load, state: () => state.mock.lastCall?.[0], sources, gains, progress };
}

afterEach(() => vi.useRealTimers());

describe('preview transport state', () => {
  it('shows the selected cover during a cold switch without stopping audio early', async () => {
    const { mixer, load, state, sources, gains } = fixture();
    const pending = deferred();
    load.mockResolvedValueOnce(clip).mockReturnValueOnce(pending.promise);
    await mixer.select(0);
    const switchTrack = mixer.select(1);
    expect(state()).toMatchObject({ index: 0, selected: 1, phase: 'playing', loading: true });
    expect(sources[0]?.stop).not.toHaveBeenCalled();
    pending.resolve(clip);
    await switchTrack;
    expect(state()).toMatchObject({ index: 1, phase: 'playing', loading: false });
    const outgoing = gains[1]?.gain.setValueCurveAtTime.mock.lastCall;
    const incoming = gains[2]?.gain.setValueCurveAtTime.mock.lastCall;
    expect(outgoing?.slice(1)).toEqual(incoming?.slice(1));
    expect(incoming?.[2]).toBe(0.4);
    expect(outgoing?.[0][0]).toBeCloseTo(1);
    expect(incoming?.[0].at(-1)).toBeCloseTo(1);
    mixer.close();
  });

  it('releases on pause and resumes/seek from the bookmark without retrieving it again', async () => {
    const { mixer, load, state, sources, progress } = fixture(true);
    await mixer.select(0);
    await vi.advanceTimersByTimeAsync(500);
    mixer.toggle();
    expect(state()).toMatchObject({ index: 0, phase: 'paused' });
    expect(sources[0]?.stop).toHaveBeenCalledWith(0.526);
    mixer.seek(7);
    expect(progress).toHaveBeenLastCalledWith(7, 30);
    mixer.toggle();
    expect(state()?.phase).toBe('playing');
    expect(sources[1]?.start.mock.lastCall?.[1]).toBe(7);
    expect(load).toHaveBeenCalledTimes(1);
    mixer.close();
  });

  it('promotes a prepared automatic next without retrying or waiting for the timer', async () => {
    const { mixer, load, state, sources } = fixture(true);
    await mixer.select(0);
    await vi.advanceTimersByTimeAsync(1625);
    expect(load).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(1);
    mixer.step(1);
    await flush();
    expect(sources).toHaveLength(2);
    expect(state()).toMatchObject({ index: 1, phase: 'playing', loading: false });
    expect(load).toHaveBeenCalledTimes(2);
    mixer.close();
  });

  it('keeps a playing preview active when the next selection is unavailable', async () => {
    const { mixer, load, state, sources } = fixture();
    load.mockResolvedValueOnce(clip).mockRejectedValueOnce(new PreviewUnavailable());
    await mixer.select(0);
    await mixer.select(1);
    expect(state()).toMatchObject({ index: 0, selected: undefined, unavailable: [1], phase: 'playing' });
    expect(sources[0]?.stop).not.toHaveBeenCalled();
    mixer.step(1);
    await flush();
    expect(state()?.index).toBe(2);
    mixer.close();
  });
});

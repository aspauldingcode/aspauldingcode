import { createPreviewAudioLoader, PreviewUnavailable } from './previewAudio';

/** One silent prefetch at a time; a tap joins it rather than restarting it. */
export function createPreviewWarmth() {
  let audio: AudioContext | undefined;
  let offline: OfflineAudioContext | undefined;
  let planned: string[] = [];
  let closed = false;
  let warm: {
    id: string;
    abort: AbortController;
    promise: Promise<AudioBuffer>;
    picked: boolean;
  } | undefined;

  const decode = createPreviewAudioLoader(() => audio ??
    (offline ??= new OfflineAudioContext(1, 1, 44_100)));

  const taps = new Map<string, { signal: AbortSignal; promise: Promise<AudioBuffer> }>();
  function take(id: string, signal: AbortSignal) {
    const pending = taps.get(id);
    if (pending && !pending.signal.aborted) return pending.promise;
    const promise = decode(id, signal).finally(() => {
      if (taps.get(id)?.signal === signal) taps.delete(id);
    });
    taps.set(id, { signal, promise });
    return promise;
  }

  function advance() {
    if (warm || closed) return;
    let id: string | undefined;
    do { id = planned.shift(); } while (id && (decode.has(id) || taps.has(id)));
    if (!id) return;
    const abort = new AbortController();
    const promise = decode(id, abort.signal);
    warm = { id, abort, promise, picked: false };
    void promise.catch(() => {}).finally(() => {
      warm = undefined;
      advance();
    });
  }

  return {
    attach(context: AudioContext) { audio = context; },
    has: decode.has,
    prefetch(ids: readonly string[]) {
      planned = [...new Set(ids)];
      if (warm && !warm.picked && !planned.includes(warm.id)) warm.abort.abort();
      advance();
    },
    async load(id: string, signal: AbortSignal) {
      signal.throwIfAborted();
      if (warm?.id !== id || warm.abort.signal.aborted) return take(id, signal);
      warm.picked = true;
      try {
        const buffer = await warm.promise;
        signal.throwIfAborted();
        return buffer;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof PreviewUnavailable) throw error;
        // The online context can retry if the silent warm-up failed.
        return take(id, signal);
      }
    },
    close() {
      closed = true;
      warm?.abort.abort();
      planned = [];
      audio = offline = undefined;
    },
  };
}

export type PreviewWarmth = ReturnType<typeof createPreviewWarmth>;

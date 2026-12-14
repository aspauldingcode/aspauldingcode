import { PreviewUnavailable } from './previewAudio';
import type { PreviewWarmth } from './previewWarmth';
export { createPreviewWarmth } from './previewWarmth';

export type PreviewState = {
  index: number;
  phase: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  selected?: number;
  loading: boolean;
  unavailable: readonly number[];
  error: string;
};

type Clip = { audio: AudioBuffer; index: number; lead: number };
type Bookmark = { clip: Clip; offset: number };
type Voice = Bookmark & {
  source: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  triedNext?: boolean;
};

const FADE = 0.4;
const PREFETCH_AFTER = 1.5;
const STEPS = 64;
const fadeIn = Float32Array.from({ length: STEPS }, (_, i) => Math.sin(i / (STEPS - 1) * Math.PI / 2));
const fadeOut = new Float32Array(fadeIn).reverse();

// Find a meaningful onset without deleting the track's quiet intro. At a
// crossfade we leave the outgoing track audible through this lead-in.
function leadIn(audio: AudioBuffer) {
  const step = Math.round(audio.sampleRate * 0.05);
  const samples = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const limit = Math.min(audio.length - step * 2, Math.floor(audio.sampleRate * 1.5));
  let previous = false;
  for (let start = 0; start <= limit; start += step) {
    let energy = 0;
    const end = start + step * 2;
    for (const channel of samples) {
      for (let i = start; i < end; i += 4) energy += channel[i]! ** 2;
    }
    const audible = energy / (samples.length * Math.ceil(step / 2)) >= 0.008 ** 2;
    if (audible && previous) return Math.max(0, start / audio.sampleRate - 0.11);
    previous = audible;
  }
  return 0;
}

function wait(ms: number, signal: AbortSignal, setWake?: (wake: () => void) => void) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end, { once: true });
    setWake?.(end);
  });
}

export function createPreviewMixer(
  context: AudioContext,
  tracks: readonly string[],
  update: (state: PreviewState) => void,
  progress: (time: number, duration: number) => void,
  warmth: PreviewWarmth,
  mayPrefetch: boolean,
) {
  warmth.attach(context);
  const master = context.createGain();
  // Two correlated full-scale previews cannot clip at the middle of the fade.
  master.gain.value = Math.SQRT1_2;
  master.connect(context.destination);
  // The foreground owns the selected track; it is either playing or bookmarked.
  let foreground: Voice | Bookmark | null = null;
  let tail: Voice | null = null;
  type Job = { index: number; abort: AbortController; auto: boolean; wake?: () => void };
  let request: Job | null = null;
  let idleIndex = 0;
  let sealed = false;
  let tick: ReturnType<typeof setInterval> | undefined;
  const unavailable = new Set<number>();

  const current = () => foreground?.clip.index ?? idleIndex;
  const playing = () => foreground && 'source' in foreground ? foreground as Voice : null;
  const position = (v: Voice) => Math.min(v.clip.audio.duration, v.offset + Math.max(0, context.currentTime - v.start));
  function publish(error = '') {
    const active = playing();
    update({
      index: current(), selected: request && !request.auto ? request.index : undefined,
      error, loading: !!request && (!request.auto || !active),
      phase: active ? 'playing' : request ? 'loading' : error ? 'error' : foreground ? 'paused' : 'idle',
      unavailable: [...unavailable],
    });
  }

  function cancel() {
    request?.abort.abort();
    request = null;
  }

  function stopClock() {
    clearInterval(tick);
    tick = undefined;
  }

  function nextIndex(from: number, delta: -1 | 1) {
    for (let n = 1; n < tracks.length; n++) {
      const candidate = (from + n * delta + tracks.length) % tracks.length;
      if (!unavailable.has(candidate)) return candidate;
    }
    return null;
  }

  function release(v: Voice, now = context.currentTime) {
    if (typeof v.gain.gain.cancelAndHoldAtTime === 'function') v.gain.gain.cancelAndHoldAtTime(now);
    else v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.linearRampToValueAtTime(0, now + 0.025);
    v.source.stop(now + 0.026);
  }

  function start(clip: Clip, offset: number, overlap = FADE) {
    const old = playing();
    const when = Math.max(context.currentTime + 0.012, old ? old.start + 0.025 : 0);
    const remaining = old ? old.clip.audio.duration - position(old) - (when - context.currentTime) : 0;
    const lead = offset === 0 ? Math.min(clip.lead, Math.max(0, remaining - overlap)) : 0;
    const fadeAt = when + lead;
    const fade = Math.min(overlap, remaining - lead);
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = clip.audio;
    source.connect(gain).connect(master);
    const voice: Voice = { clip, source, gain, start: when, offset };

    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (tail === voice) tail = null;
      if (foreground !== voice) return;
      foreground = { clip, offset: 0 };
      stopClock();
      progress(clip.audio.duration, clip.audio.duration);
      publish();
      if (!voice.triedNext) advance();
    };

    gain.gain.setValueAtTime(0, when);
    if (old && fade > 0.012) {
      gain.gain.setValueCurveAtTime(fadeIn, fadeAt, fade);
      old.gain.gain.cancelScheduledValues(fadeAt);
      old.gain.gain.setValueCurveAtTime(fadeOut, fadeAt, fade);
      old.source.stop(fadeAt + fade);
      tail = old;
    } else {
      gain.gain.linearRampToValueAtTime(1, when + 0.012);
    }
    source.start(when, offset);
    foreground = voice;
    if (mayPrefetch && offset === 0) {
      const nearby = [nextIndex(clip.index, 1), nextIndex(clip.index, -1)];
      warmth.prefetch(nearby.flatMap((n) => n === null ? [] : [tracks[n]!]));
    }
    progress(offset, clip.audio.duration);
    if (tick === undefined) {
      tick = setInterval(() => {
        const v = playing();
        if (!v) return;
        const time = position(v);
        progress(time, v.clip.audio.duration);
        if (request || v.triedNext || time < PREFETCH_AFTER) return;
        v.triedNext = true;
        advance();
      }, 125);
    }
    request = null;
    publish();
  }

  function advance() {
    if (request || sealed) return;
    const next = nextIndex(current(), 1);
    if (next !== null) void select(next, true);
  }

  async function select(candidate: number, auto = false) {
    if (sealed || !tracks[candidate]) return;
    if (request?.index === candidate) {
      // Promote an in-flight prefetch to a requested transition without starting over.
      if (!auto && request.auto) {
        request.auto = false;
        request.wake?.();
        if (!warmth.has(tracks[candidate]!)) publish();
      }
      return;
    }
    cancel();
    if (candidate === playing()?.clip.index) { publish(); return; }
    const job: Job = { index: candidate, abort: new AbortController(), auto };
    request = job;
    if (!foreground) idleIndex = candidate;
    const { signal } = job.abort;
    const id = tracks[candidate]!;
    if (!warmth.has(id)) publish();
    try {
      const audio = await warmth.load(id, signal);
      const lead = leadIn(audio);
      while (tail && !signal.aborted) await wait(35, signal);
      const from = playing();
      if (job.auto && from) {
        while (foreground === from && job.auto && !signal.aborted && from.clip.audio.duration - position(from) > lead + FADE + 0.045) {
          await wait(35, signal, (wake) => { job.wake = wake; });
        }
        job.wake = undefined;
      }
      signal.throwIfAborted();
      start({ audio, index: candidate, lead }, 0);
    } catch (error) {
      if (signal.aborted || sealed || request !== job) return;
      request = null;
      if (error instanceof PreviewUnavailable) {
        unavailable.add(candidate);
        if (job.auto) {
          const next = nextIndex(candidate, 1);
          if (next !== null && next !== current()) { void select(next, true); return; }
        }
        publish('Preview unavailable for this track.');
      } else publish('Could not start the preview. Tap Play to retry.');
    }
  }

  return {
    select,
    step(direction: -1 | 1) {
      const next = nextIndex((request?.auto ? null : request?.index) ?? current(), direction);
      if (next !== null) void select(next);
    },
    toggle() {
      const active = playing();
      if (active) {
        cancel();
        foreground = { clip: active.clip, offset: position(active) };
        release(active);
        if (tail) release(tail);
        tail = null;
        stopClock();
        publish();
      } else if (!request) {
        if (!foreground) return void select(current());
        const { clip, offset } = foreground;
        start(clip, offset >= clip.audio.duration - 0.02 ? 0 : offset);
      }
    },
    seek(time: number) {
      if (!Number.isFinite(time)) return;
      const active = playing();
      if (active && !tail) {
        const clip = active.clip;
        cancel();
        start(clip, Math.min(Math.max(0, time), clip.audio.duration - 0.02), 0.025);
      } else if (foreground && !active) {
        foreground.offset = Math.min(Math.max(0, time), foreground.clip.audio.duration);
        progress(foreground.offset, foreground.clip.audio.duration);
      }
    },
    close() {
      sealed = true;
      cancel();
      stopClock();
      playing()?.source.stop();
      tail?.source.stop();
      foreground = tail = null;
      master.disconnect();
    },
  };
}

export type PreviewMixer = ReturnType<typeof createPreviewMixer>;

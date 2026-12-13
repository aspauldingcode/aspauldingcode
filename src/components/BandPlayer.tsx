'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { MusicTrack } from '@/content/types';
import type Hls from 'hls.js';
import { createPreviewLoader, type PreviewRow } from '@/lib/trackPreview';

type Track = MusicTrack & {
  streamUrl: string | null;
  coverUrl: string | null;
  /** null = loading, true = playable, false = unavailable */
  ready: boolean | null;
};

/**
 * Playback lifecycle. Seek position stays on <audio> (high-frequency).
 * Stale async work is ignored via genRef, not the machine.
 */
type Phase = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

type Playback = {
  phase: Phase;
  index: number;
  error: string;
};

type Ev =
  | { type: 'load'; index: number }
  | { type: 'playing' }
  | { type: 'paused' }
  | { type: 'stop' }
  | { type: 'fail'; error: string };

function reduce(state: Playback, event: Ev): Playback {
  switch (event.type) {
    case 'load':
      return { phase: 'loading', index: event.index, error: '' };
    case 'playing':
      return { ...state, phase: 'playing', error: '' };
    case 'paused':
      // Element pauses while we swap sources during loading.
      if (state.phase === 'loading') return state;
      return { ...state, phase: 'paused' };
    case 'stop':
      return { ...state, phase: 'paused', error: '' };
    case 'fail':
      return { ...state, phase: 'error', error: event.error };
    default:
      return state;
  }
}

function toTrack(base: MusicTrack, api: PreviewRow): Track {
  let streamUrl: string | null = null;
  if (typeof api.uri === 'string' && api.uri) {
    streamUrl = api.uri;
  } else if (typeof api.manifest === 'string' && api.manifest) {
    try {
      streamUrl = URL.createObjectURL(
        new Blob([api.manifest], { type: 'application/vnd.apple.mpegurl' })
      );
    } catch {
      streamUrl = null;
    }
  }
  return {
    ...base,
    streamUrl,
    coverUrl: typeof api.coverUrl === 'string' ? api.coverUrl : null,
    // Explicit empty stream from TIDAL → n/a; otherwise playable.
    ready: Boolean(streamUrl),
  };
}

export default function BandPlayer({ catalog }: { catalog: MusicTrack[] }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const blobsRef = useRef<string[]>([]);
  const tracksRef = useRef<Track[]>([]);
  const indexRef = useRef(0);
  const genRef = useRef(0);
  const playRef = useRef<(i: number, quiet?: boolean) => Promise<void>>(async () => undefined);

  const [tracks, setTracks] = useState<Track[]>(() =>
    catalog.map((t) => ({ ...t, streamUrl: null, coverUrl: null, ready: null }))
  );
  const [playback, dispatch] = useReducer(reduce, {
    phase: 'idle' as Phase,
    index: 0,
    error: '',
  });
  const seekRef = useRef<HTMLInputElement>(null);
  const loaderRef = useRef<ReturnType<typeof createPreviewLoader> | null>(null);
  const loadSignalRef = useRef<AbortSignal | undefined>(undefined);
  const trackRequestsRef = useRef(new Map<string, Promise<Track>>());
  indexRef.current = playback.index;

  const resolveTrack = useCallback((base: MusicTrack): Promise<Track> => {
    const prior = tracksRef.current.find((track) => track.id === base.id);
    if (prior?.streamUrl) return Promise.resolve(prior);
    const requests = trackRequestsRef.current;
    const existing = requests.get(base.id);
    if (existing) return existing;
    const signal = loadSignalRef.current;
    const load = (loaderRef.current ??= createPreviewLoader());
    const pending = load(base.id, signal).then((row) => {
      if (signal?.aborted) throw new Error('Preview request canceled');
      const track = toTrack(base, row);
      if (track.streamUrl?.startsWith('blob:')) blobsRef.current.push(track.streamUrl);
      const updated = tracksRef.current.map((item) => item.id === base.id ? track : item);
      tracksRef.current = updated;
      setTracks(updated);
      return track;
    }).finally(() => requests.delete(base.id));
    requests.set(base.id, pending);
    return pending;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadSignalRef.current = controller.signal;
    loaderRef.current = createPreviewLoader();
    trackRequestsRef.current = new Map();
    const initial = catalog.map((track) => ({ ...track, streamUrl: null, coverUrl: null, ready: null }));
    tracksRef.current = initial;
    setTracks(initial);
    if (initial[0]) void resolveTrack(initial[0]).catch(() => undefined);

    return () => {
      ++genRef.current;
      controller.abort();
      hlsRef.current?.destroy();
      hlsRef.current = null;
      blobsRef.current.forEach((url) => URL.revokeObjectURL(url));
      blobsRef.current = [];
    };
  }, [catalog, resolveTrack]);

  function writeSeek(time: number, dur: number) {
    const seek = seekRef.current;
    if (!seek) return;
    const max = Number.isFinite(dur) && dur > 0 ? dur : 0;
    if (seek.max !== String(max)) seek.max = String(max);
    if (!seek.matches(':active')) seek.value = String(Math.min(time, max));
  }

  const attach = useCallback(async (url: string, generation: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    hlsRef.current?.destroy();
    hlsRef.current = null;

    const blob = url.startsWith('blob:');
    if (audio.canPlayType('application/vnd.apple.mpegurl') && !blob) {
      audio.src = url;
      return;
    }

    const { default: Hls } = await import('hls.js');
    if (generation !== genRef.current) return;
    if (!Hls.isSupported()) {
      audio.src = url;
      return;
    }

    const hls = new Hls({ enableWorker: true, maxBufferLength: 30 });
    hlsRef.current = hls;
    await new Promise<void>((resolve, reject) => {
      hls.once(Hls.Events.MANIFEST_PARSED, () => resolve());
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data?.fatal) reject(new Error('hls'));
      });
      hls.loadSource(url);
      hls.attachMedia(audio);
    });
  }, []);

  const playAt = useCallback(
    async (i: number, quiet = false) => {
      const selected = tracksRef.current[i];
      if (!selected) return;
      const gen = ++genRef.current;
      dispatch({ type: 'load', index: i });
      audioRef.current?.pause();
      writeSeek(0, Number(seekRef.current?.max) || 0);

      try {
        const track = selected.streamUrl ? selected : await resolveTrack(selected);
        if (gen !== genRef.current) return;
        if (!track.streamUrl) {
          dispatch(quiet ? { type: 'stop' } : { type: 'fail', error: 'Preview unavailable for this track.' });
          return;
        }
        await attach(track.streamUrl, gen);
        if (gen !== genRef.current) return;
        const audio = audioRef.current;
        if (!audio) return;
        audio.currentTime = 0;
        await audio.play();
        if (gen === genRef.current) dispatch({ type: 'playing' });
      } catch (error) {
        if (gen !== genRef.current) return;
        if (quiet) dispatch({ type: 'stop' });
        else dispatch({
          type: 'fail',
          error: error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Preview ready. Tap Play to start.'
            : 'Could not start the preview. Tap Play to retry.',
        });
      }
    },
    [attach, resolveTrack]
  );

  playRef.current = playAt;

  function step(dir: -1 | 1) {
    const list = tracksRef.current;
    let i = indexRef.current;
    for (let n = 0; n < list.length; n++) {
      i = (i + dir + list.length) % list.length;
      if (list[i] && list[i].ready !== false) {
        void playAt(i);
        return;
      }
    }
    dispatch({ type: 'fail', error: 'No playable tracks loaded yet.' });
  }

  async function toggle() {
    const audio = audioRef.current;
    if (!audio || playback.phase === 'loading') return;
    if (playback.phase === 'playing') {
      audio.pause();
      return;
    }
    if (!audio.src || audio.ended || playback.phase === 'idle' || playback.phase === 'error') {
      await playAt(playback.index);
      return;
    }
    try {
      await audio.play();
    } catch {
      await playAt(playback.index);
    }
  }

  const current = tracks[playback.index];

  return (
    <div className="player">
      <audio
        ref={audioRef}
        preload="auto"
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          writeSeek(a.currentTime || 0, Number.isFinite(a.duration) ? a.duration : 0);
        }}
        onPlay={() => dispatch({ type: 'playing' })}
        onPause={() => dispatch({ type: 'paused' })}
        onEnded={() => {
          const list = tracksRef.current;
          const start = indexRef.current;
          for (let n = 1; n <= list.length; n++) {
            const i = (start + n) % list.length;
            if (list[i] && list[i].ready !== false) {
              void playRef.current(i, true);
              return;
            }
          }
          dispatch({ type: 'paused' });
        }}
      />

      <div className="player-head">
        <p className="player-label">Listen (TIDAL preview)</p>
        {current?.coverUrl ? (
          <img src={current.coverUrl} alt={`${current.title} album cover`} className="player-cover" width={48} height={48} />
        ) : null}
      </div>

      <div className="ctrl-row player-controls">
        <button type="button" className="ctrl" onClick={() => step(-1)} aria-label="Previous track">
          <span className="nf" aria-hidden>
            󰅁
          </span>
        </button>
        <button
          type="button"
          className="ctrl ctrl-wide"
          onClick={() => void toggle()}
          disabled={playback.phase === 'loading'}
          aria-label={playback.phase === 'playing' ? 'Pause' : playback.phase === 'loading' ? 'Loading preview' : 'Play'}
        >
          {playback.phase === 'playing' ? (
            <>
              <span className="nf" aria-hidden>
                󰏤
              </span>
              <span>Pause</span>
            </>
          ) : (
            <>
              <span className="nf" aria-hidden>
                󰐊
              </span>
              <span>{playback.phase === 'loading' ? 'Loading…' : 'Play'}</span>
            </>
          )}
        </button>
        <button type="button" className="ctrl" onClick={() => step(1)} aria-label="Next track">
          <span className="nf" aria-hidden>
            󰅂
          </span>
        </button>
      </div>

      <p className="player-now">
        {current?.title ?? 'Loading...'}
        {current?.starred ? (
          <>
            {' '}
            <span className="nf" aria-hidden>
              󰓎
            </span>
          </>
        ) : null}
      </p>

      <input
        ref={seekRef}
        className="player-seek"
        type="range"
        min={0}
        max={0}
        step={0.1}
        defaultValue={0}
        onChange={(e) => {
          const t = Number(e.target.value);
          const audio = audioRef.current;
          if (audio) audio.currentTime = t;
        }}
        aria-label="Seek"
      />

      <p className="player-label">{tracks.length} tracks</p>
      <ul className="player-tracks" aria-label="Tracks">
        {tracks.map((track, i) => (
          <li key={track.id}>
            <button
              type="button"
              className={i === playback.index ? 'active' : ''}
              onClick={() => void playAt(i)}
            >
              {track.title}
              {track.starred ? (
                <>
                  {' '}
                  <span className="nf" aria-hidden>
                    󰓎
                  </span>
                </>
              ) : null}
              {track.ready === false ? ' (n/a)' : ''}
            </button>
          </li>
        ))}
      </ul>

      {playback.error ? (
        <p className="err" role="alert">
          {playback.error}
        </p>
      ) : null}
    </div>
  );
}

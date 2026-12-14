import { useEffect, useRef, useState } from 'react';
import type { MusicTrack } from '@/content/types';
import type { PreviewMixer, PreviewState } from '@/lib/previewMixer';
import type { PreviewWarmth } from '@/lib/previewWarmth';

function canWarm() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !connection?.saveData && !connection?.effectiveType?.endsWith('2g') && !document.hidden;
}

type MixerModule = typeof import('@/lib/previewMixer');

function mobilePlaybackSession() {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!session) return;
  const previous = session.type;
  // Keep the media playback category previously provided by the native audio element.
  try { session.type = 'playback'; } catch { return; }
  return () => { if (session.type === 'playback') session.type = previous; };
}

const initial: PreviewState = {
  index: 0, phase: 'idle', loading: false, unavailable: [], error: '',
};

export default function BandPlayer({ catalog }: { catalog: MusicTrack[] }) {
  const [playback, setPlayback] = useState(initial);
  const seek = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const runtime = useRef<{ audio: AudioContext; mixer: Promise<PreviewMixer>; restoreSession?: () => void } | null>(null);

  const warm = useRef<{ module?: Promise<MixerModule>; pool?: PreviewWarmth }>({});

  function loadMixer() {
    const session = warm.current;
    return session.module ??= import('@/lib/previewMixer').then((module) => {
      session.pool = module.createPreviewWarmth();
      if (warm.current !== session) session.pool.close();
      return module;
    });
  }

  useEffect(() => {
    // The project must be open; parked homepage panes never hydrate.
    const first = catalog[0]?.id;
    const session = warm.current;
    let playerNear = false;
    const prepare = () => {
      if (!first || !canWarm() || runtime.current) return;
      void loadMixer().then(() => {
        if (warm.current !== session || runtime.current || !canWarm()) return;
        const neighbors = playerNear ? [catalog[1]?.id, catalog.at(-1)?.id] : [];
        session.pool?.prefetch([first, ...neighbors.filter((id): id is string => !!id)]);
      }).catch(() => {});
    };
    const timer = window.setTimeout(prepare, 32);
    const observer = canWarm() && player.current && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          if (!entry?.isIntersecting) return;
          playerNear = true;
          observer?.disconnect();
          prepare();
        }, { rootMargin: '240px' })
      : null;
    if (observer && player.current) observer.observe(player.current);
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      const live = runtime.current;
      runtime.current = null;
      warm.current.pool?.close();
      warm.current = {};
      if (!live) return;
      void live.mixer.then((mixer) => mixer.close()).catch(() => undefined);
      void live.audio.close().catch(() => undefined);
      live.restoreSession?.();
    };
  }, [catalog]);

  function run(action: (mixer: PreviewMixer) => void | Promise<void>, first = playback.index) {
    let live = runtime.current;
    try {
      if (!live) {
        // Unlock Web Audio directly in the tap, before loading any mixer code or media.
        const audio = new AudioContext();
        const session = warm.current;
        const mixer = loadMixer().then(({ createPreviewMixer }) => {
          if (audio.state === 'closed' || !session.pool) throw new Error('Player closed');
          return createPreviewMixer(audio, catalog.map((track) => track.id), setPlayback, (time, duration) => {
            const range = seek.current;
            if (!range) return;
            if (Number(range.max) !== duration) range.max = String(duration);
            if (!range.matches(':active')) range.value = String(time);
          }, session.pool, canWarm());
        });
        runtime.current = live = { audio, mixer, restoreSession: mobilePlaybackSession() };
        const id = catalog[first]?.id;
        const ready = id && session.pool?.has(id);
        setPlayback((state) => ready
          ? { ...state, selected: first }
          : { ...state, selected: first, phase: 'loading', loading: true });
      }
      const selected = live;
      void Promise.all([selected.audio.resume(), selected.mixer]).then(([, mixer]) => {
        if (runtime.current === selected) return action(mixer);
      }).catch(() => {
        if (runtime.current === selected) setPlayback({
          ...initial, phase: 'error', error: 'Could not start the preview. Tap Play to retry.',
        });
      });
    } catch {
      setPlayback({ ...initial, phase: 'error', error: 'Audio previews are not supported in this browser.' });
    }
  }

  const selected = playback.selected ?? playback.index;
  const current = catalog[selected];

  return (
    <div ref={player} className="player" aria-busy={playback.loading}>
      <div className="player-head">
        <p className="player-label">Listen (TIDAL preview)</p>
        {current?.coverSlot != null && (
          <span className="player-cover" role="img" aria-label={`${current.title} album cover`}
            style={{ backgroundPosition: `${current.coverSlot * 100 / 3}% center` }} />
        )}
      </div>

      <div className="ctrl-row player-controls">
        <button type="button" className="ctrl" onClick={() => run((mixer) => mixer.step(-1), catalog.length - 1)} aria-label="Previous track">
          <span className="nf" aria-hidden>
            󰅁
          </span>
        </button>
        <button
          type="button"
          className="ctrl ctrl-wide"
          onClick={() => run((mixer) => mixer.toggle())}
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
        <button type="button" className="ctrl" onClick={() => run((mixer) => mixer.step(1), Math.min(1, catalog.length - 1))} aria-label="Next track">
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
        ref={seek}
        className="player-seek"
        type="range"
        min={0}
        max={0}
        step={0.1}
        defaultValue={0}
        onChange={(e) => {
          const t = Number(e.target.value);
          run((mixer) => mixer.seek(t));
        }}
        aria-label="Seek"
      />

      <p className="player-label">{catalog.length} tracks</p>
      <ul className="player-tracks" aria-label="Tracks">
        {catalog.map((track, i) => (
          <li key={track.id}>
            <button
              type="button"
              className={i === selected ? 'active' : ''}
              onClick={() => run((mixer) => mixer.select(i), i)}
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
              {playback.unavailable.includes(i) ? ' (n/a)' : ''}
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

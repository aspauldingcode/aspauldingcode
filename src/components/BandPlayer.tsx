import { useEffect, useRef, useState } from 'react';
import type { MusicTrack } from '@/content/types';
import type { PreviewMixer, PreviewState } from '@/lib/previewMixer';
import type { PreviewWarmth } from '@/lib/previewWarmth';

function canWarm() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !connection?.saveData && !connection?.effectiveType?.endsWith('2g') && !document.hidden;
}

type MixerModule = typeof import('@/lib/previewMixer');
type Session = {
  module?: Promise<MixerModule>;
  pool?: PreviewWarmth;
  live?: { audio: AudioContext; mixer: Promise<PreviewMixer>; restoreSession?: () => void };
};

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
  const session = useRef<Session>({});

  function loadMixer(current: Session) {
    return current.module ??= import('@/lib/previewMixer').then((module) => {
      current.pool = module.createPreviewWarmth();
      if (session.current !== current) current.pool.close();
      return module;
    });
  }

  useEffect(() => {
    // The project must be open; parked homepage panes never hydrate.
    const first = catalog[0]?.id;
    const current = session.current;
    let playerNear = false;
    const prepare = () => {
      if (!first || current.live || !canWarm()) return;
      void loadMixer(current).then(() => {
        if (session.current !== current || current.live || !canWarm()) return;
        const ids = playerNear ? [first, catalog[1]?.id, catalog.at(-1)?.id] : [first];
        current.pool?.prefetch(ids.filter((id): id is string => !!id));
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
      session.current = {};
      current.pool?.close();
      if (current.live) {
        const { audio, mixer, restoreSession } = current.live;
        void mixer.then((instance) => instance.close()).catch(() => {});
        void audio.close().catch(() => {});
        restoreSession?.();
      }
    };
  }, [catalog]);

  function run(action: (mixer: PreviewMixer) => void | Promise<void>, first = playback.index) {
    const current = session.current;
    let live = current.live;
    try {
      if (!live) {
        // Unlock Web Audio directly in the tap, before loading any mixer code or media.
        const audio = new AudioContext();
        const mixer = loadMixer(current).then(({ createPreviewMixer }) => {
          if (audio.state === 'closed' || !current.pool) throw new Error('Player closed');
          return createPreviewMixer(audio, catalog.map((track) => track.id), setPlayback, (time, duration) => {
            const range = seek.current;
            if (!range) return;
            if (Number(range.max) !== duration) range.max = String(duration);
            if (!range.matches(':active')) range.value = String(time);
          }, current.pool, canWarm());
        });
        live = current.live = { audio, mixer, restoreSession: mobilePlaybackSession() };
        const id = catalog[first]?.id;
        const ready = id && current.pool?.has(id);
        setPlayback((state) => ready
          ? { ...state, selected: first }
          : { ...state, selected: first, phase: 'loading', loading: true });
      }
      void Promise.all([live.audio.resume(), live.mixer]).then(([, mixer]) => {
        if (session.current === current) return action(mixer);
      }).catch(() => {
        if (session.current === current) setPlayback({
          ...initial, phase: 'error', error: 'Could not start the preview. Tap Play to retry.',
        });
      });
    } catch {
      setPlayback({ ...initial, phase: 'error', error: 'Audio previews are not supported in this browser.' });
    }
  }

  const selected = playback.selected ?? playback.index;
  const current = catalog[selected];
  const playing = playback.phase === 'playing';
  const loading = playback.phase === 'loading';
  const transportLabel = playing ? 'Pause' : loading ? 'Loading…' : 'Play';
  const star = <>{' '}<span className="nf" aria-hidden>󰓎</span></>;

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
          disabled={loading}
          aria-label={loading ? 'Loading preview' : transportLabel}
        >
          <span className="nf" aria-hidden>{playing ? '󰏤' : '󰐊'}</span>
          <span>{transportLabel}</span>
        </button>
        <button type="button" className="ctrl" onClick={() => run((mixer) => mixer.step(1), Math.min(1, catalog.length - 1))} aria-label="Next track">
          <span className="nf" aria-hidden>
            󰅂
          </span>
        </button>
      </div>

      <p className="player-now">
        {current?.title ?? 'Loading...'}
        {current?.starred && star}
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
          const time = Number(e.currentTarget.value);
          run((mixer) => mixer.seek(time));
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
              {track.starred && star}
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

const BYTE_LIMIT = 2 * 1024 * 1024;
const DURATION_LIMIT = 45;

const encoded = byteCache<ArrayBuffer>(6 * 1024 * 1024, (bytes) => bytes.byteLength);

function byteCache<T>(limit: number, size: (value: T) => number) {
  const entries = new Map<string, T>();
  let total = 0;
  return {
    has: (id: string) => entries.has(id),
    get(id: string) {
      const value = entries.get(id);
      if (value === undefined) return;
      entries.delete(id);
      entries.set(id, value);
      return value;
    },
    set(id: string, value: T) {
      const bytes = size(value);
      if (bytes > limit || entries.has(id)) return;
      while (total + bytes > limit) {
        const oldest = entries.entries().next().value!;
        entries.delete(oldest[0]);
        total -= size(oldest[1]);
      }
      entries.set(id, value);
      total += bytes;
    },
  };
}

export function createPreviewAudioLoader(context: BaseAudioContext | (() => BaseAudioContext)) {
  // Cache decoded PCM for quick repeats, plus a smaller shared cache of
  // compressed previews for wider hopping and returning to the project.
  const decoded = byteCache<AudioBuffer>(32 * 1024 * 1024,
    (audio) => 4 * audio.length * audio.numberOfChannels);
  const load = async (id: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const resident = decoded.get(id);
    if (resident) return resident;
    const audio = await loadPreviewAudio(typeof context === 'function' ? context() : context, id, signal, encoded);
    decoded.set(id, audio);
    return audio;
  };
  return Object.assign(load, { has: decoded.has });
}

export class PreviewUnavailable extends Error {}

export async function getTrackPreview(id: string, signal?: AbortSignal) {
  const res = await fetch(`/api/tidal-tracks?media=audio&ids=${encodeURIComponent(id)}`, { signal });
  if (!res.ok) throw new Error('Preview service unavailable');
  const body = (await res.json()) as { tracks?: { id: string; uri?: string | null; manifest?: string }[] };
  const row = body.tracks?.find((track) => track.id === id);
  if (!row) throw new Error('Preview response missing the selected track');
  return row;
}

function proxyUrl(path: string, base = location.href) {
  const url = new URL(path, base);
  if (url.origin !== location.origin || url.pathname !== '/api/tidal-hls-proxy') {
    throw new Error('Unexpected preview source');
  }
  return url.href;
}

async function get(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Could not load preview media');
  return response;
}

function lines(text: string) {
  const list = text.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (list[0] !== '#EXTM3U') throw new Error('Unsupported preview playlist');
  return list;
}

export async function loadPreviewAudio(
  context: BaseAudioContext, id: string, signal: AbortSignal,
  cache?: ReturnType<typeof byteCache<ArrayBuffer>>,
): Promise<AudioBuffer> {
  async function decode(bytes: ArrayBuffer) {
    // decodeAudioData transfers ownership of its input; retain the original.
    const audio = await context.decodeAudioData(cache ? bytes.slice(0) : bytes);
    signal.throwIfAborted();
    if (audio.duration > DURATION_LIMIT) throw new Error('Preview too long');
    return audio;
  }
  const saved = cache?.get(id);
  if (saved) return decode(saved);
  const row = await getTrackPreview(id, signal);
  if (!row.uri && !row.manifest) throw new PreviewUnavailable();
  const base = row.uri ? proxyUrl(row.uri) : location.href;
  const playlist = lines(row.manifest || await (await get(base, signal)).text());
  const variants = playlist.flatMap((line, i) => {
    if (!line.startsWith('#EXT-X-STREAM-INF:') || !playlist[i + 1] || playlist[i + 1].startsWith('#')) return [];
    const bitrate = Number(line.match(/(?:[:,])BANDWIDTH=(\d+)/)?.[1] ?? Infinity);
    return [{ bitrate, url: proxyUrl(playlist[i + 1], base) }];
  }).sort((a, b) => a.bitrate - b.bitrate);
  for (const variant of variants.length ? variants.slice(0, 2) : [null]) {
    const url = variant?.url ?? base;
    const media = variant ? lines(await (await get(url, signal)).text()) : playlist;
    const maps = media.filter(line => line.startsWith('#EXT-X-MAP:'));
    const init = maps[0]?.match(/URI="([^"]+)"/)?.[1];
    const duration = media.reduce((total, line) => total + (line.startsWith('#EXTINF:') ? parseFloat(line.slice(8)) : 0), 0);
    const segments = media.filter(line => !line.startsWith('#'));
    // This intentionally handles the clear, finite AAC/fMP4 previews TIDAL supplies,
    // not live streams, encrypted media, multiple maps, or byte-range playlists.
    if (!media.includes('#EXT-X-ENDLIST') || !init || maps.length !== 1 ||
        maps[0].includes('BYTERANGE') || !(duration > 0 && duration <= DURATION_LIMIT) ||
        segments.length < 1 || segments.length > 24 ||
        media.some(line => /^#EXT-X-(KEY|BYTERANGE|DISCONTINUITY)(?::|$)/.test(line))) {
      throw new Error('Unsupported preview format');
    }
    const parts: ArrayBuffer[] = [];
    const urls = [init, ...segments].map(path => proxyUrl(path, url));
    let size = 0;
    for (let i = 0; i < urls.length; i += 4) {
      parts.push(...await Promise.all(urls.slice(i, i + 4).map(async part => {
        const response = await get(part, signal);
        if (Number(response.headers.get('content-length')) > BYTE_LIMIT) throw new Error('Preview too large');
        const bytes = await response.arrayBuffer();
        size += bytes.byteLength;
        if (size > BYTE_LIMIT) throw new Error('Preview too large');
        return bytes;
      })));
    }
    const source = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      source.set(new Uint8Array(part), offset);
      offset += part.byteLength;
    }
    try {
      const audio = await decode(source.buffer);
      cache?.set(id, source.buffer);
      return audio;
    } catch (error) {
      // Some decoders accept AAC-LC but not the smaller HE-AAC rendition.
      if (!(error instanceof DOMException) || error.name !== 'EncodingError' ||
          !variant || variants[0] !== variant || variants.length < 2) throw error;
    }
  }
  throw new Error('No decodable preview');
}

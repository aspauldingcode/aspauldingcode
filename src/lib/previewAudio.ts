import { createPreviewLoader } from './trackPreview';

const BYTE_LIMIT = 2 * 1024 * 1024;
const DURATION_LIMIT = 45;

export type PreviewAudio = { audio: AudioBuffer; cover: string | null };

export class PreviewUnavailable extends Error {}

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
): Promise<PreviewAudio> {
  const row = await createPreviewLoader()(id, signal);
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
      const audio = await context.decodeAudioData(source.buffer);
      signal.throwIfAborted();
      if (audio.duration > DURATION_LIMIT) throw new Error('Preview too long');
      return { audio, cover: row.coverUrl ?? null };
    } catch (error) {
      // Some decoders accept AAC-LC but not the smaller HE-AAC rendition.
      if (!(error instanceof DOMException) || error.name !== 'EncodingError' ||
          !variant || variants[0] !== variant || variants.length < 2) throw error;
    }
  }
  throw new Error('No decodable preview');
}

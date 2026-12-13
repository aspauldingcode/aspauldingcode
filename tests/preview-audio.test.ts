import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPreviewAudio, PreviewUnavailable } from '@/lib/previewAudio';

const signal = new AbortController().signal;
const proxy = (part: string) => '/api/tidal-hls-proxy?part=' + part;

function setup(media: string, row?: Record<string, unknown>) {
  const paths: string[] = [];
  const decode = vi.fn(async (_bytes: ArrayBuffer) => ({ duration: 30 }));
  vi.stubGlobal('location', new URL('https://portfolio.example/work/modernorange-band'));
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, location.href);
    if (url.pathname === '/api/tidal-tracks') {
      return Response.json({ tracks: [{ id: 'abc', uri: proxy('master'), ...row }] });
    }
    const part = url.searchParams.get('part')!;
    paths.push(part);
    if (part === 'master') return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=300000\n' +
      proxy('large') + '\n#EXT-X-STREAM-INF:BANDWIDTH=96000\n' + proxy('small'));
    if (part === 'small' || part === 'large') return new Response(media);
    return new Response(new Uint8Array([{ init: 1, first: 2, second: 3 }[part] ?? 0]));
  }));
  return { context: { decodeAudioData: decode } as unknown as BaseAudioContext, decode, paths };
}

const media = '#EXTM3U\n#EXT-X-MAP:URI="' + proxy('init') +
  '"\n#EXTINF:4,\n' + proxy('first') + '\n#EXTINF:2,\n' + proxy('second') + '\n#EXT-X-ENDLIST';

afterEach(() => vi.unstubAllGlobals());

describe('TIDAL preview decoding', () => {
  it('decodes the small complete fMP4 preview in playlist order', async () => {
    const { context, decode, paths } = setup(media);
    await loadPreviewAudio(context, 'abc', signal);
    expect(paths).toEqual(['master', 'small', 'init', 'first', 'second']);
    expect(Array.from(new Uint8Array(decode.mock.calls[0]![0]))).toEqual([1, 2, 3]);
  });

  it('tries the other rendition only after a codec failure', async () => {
    const { context, decode, paths } = setup(media);
    decode.mockRejectedValueOnce(new DOMException('unsupported codec', 'EncodingError'));
    await loadPreviewAudio(context, 'abc', signal);
    expect(paths).toContain('large');
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('rejects off-origin or encrypted media without fetching it', async () => {
    const { context, paths } = setup(media.replace(proxy('first'), 'https://external.example/content'));
    await expect(loadPreviewAudio(context, 'abc', signal)).rejects.toThrow('Unexpected preview source');
    expect(paths).toEqual(['master', 'small']);
    const encrypted = setup(media.replace('#EXTINF:4,', '#EXT-X-KEY:METHOD=AES-128\n#EXTINF:4,'));
    await expect(loadPreviewAudio(encrypted.context, 'abc', signal)).rejects.toThrow('Unsupported preview format');
    expect(encrypted.paths).toEqual(['master', 'small']);
  });

  it('distinguishes an unavailable catalog preview', async () => {
    const { context } = setup(media, { uri: null });
    await expect(loadPreviewAudio(context, 'abc', signal)).rejects.toBeInstanceOf(PreviewUnavailable);
  });
});

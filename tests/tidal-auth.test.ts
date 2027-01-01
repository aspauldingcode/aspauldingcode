import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIContext } from 'astro';

const AUTH = 'https://auth.tidal.com/v1/oauth2/token';
const API = new URL('https://openapi.tidal.com/v2/tracks/fixture');
const CLIENT_ID = 'synthetic-client-id';
const SECRET = 'synthetic-client-secret';
const NOW = Date.UTC(2026, 0, 1);
const IDS = ['414437123', '414338312', '414338313', '414338316', '414338315', '414271124',
  '414271123', '414350692', '414350687', '414350688', '414350700'];
let mock: ReturnType<typeof vi.fn<typeof fetch>>;

function token(value: string, expires = 3600) {
  return Response.json({ access_token: value, expires_in: expires, token_type: 'Bearer' });
}
function authHeader(init?: RequestInit) {
  return new Headers(init?.headers).get('authorization');
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
async function request(query: string) {
  const { GET } = await import('@/pages/api/tidal-tracks');
  return GET({ url: new URL(`https://portfolio.invalid/api/tidal-tracks?${query}`) } as APIContext);
}
function fixtureManifest(expires?: number) {
  // Synthetic test response only; no real provider manifest or media is fetched.
  const uri = 'https://fixture.invalid/synthetic' + (expires === undefined ? '' : `?Expires=${expires}`);
  return Response.json({ data: { attributes: { trackPresentation: 'PREVIEW', uri } } });
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('TIDAL_CLIENT_ID', CLIENT_ID);
  vi.stubEnv('TIDAL_CLIENT_SECRET', SECRET);
  mock = vi.fn<typeof fetch>();
  // No test can make a real provider or audio network request.
  vi.stubGlobal('fetch', mock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('server-only TIDAL OAuth', () => {
  it('shares one concurrent mint, reuses a warm token, and sets timeout/redirect protections', async () => {
    const held = deferred<Response>();
    mock.mockImplementation(async (input, init) => {
      if (String(input) === AUTH) {
        expect(init?.method).toBe('POST');
        expect(init?.body).toBe('grant_type=client_credentials');
        expect(authHeader(init)).toBe(`Basic ${Buffer.from(CLIENT_ID + ':' + SECRET).toString('base64')}`);
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        expect(init?.cache).toBe('no-store');
        expect(init?.redirect).toBe('error');
        return held.promise;
      }
      expect(String(input)).toBe(API.href);
      expect(authHeader(init)).toBe('Bearer fixture-token');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.redirect).toBe('error');
      return Response.json({ ok: true });
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    const requests = Array.from({ length: 8 }, () => fetchTidal(API));
    expect(mock).toHaveBeenCalledTimes(1);
    held.resolve(token('fixture-token'));
    await Promise.all(requests);
    await fetchTidal(API);
    expect(mock.mock.calls.filter(([url]) => String(url) === AUTH)).toHaveLength(1);
    expect(mock).toHaveBeenCalledTimes(10);
  });

  it('refreshes short-lived tokens before expiry and subtracts time spent minting', async () => {
    let mints = 0;
    mock.mockImplementation(async (input) => {
      if (String(input) === AUTH) {
        mints++;
        vi.setSystemTime(Date.now() + 200);
        return token(`token-${mints}`, 2);
      }
      return Response.json({});
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    await fetchTidal(API);
    vi.setSystemTime(NOW + 1799);
    await fetchTidal(API);
    expect(mints).toBe(1);
    vi.setSystemTime(NOW + 1800);
    await fetchTidal(API);
    expect(mints).toBe(2);
  });

  it('does not extend a token when wall-clock time moves backwards', async () => {
    let mints = 0;
    mock.mockImplementation(async (input) => String(input) === AUTH
      ? token(`token-${++mints}`, 2) : Response.json({}));
    const { fetchTidal } = await import('@/lib/tidalAuth');
    await fetchTidal(API);
    vi.setSystemTime(NOW - 60_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await fetchTidal(API);
    expect(mints).toBe(2);
  });

  it.each([undefined, null, 0, -2, '123', Infinity, 0.2, 1e20])(
    'refuses invalid expires_in %s without fetching resource data', async (expires) => {
      mock.mockResolvedValueOnce(Response.json({ access_token: 'fixture-token', expires_in: expires }));
      const { fetchTidal } = await import('@/lib/tidalAuth');
      await expect(fetchTidal(API)).rejects.toThrow('Invalid TIDAL authentication response');
      expect(mock).toHaveBeenCalledTimes(1);
    },
  );

  it('refuses a token whose stated lifetime elapsed while minting', async () => {
    mock.mockImplementation(async () => {
      vi.setSystemTime(NOW + 1_000);
      return token('late-token', 1);
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    await expect(fetchTidal(API)).rejects.toThrow('expired');
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('handles a delayed old 401 without evicting a newly minted token', async () => {
    const first401 = deferred<Response>();
    const late401 = deferred<Response>();
    const requestsStarted = deferred<void>();
    let mints = 0;
    let oldRequests = 0;
    mock.mockImplementation(async (input, init) => {
      if (String(input) === AUTH) return token(`token-${++mints}`);
      if (authHeader(init) === 'Bearer token-1') {
        const which = ++oldRequests;
        if (which === 2) requestsStarted.resolve();
        return which === 1 ? first401.promise : late401.promise;
      }
      expect(authHeader(init)).toBe('Bearer token-2');
      return Response.json({ ok: true });
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    const one = fetchTidal(API);
    const two = fetchTidal(API);
    await requestsStarted.promise;
    first401.resolve(new Response(null, { status: 401 }));
    await one;
    late401.resolve(new Response(null, { status: 401 }));
    await two;
    await fetchTidal(API);
    expect(mints).toBe(2);
    expect(oldRequests).toBe(2);
  });

  it('stops a second 401, then permits recovery on a later request', async () => {
    let mints = 0;
    mock.mockImplementation(async (input, init) => {
      if (String(input) === AUTH) return token(`token-${++mints}`);
      return new Response(null, { status: authHeader(init) === 'Bearer token-3' ? 200 : 401 });
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    await expect(fetchTidal(API)).rejects.toThrow('authentication rejected');
    expect(mock).toHaveBeenCalledTimes(4);
    await expect(fetchTidal(API)).rejects.toThrow('authentication unavailable');
    expect(mock).toHaveBeenCalledTimes(4);
    vi.setSystemTime(NOW + 1_000);
    expect((await fetchTidal(API)).status).toBe(200);
    expect(mints).toBe(3);
  });

  it('shares a failed mint, honors auth Retry-After, then recovers', async () => {
    let mints = 0;
    mock.mockImplementation(async (input) => {
      if (String(input) === AUTH) {
        return ++mints === 1 ? new Response('synthetic failure', {
          status: 429, headers: { 'Retry-After': '5' },
        }) : token('recovered');
      }
      return Response.json({});
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    expect((await Promise.allSettled([fetchTidal(API), fetchTidal(API), fetchTidal(API)]))
      .every((r) => r.status === 'rejected')).toBe(true);
    vi.setSystemTime(NOW + 4999);
    await expect(fetchTidal(API)).rejects.toThrow('authentication unavailable');
    expect(mints).toBe(1);
    vi.setSystemTime(NOW + 5000);
    expect((await fetchTidal(API)).ok).toBe(true);
    expect(mints).toBe(2);
  });

  it('does not invalidate credentials on API 429, and honors an HTTP-date cooldown', async () => {
    let calls = 0;
    mock.mockImplementation(async (input) => {
      if (String(input) === AUTH) return token('same-token');
      return ++calls === 1 ? new Response(null, {
        status: 429, headers: { 'Retry-After': new Date(NOW + 4000).toUTCString() },
      }) : Response.json({});
    });
    const { fetchTidal } = await import('@/lib/tidalAuth');
    expect((await fetchTidal(API)).status).toBe(429);
    await expect(fetchTidal(API)).rejects.toThrow('temporarily unavailable');
    vi.setSystemTime(NOW + 4000);
    expect((await fetchTidal(API)).ok).toBe(true);
    expect(mock.mock.calls.filter(([input]) => String(input) === AUTH)).toHaveLength(1);
  });

  it('bounds both auth and resource calls with AbortSignal and permits later recovery', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    mock.mockRejectedValueOnce(new DOMException('synthetic timeout', 'TimeoutError'));
    mock.mockResolvedValueOnce(token('recovered')).mockResolvedValueOnce(Response.json({}));
    const { fetchTidal } = await import('@/lib/tidalAuth');
    await expect(fetchTidal(API)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect((await fetchTidal(API)).ok).toBe(true);
    expect(timeout.mock.calls).toEqual([[8000], [8000], [8000]]);
    expect(mock.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true);
  });

  it('rejects another origin and fails without credentials without fetching', async () => {
    const { fetchTidal } = await import('@/lib/tidalAuth');
    await expect(fetchTidal(new URL('https://fixture.invalid/'))).rejects.toThrow('Unexpected');
    vi.stubEnv('TIDAL_CLIENT_SECRET', '');
    await expect(fetchTidal(API)).rejects.toThrow('authentication unavailable');
    expect(mock).not.toHaveBeenCalled();
  });
});

describe('ModernOrange preview token boundary', () => {
  it.each(['ids=', 'ids=123', `ids=${IDS[0]},123`, `ids=${IDS[0]},${IDS[0]}`, 'ids=' + '1'.repeat(1025)])(
    'rejects invalid catalog requests before minting (%s)', async (query) => {
      const response = await request(query);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(mock).not.toHaveBeenCalled();
    },
  );

  it('permits the actual authored catalog without duplicates and does not expose token or secret', async () => {
    mock.mockImplementation(async (input) => {
      if (String(input) === AUTH) return token('private-fixture-token');
      const url = new URL(String(input));
      expect(url.origin).toBe('https://openapi.tidal.com');
      expect(IDS).toContain(url.pathname.split('/').at(-1));
      return fixtureManifest();
    });
    const response = await request('media=audio&ids=' + IDS.join(','));
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(JSON.parse(body).tracks.map((track: { id: string }) => track.id)).toEqual(IDS);
    expect(body).not.toContain('private-fixture-token');
    expect(body).not.toContain(SECRET);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mock.mock.calls.filter(([input]) => String(input) === AUTH)).toHaveLength(1);
  });

  it('refreshes credentials once across different concurrent allowed track requests', async () => {
    let mints = 0;
    mock.mockImplementation(async (input, init) => {
      if (String(input) === AUTH) return token(`token-${++mints}`);
      return authHeader(init) === 'Bearer token-1'
        ? new Response(null, { status: 401 }) : fixtureManifest();
    });
    const responses = await Promise.all(IDS.slice(0, 4).map(id => request('media=audio&ids=' + id)));
    expect(responses.every(r => r.status === 200)).toBe(true);
    expect(mints).toBe(2);
  });

  it('does not return stale signed results or keep a vendor 429 cached after recovery', async () => {
    let calls = 0;
    mock.mockImplementation(async (input) => {
      if (String(input) === AUTH) return token('same-token');
      calls++;
      return calls === 1 ? fixtureManifest((NOW + 2000) / 1000) :
        calls === 2 ? new Response(null, { status: 429, headers: { 'Retry-After': '5' } }) :
          fixtureManifest();
    });
    const query = 'media=audio&ids=' + IDS[0];
    expect((await request(query)).status).toBe(200);
    vi.setSystemTime(NOW + 1799);
    expect((await request(query)).status).toBe(200);
    expect(calls).toBe(1);
    vi.setSystemTime(NOW + 1800);
    expect((await request(query)).status).toBe(503);
    expect((await request(query)).status).toBe(503);
    expect(calls).toBe(2);
    vi.setSystemTime(NOW + 6800);
    expect((await request(query)).status).toBe(200);
    expect(calls).toBe(3);
  });

  it('retries one short transient 5xx or 429, but never repeated failures', async () => {
    let calls = 0;
    mock.mockImplementation(async (input) => {
      if (String(input) === AUTH) return token('same-token');
      calls++;
      return calls === 1 ? new Response(null, { status: 429, headers: { 'Retry-After': '1' } }) : fixtureManifest();
    });
    const response = request('media=audio&ids=' + IDS[0]);
    await vi.advanceTimersByTimeAsync(1500);
    expect((await response).status).toBe(200);
    expect(calls).toBe(2);

    mock.mockImplementation(async () => new Response(null, { status: 503 }));
    const unavailable = request('media=audio&ids=' + IDS[1]);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await unavailable).status).toBe(503);
    expect(mock.mock.calls.filter(([input]) => String(input).includes('/' + IDS[1]))).toHaveLength(2);
  });

  it('also refreshes through metadata requests without retrieving media', async () => {
    let mints = 0;
    mock.mockImplementation(async (input, init) => {
      if (String(input) === AUTH) return token(`token-${++mints}`);
      const url = new URL(String(input));
      expect(url.origin).toBe('https://openapi.tidal.com');
      if (url.pathname.startsWith('/v2/trackManifests/')) return fixtureManifest();
      if (authHeader(init) === 'Bearer token-1') return new Response(null, { status: 401 });
      if (url.pathname.startsWith('/v2/tracks/')) return Response.json({
        data: {}, included: [{ type: 'albums', id: 'fixture-album', attributes: { title: 'Fixture', type: 'EP' } }],
      });
      if (url.pathname.includes('/relationships/coverArt')) {
        return Response.json({ data: [{ id: 'fixture-art' }] });
      }
      expect(url.pathname).toBe('/v2/artworks/fixture-art');
      return Response.json({ data: { attributes: { files: [{ href: 'https://fixture.invalid/cover', meta: { width: 100 } }] } } });
    });
    const response = await request('ids=' + IDS[0]);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.tracks[0]).toMatchObject({ releaseTitle: 'Fixture', releaseType: 'EP', coverUrl: 'https://fixture.invalid/cover' });
    expect(mints).toBe(2);
  });

  it('does not retry a 403 or cache a missing manifest; subsequent requests may recover', async () => {
    mock.mockResolvedValueOnce(token('same-token'))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(fixtureManifest());
    const query = 'media=audio&ids=' + IDS[0];
    const rejected = await request(query);
    expect(rejected.status).toBe(200);
    expect((await rejected.json()).tracks[0].uri).toBeNull();
    expect(mock).toHaveBeenCalledTimes(2);
    expect((await request(query)).status).toBe(200);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it('never leaks provider error bodies, exception text or a rejected token', async () => {
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    mock.mockImplementationOnce(async () => { throw new Error(SECRET); });
    const failure = await request('media=audio&ids=' + IDS[0]);
    expect(failure.status).toBe(503);
    expect(await failure.text()).toBe('{"error":"TIDAL preview service unavailable"}');
    mock.mockImplementation(async (input) => String(input) === AUTH ? token('private-fixture-token') :
      new Response(SECRET, { status: 401 }));
    const rejected = await request('media=audio&ids=' + IDS[0]);
    expect(rejected.status).toBe(503);
    expect(await rejected.text()).not.toContain(SECRET);
    expect(mock).toHaveBeenCalledTimes(5);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

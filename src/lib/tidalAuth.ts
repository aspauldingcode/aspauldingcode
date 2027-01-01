// Server-only client-credentials authentication. No tokens are persisted or
// returned to clients. Each warm server instance shares one in-flight mint.
type Token = Readonly<{ value: string; expiresAt: number; monotonicExpiry: number }>;

const AUTH_URL = 'https://auth.tidal.com/v1/oauth2/token';
const API_ORIGIN = 'https://openapi.tidal.com';
const TIMEOUT_MS = 8_000;
let cached: Token | null = null;
let minting: Promise<Token> | null = null;
let authRetryAt = 0;
let apiRetryAt = 0;

// Retry-After may be delta-seconds or an HTTP date. Never wait indefinitely
// inside an API invocation: callers can fail fast until a longer window ends.
export function tidalRetryDelay(response: Response, fallbackMs: number): number {
  const raw = response.headers.get('Retry-After')?.trim();
  if (raw) {
    const value = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
    if (Number.isSafeInteger(value)) return Math.max(0, value);
  }
  return fallbackMs;
}

function retryDeadline(response: Response, fallbackMs: number) {
  const now = Date.now();
  return Math.min(Number.MAX_SAFE_INTEGER, now + tidalRetryDelay(response, fallbackMs));
}

async function mint(): Promise<Token> {
  const clientId = process.env.TIDAL_CLIENT_ID;
  const clientSecret = process.env.TIDAL_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('TIDAL authentication unavailable');

  // Count the network round trip against the provider's stated lifetime.
  const started = Date.now();
  const monotonicStarted = performance.now();
  const response = await fetch(AUTH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    authRetryAt = Math.max(authRetryAt, retryDeadline(response, 1_000));
    throw new Error('TIDAL authentication unavailable');
  }
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object') throw new Error('Invalid TIDAL authentication response');

  const { access_token: value, expires_in: seconds } = data as Record<string, unknown>;
  // Never guess expiry or extend a short token's lifetime.
  if (typeof value !== 'string' || !value || /[\s\x00-\x1f\x7f]/.test(value) ||
      typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0 ||
      seconds > Number.MAX_SAFE_INTEGER / 1000) {
    throw new Error('Invalid TIDAL authentication response');
  }
  const ttl = seconds * 1000;
  const usableTime = ttl - Math.min(60_000, ttl / 10);
  const expiresAt = started + usableTime;
  const monotonicExpiry = monotonicStarted + usableTime;
  if (!Number.isSafeInteger(Math.floor(expiresAt)) || expiresAt <= Date.now() || monotonicExpiry <= performance.now()) {
    throw new Error('TIDAL authentication expired');
  }
  return { value, expiresAt, monotonicExpiry };
}

function getToken(): Promise<Token> {
  if (cached && Date.now() < cached.expiresAt && performance.now() < cached.monotonicExpiry) {
    return Promise.resolve(cached);
  }
  if (!minting) {
    if (Date.now() < authRetryAt) return Promise.reject(new Error('TIDAL authentication unavailable'));
    minting = mint().then((token) => {
      cached = token;
      return token;
    }).finally(() => {
      minting = null;
    });
  }
  return minting;
}

function invalidate(token: Token) {
  // A delayed 401 for an older token must not evict a freshly minted token.
  if (cached === token) cached = null;
}

export async function fetchTidal(url: URL): Promise<Response> {
  if (url.origin !== API_ORIGIN || url.username || url.password) {
    throw new Error('Unexpected TIDAL API origin');
  }
  const request = async (token: Token) => {
    if (Date.now() < apiRetryAt) throw new Error('TIDAL API temporarily unavailable');
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token.value}`,
        Accept: 'application/vnd.api+json',
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 429 || (response.status >= 500 && response.headers.has('Retry-After'))) {
      apiRetryAt = Math.max(apiRetryAt, retryDeadline(response, 300));
    }
    return response;
  };

  if (Date.now() < apiRetryAt) throw new Error('TIDAL API temporarily unavailable');
  const first = await getToken();
  const response = await request(first);
  if (response.status !== 401) return response;
  invalidate(first);
  void response.body?.cancel().catch(() => {});

  // Exactly one re-mint/retry; a second rejection aborts the batch instead of
  // letting an outer manifest retry loop repeatedly mint credentials.
  const next = await getToken();
  const retry = await request(next);
  if (retry.status === 401) {
    invalidate(next);
    // Protect a misconfigured or revoked credential from a burst across
    // different incoming requests, but allow a later recovery.
    if (!cached) authRetryAt = Math.max(authRetryAt, Date.now() + 1_000);
    void retry.body?.cancel().catch(() => {});
    throw new Error('TIDAL authentication rejected');
  }
  return retry;
}

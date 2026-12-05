import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  loadDotenvSafely,
  readEnvVar,
  createApiClient,
  createThrottle,
  cancellableSleep,
  ApiError,
  type ApiClient,
  type Throttle,
} from '@chrischall/mcp-utils';

// Load .env for local dev (guarded; the mcpb bundle omits dotenv). The
// try/catch mirrors client.ts: in a runtime where `import.meta.url` is
// undefined, `fileURLToPath(undefined)` throws at module init — and since
// tools/attendance.ts imports this module statically, an unguarded throw here
// would take the whole server down, not just the attendance tools.
try {
  const dir = dirname(fileURLToPath(import.meta.url));
  await loadDotenvSafely({ path: join(dir, '..', '.env'), override: false });
} catch {
  /* non-Node runtime (Workers): no .env to load */
}

const RETRY_5XX = 3; // www.setlist.fm intermittently returns 500/502/503 from its gateway
const RETRY_DELAY_MS = 1200;
const RETRYABLE_5XX = [500, 502, 503, 504];

/**
 * Is this a transient gateway error (500/502/503/504)? Detected from
 * ApiError's real `.status` — never from the message, so a 404 page whose body
 * happens to mention "503" doesn't count.
 */
export function isTransient5xx(err: unknown): err is ApiError {
  return err instanceof ApiError && RETRYABLE_5XX.includes(err.status);
}

// Retry transient gateway errors on idempotent reads only (see isTransient5xx). Kept as a local helper (rather than
// the client-level `retry.statuses` option) because the 5xx policy here
// (3 retries × 1.2s) intentionally differs from the client's 429 policy
// (1 retry × 2s), and `RetryPolicy` shares one count/delay across all statuses.
async function retryOn5xx<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_5XX; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < RETRY_5XX && isTransient5xx(err)) {
        // Rejects with the abort reason the moment the tool call is cancelled,
        // so a cancelled call stops waiting instead of sleeping out the backoff.
        await cancellableSleep(RETRY_DELAY_MS);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

const BASE_URL = 'https://www.setlist.fm';
const SERVICE_NAME = 'setlist.fm (web)';
const REQUEST_TIMEOUT_MS = 20_000;
// Minimum gap between authenticated website requests. A burst of rapid
// authenticated writes appears to get the session throttled/invalidated
// mid-batch (the website is not the ~2 req/sec public API), so every fetch is
// funnelled through a serialized `createThrottle` queue — concurrent calls
// line up and fire one-per-interval instead of racing the pacer and bursting
// together. Injectable now/sleep/paceMs for tests.
const WRITE_PACE_MS = 600;

interface WebClientDeps {
  api?: ApiClient;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  paceMs?: number;
}
// A browser-like UA; the bare default can trip the site's bot heuristics.
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/**
 * Authenticated client for the setlist.fm **website** (not the public REST API).
 * The site has no JSON API for user actions — it's server-rendered HTML plus
 * Apache Wicket stateful AJAX, authenticated by the logged-in session cookie.
 *
 * Auth resolves in order: `SETLIST_SESSION_COOKIE` (env) → a fetchproxy
 * `read_cookies` bootstrap from the signed-in browser tab (lazy, optional) →
 * a deferred config error at request time. Kept entirely separate from the
 * api-key `SetlistClient` so the public-API tools never depend on a session.
 */
export class SetlistWebClient {
  private cookie: string | null;
  /**
   * Where `cookie` came from. Only a browser-lifted cookie can be renewed —
   * an env-supplied `SETLIST_SESSION_COOKIE` is static, so re-lifting on its
   * behalf would burn a bridge round-trip to produce the same dead value.
   */
  private cookieSource: 'env' | 'lift' | null;
  /** In-flight re-lift, shared by concurrent callers. See {@link relift}. */
  private reliftInFlight: Promise<boolean> | null = null;
  /** In-flight cookie resolve, shared so one session needs one bridge trip. */
  private resolveInFlight: Promise<string> | null = null;
  private readonly api: ApiClient;
  private readonly throttle: Throttle;

  constructor(deps: WebClientDeps = {}) {
    this.cookie = readEnvVar('SETLIST_SESSION_COOKIE') ?? null;
    this.cookieSource = this.cookie ? 'env' : null;
    this.api =
      deps.api ??
      createApiClient({
        baseUrl: BASE_URL,
        serviceName: SERVICE_NAME,
        timeout: REQUEST_TIMEOUT_MS,
        retry: { count: 1, delayMs: 2000 },
        baseHeaders: { 'User-Agent': USER_AGENT },
      });
    // Serialized min-interval scheduler: concurrent calls queue in submission
    // order and each starts >= paceMs after the previous START — unlike a bare
    // lastCallAt check, two concurrent calls can't both read the same
    // timestamp, sleep the same remainder, and fire together. The first call
    // never waits. Mirrors the resolve_concerts pacer.
    this.throttle = createThrottle({
      minIntervalMs: deps.paceMs ?? WRITE_PACE_MS,
      now: deps.now ?? Date.now,
      // Unset → the throttle's own cancellable wait.
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
    });
  }

  /**
   * Resolve the session cookie: `SETLIST_SESSION_COOKIE` (env, read at
   * construction) first, else the shared three-path resolver in
   * fetchproxy-cookie.ts — a one-time fetchproxy `read_cookies` grab from the
   * signed-in tab (lazy-imported so the env path never loads the bridge). The
   * resolver throws an actionable, deferred config error when nothing is
   * configured. The resolved cookie is cached on the instance for the process.
   */
  private async requireCookie(): Promise<string> {
    if (this.cookie) return this.cookie;
    // Single-flighted, not just cached. relift() shares an in-flight RE-lift,
    // but the window it opens — cookie momentarily null — is exactly when a
    // concurrent request can arrive here and start a second bridge round-trip
    // for the same session. Sharing the resolve closes that window too.
    if (this.resolveInFlight) return this.resolveInFlight;
    const p = (async () => {
      const { resolveSessionCookie } = await import('./fetchproxy-cookie.js');
      const { cookieHeader } = await resolveSessionCookie();
      this.cookie = cookieHeader;
      this.cookieSource = 'lift';
      return cookieHeader;
    })().finally(() => {
      if (this.resolveInFlight === p) this.resolveInFlight = null;
    });
    this.resolveInFlight = p;
    return p;
  }

  /**
   * Re-read the browser session, replacing a stale lifted cookie.
   *
   * Callers detect the dead session themselves — a logged-out setlist.fm page
   * renders with a sign-in link and no authenticated controls, which is a
   * page-shape signal this transport cannot see. Without this the cached
   * cookie outlived the session it represented: the first expiry wedged the
   * client for the whole process even though the browser was still signed in.
   *
   * Single-flighted on purpose. The write throttle serializes *requests*, but
   * callers invalidate from the tool layer outside it, so two concurrent
   * attendance writes could both see a logged-out page and race: the first
   * clears the cookie, the second finds nothing lifted to clear, concludes
   * there is no renewal available, and gives up while a perfectly good re-lift
   * is in flight. Sharing one in-flight lift means both callers get the same
   * answer and neither skips its retry.
   *
   * Returns false when there is nothing worth re-lifting (env-supplied cookie,
   * or none resolved), so callers can skip a pointless re-read.
   */
  async relift(): Promise<boolean> {
    if (this.reliftInFlight) return this.reliftInFlight;
    if (this.cookieSource !== 'lift') return false;
    const p = (async () => {
      this.cookie = null;
      this.cookieSource = null;
      await this.requireCookie();
      return true;
    })().finally(() => {
      if (this.reliftInFlight === p) this.reliftInFlight = null;
    });
    this.reliftInFlight = p;
    return p;
  }

  /** GET a page as HTML, authenticated. `path` is appended to the www base URL. */
  async fetchPage(path: string): Promise<string> {
    const cookie = await this.requireCookie();
    return this.throttle(() => retryOn5xx(() => this.api.fetchHtml('GET', path, { headers: { Cookie: cookie } })));
  }

  /**
   * Replay an Apache Wicket AJAX behavior GET (e.g. the attendance toggle).
   * `ajaxPath` is the per-render URL parsed from a page's `wicketAjaxGet(...)`;
   * `baseUrl` is the rendering page's path (no leading slash) for the
   * `Wicket-Ajax-BaseURL` header. Returns the `<ajax-response>` XML body.
   *
   * Deliberately NOT wrapped in {@link retryOn5xx}: the behaviors replayed here
   * are toggles (the attendance anchor adds OR removes), and a gateway 502/504
   * can arrive after the origin already applied the change. A blind replay
   * would flip it back. The caller re-reads the page and decides whether to
   * re-issue — see setAttendance in tools/attendance.ts.
   */
  async wicketAjaxGet(ajaxPath: string, baseUrl: string): Promise<string> {
    const cookie = await this.requireCookie();
    return this.throttle(() =>
      this.api.fetchHtml('GET', ajaxPath, {
        headers: {
          Cookie: cookie,
          'Wicket-Ajax': 'true',
          'Wicket-Ajax-BaseURL': baseUrl,
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'text/xml, text/javascript, application/xml, text/html, */*',
        },
      }),
    );
  }
}

/** Module-level singleton (deferred-config: missing session surfaces at request time). */
export const webClient = new SetlistWebClient();

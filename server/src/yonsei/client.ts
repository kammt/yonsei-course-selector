/**
 * Low-level HTTP client for underwood1.yonsei.ac.kr:
 * session cookies, form encoding, retries, timeouts, a global concurrency
 * limit and the server clock used for field encryption.
 */
import { MENU_ID, PGM_ID, encryptValue, makeToken } from './crypto.ts';

export const BASE_URL = 'https://underwood1.yonsei.ac.kr';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export type FormPairs = [string, string][];
export type Json = Record<string, any>;

export class YonseiError extends Error {
  /** True when Yonsei did not answer in time (such requests are not retried). */
  readonly timedOut: boolean;
  constructor(message: string, timedOut = false) {
    super(message);
    this.name = 'YonseiError';
    this.timedOut = timedOut;
  }
}

export interface PostOptions {
  /** Overrides the client's per-request timeout, for requests known to be slow. */
  timeoutMs?: number;
}

/** Encodes a "data map" (tp = dm) or one-row "data set" (tp = ds) the way eXBuilder6 does. */
export function encodeData(fields: Record<string, string>, alias: string, type: 'dm' | 'ds' = 'dm'): FormPairs {
  const pairs: FormPairs = [];
  for (const [key, value] of Object.entries(fields)) pairs.push([`@d1#${key}`, value ?? '']);
  pairs.push(['@d#', '@d1#'], ['@d1#', alias], ['@d1#tp', type]);
  return pairs;
}

export function buildBody(pairs: FormPairs): URLSearchParams {
  const body = new URLSearchParams();
  body.append('_menuId', MENU_ID);
  body.append('_menuNm', '');
  body.append('_pgmId', PGM_ID);
  for (const [key, value] of pairs) body.append(key, value);
  return body;
}

/** Simple FIFO semaphore. */
export class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly limit: number;
  constructor(limit: number) {
    this.limit = limit;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // hand the slot over without releasing it
      else this.active--;
    }
  }
}

export interface ClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Max simultaneous upstream requests (default 4). */
  concurrency?: number;
  /** Per-request timeout in ms (default 30 s). */
  timeoutMs?: number;
  /** Extra attempts after a network error (default 2). */
  networkRetries?: number;
  /** Base backoff in ms between network retries (default 300). */
  backoffMs?: number;
  /** How long a measured server-clock offset is reused (default 60 s). */
  clockTtlMs?: number;
  now?: () => number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class YonseiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly sourcePage: string;
  private readonly semaphore: Semaphore;
  private readonly timeoutMs: number;
  private readonly networkRetries: number;
  private readonly backoffMs: number;
  private readonly clockTtlMs: number;
  private readonly now: () => number;

  private cookie = '';
  private sessionGeneration = 0;
  private sessionPromise: Promise<void> | null = null;

  private clockOffsetMs: number | null = null;
  private clockMeasuredAt = 0;
  private clockPromise: Promise<void> | null = null;

  /** Number of HTTP requests actually sent upstream (for diagnostics/tests). */
  requestCount = 0;

  constructor(options: ClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.baseUrl = options.baseUrl ?? BASE_URL;
    this.sourcePage = `${this.baseUrl}/com/lgin/SsoCtr/initExtPageWork.do?link=handbList&locale=en`;
    this.semaphore = new Semaphore(options.concurrency ?? 4);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.networkRetries = options.networkRetries ?? 2;
    this.backoffMs = options.backoffMs ?? 300;
    this.clockTtlMs = options.clockTtlMs ?? 60_000;
    this.now = options.now ?? Date.now;
  }

  /**
   * One HTTP exchange inside the concurrency limit, retried on network errors.
   * A timeout is not retried: a query Yonsei could not answer in time would
   * only be made to run again, and callers would wait several times as long.
   */
  private async exchange(url: string, init: RequestInit, timeoutMs = this.timeoutMs): Promise<{ status: number; text: string; response: Response }> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.networkRetries; attempt++) {
      if (attempt > 0) await sleep(this.backoffMs * 3 ** (attempt - 1));
      try {
        return await this.semaphore.run(async () => {
          this.requestCount++;
          const response = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
          const text = await response.text();
          return { status: response.status, text, response };
        });
      } catch (error) {
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new YonseiError(`Yonsei did not answer within ${Math.round(timeoutMs / 1000)} seconds`, true);
        }
        lastError = error;
      }
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new YonseiError(`Could not reach Yonsei (${reason})`);
  }

  private async bootstrap(): Promise<void> {
    const { status, response } = await this.exchange(this.sourcePage, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*' },
    });
    if (status >= 400) throw new YonseiError(`Yonsei session bootstrap failed (HTTP ${status})`);
    const cookies = response.headers.getSetCookie().map((c) => c.split(';')[0]);
    this.cookie = cookies.join('; ');
  }

  private ensureSession(): Promise<void> {
    if (!this.sessionPromise) {
      const promise = this.bootstrap();
      this.sessionPromise = promise;
      promise.catch(() => {
        if (this.sessionPromise === promise) this.sessionPromise = null;
      });
    }
    return this.sessionPromise;
  }

  /** Drops the session unless someone else already replaced it. */
  private invalidateSession(generation: number): void {
    if (generation !== this.sessionGeneration) return;
    this.sessionGeneration++;
    this.sessionPromise = null;
    this.cookie = '';
  }

  private async postOnce(path: string, pairs: FormPairs, timeoutMs?: number): Promise<Json> {
    const { status, text } = await this.exchange(
      this.baseUrl + path,
      {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          Referer: this.sourcePage,
          Cookie: this.cookie,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json, text/javascript, */*',
        },
        body: buildBody(pairs),
      },
      timeoutMs,
    );
    if (status >= 400) throw new YonseiError(`Yonsei answered HTTP ${status}`);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new YonseiError('Yonsei returned a non-JSON response');
    }
    if (json === null || typeof json !== 'object' || Array.isArray(json)) {
      throw new YonseiError('Yonsei returned an unexpected response');
    }
    const meta = (json as Json)._METADATA_;
    if (meta && meta.success === false) {
      const msg = typeof meta.msg === 'string' && meta.msg.trim() ? meta.msg.trim() : 'unknown error';
      throw new YonseiError(`Yonsei reported an error: ${msg}`);
    }
    return json as Json;
  }

  /**
   * POSTs a form and returns the parsed JSON. `buildPairs` is called again for
   * the retry so encrypted values / tokens are regenerated.
   * On any failure but a timeout the session is re-bootstrapped and the call
   * retried once.
   */
  async post(path: string, buildPairs: FormPairs | (() => FormPairs | Promise<FormPairs>), options: PostOptions = {}): Promise<Json> {
    const build = typeof buildPairs === 'function' ? buildPairs : () => buildPairs;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const generation = this.sessionGeneration;
      try {
        await this.ensureSession();
        return await this.postOnce(path, await build(), options.timeoutMs);
      } catch (error) {
        lastError = error;
        if (error instanceof YonseiError && error.timedOut) break;
        this.invalidateSession(generation);
      }
    }
    throw lastError instanceof Error ? lastError : new YonseiError(String(lastError));
  }

  /** Current server time in ms, from a clock offset that is re-measured at most once a minute. */
  async serverTime(): Promise<number> {
    const fresh = this.clockOffsetMs !== null && this.now() - this.clockMeasuredAt < this.clockTtlMs;
    if (!fresh) {
      if (!this.clockPromise) {
        this.clockPromise = this.measureClock().finally(() => {
          this.clockPromise = null;
        });
      }
      try {
        await this.clockPromise;
      } catch (error) {
        // A slightly old offset is still far better than failing the request.
        if (this.clockOffsetMs === null) throw error;
      }
    }
    return this.now() + (this.clockOffsetMs ?? 0);
  }

  private async measureClock(): Promise<void> {
    const before = this.now();
    const json = await this.post('/com/cnst/PropCtr/findCurrTimeMillis.do', []);
    const after = this.now();
    const curr = Number(json?._METADATA_?.curr);
    if (!Number.isFinite(curr)) throw new YonseiError('Yonsei did not return its server time');
    // Server time corresponds to some instant between `before` and `after`;
    // err on the early side so values are never "from the future".
    this.clockOffsetMs = Math.round(curr - (before + after) / 2);
    this.clockMeasuredAt = after;
  }

  /** Forgets the measured clock offset (used when the server rejects encrypted values). */
  resetClock(): void {
    this.clockOffsetMs = null;
  }

  /**
   * Course search: every non-empty dmCond value is AES-encrypted, plus the
   * anti-bot token (see docs/yonsei-api.md).
   */
  async postEncrypted(path: string, fields: Record<string, string>, alias = 'dmCond', options: PostOptions = {}): Promise<Json> {
    let first = true;
    const buildPairs = async () => {
      if (!first) this.resetClock();
      first = false;
      const time = await this.serverTime();
      const encrypted: Record<string, string> = {};
      for (const [key, value] of Object.entries(fields)) encrypted[key] = encryptValue(value, time);
      encrypted.xSlessyToken = encryptValue(makeToken(), time);
      return encodeData(encrypted, alias, 'dm');
    };
    return this.post(path, buildPairs, options);
  }
}

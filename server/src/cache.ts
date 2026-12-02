/**
 * Small JSON disk cache: one file per key in `<repo>/.cache/`.
 * - keys are a hash of endpoint + normalised parameters
 * - identical in-flight loads are shared
 * - when a load fails and an (expired) entry exists, the stale entry is served
 * - `prune` keeps the folder bounded (entries are never deleted on expiry,
 *   because an expired entry is the fallback for a failed load)
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Bump to invalidate everything after a change to the stored shapes. */
const CACHE_VERSION = 2;

/** A temp file this old belongs to a write that was interrupted. */
const TEMP_MAX_AGE_MS = 60 * 60_000;

export interface CacheEntry<T> {
  version: number;
  endpoint: string;
  params: Record<string, string>;
  /** Epoch ms when the value was fetched from Yonsei. */
  savedAt: number;
  value: T;
}

export interface CacheResult<T> {
  value: T;
  /** Epoch ms when the value was fetched from Yonsei. */
  fetchedAt: number;
  fromCache: boolean;
  /** True when an expired entry was served because the fresh load failed. */
  stale: boolean;
}

export interface FetchOptions {
  ttlMs: number;
  /** Skip a fresh cache entry and reload (the stale fallback still applies). */
  refresh?: boolean;
}

/** Drops empty values and sorts keys so equivalent requests share one entry. */
export function normalizeParams(params: Record<string, unknown>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text === '') continue;
    normalized[key] = text;
  }
  return normalized;
}

export function cacheKey(endpoint: string, params: Record<string, unknown>): string {
  const payload = JSON.stringify([CACHE_VERSION, endpoint, normalizeParams(params)]);
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

export class DiskCache {
  private readonly dir: string;
  private readonly now: () => number;
  private readonly inFlight = new Map<string, Promise<CacheResult<unknown>>>();
  private dirReady: Promise<unknown> | null = null;

  constructor(dir: string, now: () => number = Date.now) {
    this.dir = dir;
    this.now = now;
  }

  private file(key: string): string {
    return path.join(this.dir, `${key}.json`);
  }

  async read<T>(key: string): Promise<CacheEntry<T> | null> {
    try {
      const entry = JSON.parse(await fs.readFile(this.file(key), 'utf8')) as CacheEntry<T>;
      if (!entry || entry.version !== CACHE_VERSION || typeof entry.savedAt !== 'number' || !('value' in entry)) return null;
      return entry;
    } catch {
      return null; // missing or corrupt → treated as a miss
    }
  }

  async write<T>(key: string, endpoint: string, params: Record<string, unknown>, value: T, savedAt: number = this.now()): Promise<void> {
    const entry: CacheEntry<T> = { version: CACHE_VERSION, endpoint, params: normalizeParams(params), savedAt, value };
    try {
      this.dirReady ??= fs.mkdir(this.dir, { recursive: true });
      await this.dirReady;
      const target = this.file(key);
      const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.writeFile(temp, JSON.stringify(entry));
      await fs.rename(temp, target);
    } catch (error) {
      this.dirReady = null;
      // A read-only or full disk must not break the request.
      console.warn(`[cache] could not write ${endpoint}: ${error instanceof Error ? error.message : error}`);
    }
  }

  /**
   * Deletes entries not written for `maxAgeMs` (this is also what removes the
   * files of an older CACHE_VERSION), abandoned temp files, and then the
   * oldest entries until the folder is below `maxBytes`. Returns the number of
   * files removed. Never throws.
   */
  async prune(limits: { maxAgeMs: number; maxBytes: number }): Promise<number> {
    let names: string[];
    try {
      names = await fs.readdir(this.dir);
    } catch {
      return 0; // no cache folder yet
    }
    const now = this.now();
    const kept: { file: string; mtimeMs: number; size: number }[] = [];
    let removed = 0;
    const remove = async (file: string) => {
      try {
        await fs.unlink(file);
        removed++;
      } catch {
        // already gone, or not ours to delete
      }
    };
    for (const name of names) {
      const isEntry = /^[0-9a-f]{32}\.json$/.test(name);
      const isTemp = /^[0-9a-f]{32}\.json\..+\.tmp$/.test(name);
      if (!isEntry && !isTemp) continue; // not a file of this cache
      const file = path.join(this.dir, name);
      try {
        const stat = await fs.stat(file);
        const age = now - stat.mtimeMs;
        if (isTemp ? age > TEMP_MAX_AGE_MS : age > limits.maxAgeMs) await remove(file);
        else if (isEntry) kept.push({ file, mtimeMs: stat.mtimeMs, size: stat.size });
      } catch {
        // vanished in the meantime
      }
    }
    let total = kept.reduce((sum, entry) => sum + entry.size, 0);
    kept.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of kept) {
      if (total <= limits.maxBytes) break;
      await remove(entry.file);
      total -= entry.size;
    }
    return removed;
  }

  isFresh(entry: CacheEntry<unknown>, ttlMs: number): boolean {
    const age = this.now() - entry.savedAt;
    return age >= 0 && age < ttlMs;
  }

  /**
   * Returns the cached value when fresh, otherwise runs `loader`, stores and
   * returns its result. Concurrent calls for the same key share one load.
   */
  async fetch<T>(endpoint: string, params: Record<string, unknown>, options: FetchOptions, loader: () => Promise<T>): Promise<CacheResult<T>> {
    const key = cacheKey(endpoint, params);
    const running = this.inFlight.get(key);
    if (running) return running as Promise<CacheResult<T>>;

    const promise = (async (): Promise<CacheResult<T>> => {
      const entry = await this.read<T>(key);
      if (entry && !options.refresh && this.isFresh(entry, options.ttlMs)) {
        return { value: entry.value, fetchedAt: entry.savedAt, fromCache: true, stale: false };
      }
      try {
        const value = await loader();
        const savedAt = this.now();
        await this.write(key, endpoint, params, value, savedAt);
        return { value, fetchedAt: savedAt, fromCache: false, stale: false };
      } catch (error) {
        if (entry) {
          console.warn(`[cache] ${endpoint}: serving stale entry (${error instanceof Error ? error.message : error})`);
          return { value: entry.value, fetchedAt: entry.savedAt, fromCache: true, stale: true };
        }
        throw error;
      }
    })();

    this.inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }
}

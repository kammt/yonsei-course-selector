import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiskCache, cacheKey, normalizeParams } from '../src/cache.ts';
import { TTL, resolveSearchTtl } from '../src/config.ts';
import { tempDir } from './helpers.ts';

const MINUTE = 60_000;

describe('cache keys', () => {
  it('ignore parameter order, blanks and surrounding whitespace', () => {
    expect(cacheKey('courses', { year: '2026', semester: '20', college: '' })).toBe(
      cacheKey('courses', { semester: ' 20 ', year: '2026', department: undefined, grade: null }),
    );
    expect(normalizeParams({ b: ' 2 ', a: 1, c: '', d: null, e: undefined })).toEqual({ a: '1', b: '2' });
  });

  it('differ per endpoint and per value', () => {
    const base = cacheKey('courses', { year: '2026', semester: '20' });
    expect(cacheKey('colleges', { year: '2026', semester: '20' })).not.toBe(base);
    expect(cacheKey('courses', { year: '2026', semester: '10' })).not.toBe(base);
    expect(base).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('TTLs', () => {
  it('are 24 h for lists and details and 30 min for searches', () => {
    expect(TTL.codeLists).toBe(24 * 60 * MINUTE);
    expect(TTL.details).toBe(24 * 60 * MINUTE);
    expect(resolveSearchTtl({})).toBe(30 * MINUTE);
  });

  it('YCS_SEARCH_TTL_MINUTES overrides the search TTL; nonsense is ignored', () => {
    expect(resolveSearchTtl({ YCS_SEARCH_TTL_MINUTES: '240' })).toBe(240 * MINUTE);
    for (const bad of ['', '0', '-5', 'soon']) expect(resolveSearchTtl({ YCS_SEARCH_TTL_MINUTES: bad })).toBe(30 * MINUTE);
  });
});

describe('DiskCache.fetch', () => {
  let dir: string;
  let now: number;
  let cache: DiskCache;

  beforeEach(() => {
    dir = tempDir();
    now = 1_800_000_000_000;
    cache = new DiskCache(dir, () => now);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('loads once, then serves from disk with the original fetch time', async () => {
    const loader = vi.fn(async () => ({ n: 1 }));
    const first = await cache.fetch('thing', { a: '1' }, { ttlMs: 30 * MINUTE }, loader);
    expect(first).toEqual({ value: { n: 1 }, fetchedAt: now, fromCache: false, stale: false });

    const fetchedAt = now;
    now += 10 * MINUTE;
    const second = await cache.fetch('thing', { a: '1' }, { ttlMs: 30 * MINUTE }, loader);
    expect(second).toEqual({ value: { n: 1 }, fetchedAt, fromCache: true, stale: false });
    expect(loader).toHaveBeenCalledTimes(1);

    // a new instance (server restart) still finds it
    const restarted = new DiskCache(dir, () => now);
    expect((await restarted.fetch('thing', { a: '1' }, { ttlMs: 30 * MINUTE }, loader)).fromCache).toBe(true);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.json'))).toHaveLength(1);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toHaveLength(0);
  });

  it('reloads after the TTL', async () => {
    let n = 0;
    const loader = vi.fn(async () => ({ n: ++n }));
    await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, loader);
    now += 30 * MINUTE - 1;
    expect((await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, loader)).value).toEqual({ n: 1 });
    now += 1;
    const reloaded = await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, loader);
    expect(reloaded).toEqual({ value: { n: 2 }, fetchedAt: now, fromCache: false, stale: false });
  });

  it('applies the TTL of the caller (24 h entries outlive 30 min ones)', async () => {
    const loader = vi.fn(async () => 'v');
    await cache.fetch('list', {}, { ttlMs: TTL.codeLists }, loader);
    now += 23 * 60 * MINUTE;
    expect((await cache.fetch('list', {}, { ttlMs: TTL.codeLists }, loader)).fromCache).toBe(true);
    expect((await cache.fetch('list', {}, { ttlMs: TTL.search }, loader)).fromCache).toBe(false);
  });

  it('refresh bypasses a fresh entry and replaces it', async () => {
    let n = 0;
    const loader = async () => ++n;
    await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, loader);
    now += MINUTE;
    const refreshed = await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE, refresh: true }, loader);
    expect(refreshed).toEqual({ value: 2, fetchedAt: now, fromCache: false, stale: false });
    expect((await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, loader)).value).toBe(2);
  });

  it('serves the stale entry when the reload fails', async () => {
    await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, async () => 'old');
    const fetchedAt = now;
    now += 5 * 60 * MINUTE;
    const failing = async () => {
      throw new Error('Yonsei is down');
    };
    expect(await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE }, failing)).toEqual({
      value: 'old',
      fetchedAt,
      fromCache: true,
      stale: true,
    });
    // also for an explicit refresh
    expect((await cache.fetch('thing', {}, { ttlMs: 30 * MINUTE, refresh: true }, failing)).stale).toBe(true);
    // and the stale entry is not rewritten as if it were new
    expect((await cache.read<string>(cacheKey('thing', {})))?.savedAt).toBe(fetchedAt);
  });

  it('propagates the error when there is nothing cached, and caches nothing', async () => {
    await expect(
      cache.fetch('thing', {}, { ttlMs: MINUTE }, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(fs.existsSync(dir) ? fs.readdirSync(dir) : []).toEqual([]);
    expect((await cache.fetch('thing', {}, { ttlMs: MINUTE }, async () => 'ok')).value).toBe('ok');
  });

  it('shares identical in-flight loads', async () => {
    let release!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((resolve) => (release = resolve)));
    const a = cache.fetch('slow', { x: '1' }, { ttlMs: MINUTE }, loader);
    const b = cache.fetch('slow', { x: '1' }, { ttlMs: MINUTE }, loader);
    const other = cache.fetch('slow', { x: '2' }, { ttlMs: MINUTE }, async () => 'other');
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    release('done');
    expect(await Promise.all([a, b])).toEqual([
      { value: 'done', fetchedAt: now, fromCache: false, stale: false },
      { value: 'done', fetchedAt: now, fromCache: false, stale: false },
    ]);
    expect((await other).value).toBe('other');
    expect(loader).toHaveBeenCalledTimes(1);
    // afterwards a new call starts over (and hits the cache)
    expect((await cache.fetch('slow', { x: '1' }, { ttlMs: MINUTE }, loader)).fromCache).toBe(true);
  });

  it('treats a corrupt file as a miss', async () => {
    await cache.fetch('thing', {}, { ttlMs: MINUTE }, async () => 'good');
    const file = path.join(dir, `${cacheKey('thing', {})}.json`);
    fs.writeFileSync(file, '{ not json');
    expect(await cache.fetch('thing', {}, { ttlMs: MINUTE }, async () => 'reloaded')).toMatchObject({ value: 'reloaded', fromCache: false });
  });

  it('creates the cache directory on demand and survives an unwritable one', async () => {
    const nested = new DiskCache(path.join(dir, 'a', 'b'), () => now);
    await nested.fetch('thing', {}, { ttlMs: MINUTE }, async () => 1);
    expect(fs.readdirSync(path.join(dir, 'a', 'b'))).toHaveLength(1);

    const blocker = path.join(dir, 'file');
    fs.writeFileSync(blocker, 'x');
    const broken = new DiskCache(path.join(blocker, 'sub'), () => now);
    expect((await broken.fetch('thing', {}, { ttlMs: MINUTE }, async () => 'still works')).value).toBe('still works');
  });
});

describe('DiskCache.prune', () => {
  const DAY = 24 * 60 * MINUTE;
  let dir: string;
  let now: number;
  let cache: DiskCache;
  const limits = { maxAgeMs: 30 * DAY, maxBytes: 1024 * 1024 };

  beforeEach(() => {
    dir = tempDir();
    now = Date.now();
    cache = new DiskCache(dir, () => now);
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const age = (file: string, ms: number) => {
    const time = new Date(now - ms);
    fs.utimesSync(path.join(dir, file), time, time);
  };
  const entryFile = (endpoint: string) => `${cacheKey(endpoint, {})}.json`;

  it('does nothing when the folder does not exist or everything is recent', async () => {
    expect(await new DiskCache(path.join(dir, 'missing')).prune(limits)).toBe(0);
    await cache.write(cacheKey('a', {}), 'a', {}, 'value');
    expect(await cache.prune(limits)).toBe(0);
    expect(fs.readdirSync(dir)).toEqual([entryFile('a')]);
  });

  it('removes entries past the maximum age and abandoned temp files, and nothing else', async () => {
    await cache.write(cacheKey('old', {}), 'old', {}, 'value');
    await cache.write(cacheKey('recent', {}), 'recent', {}, 'value');
    age(entryFile('old'), 31 * DAY);
    age(entryFile('recent'), 29 * DAY);
    const staleTemp = `${entryFile('old')}.123.abcd.tmp`;
    const liveTemp = `${entryFile('recent')}.123.abcd.tmp`;
    fs.writeFileSync(path.join(dir, staleTemp), 'x');
    fs.writeFileSync(path.join(dir, liveTemp), 'x');
    age(staleTemp, 2 * 60 * MINUTE);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a cache file');
    age('notes.txt', 400 * DAY);

    expect(await cache.prune(limits)).toBe(2);
    expect(fs.readdirSync(dir).sort()).toEqual([entryFile('recent'), liveTemp, 'notes.txt'].sort());
  });

  it('removes the oldest entries first when the folder is over the size limit', async () => {
    const names = ['one', 'two', 'three', 'four'];
    for (const [index, name] of names.entries()) {
      await cache.write(cacheKey(name, {}), name, {}, 'x'.repeat(1000));
      age(entryFile(name), (names.length - index) * DAY); // "one" is the oldest
    }
    const size = fs.statSync(path.join(dir, entryFile('one'))).size;
    expect(await cache.prune({ maxAgeMs: 30 * DAY, maxBytes: size * 2 + 10 })).toBe(2);
    expect(fs.readdirSync(dir).sort()).toEqual([entryFile('three'), entryFile('four')].sort());
  });
});

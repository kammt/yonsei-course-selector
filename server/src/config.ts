import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Repository root (the folder containing server/, web/, shared/). */
export const REPO_ROOT = path.resolve(here, '..', '..');

export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;

export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const port = Number(env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

export const CACHE_DIR = process.env.YCS_CACHE_DIR ? path.resolve(process.env.YCS_CACHE_DIR) : path.join(REPO_ROOT, '.cache');
export const WEB_DIST = path.join(REPO_ROOT, 'web', 'dist');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Minutes a course search stays fresh: 30, or YCS_SEARCH_TTL_MINUTES. */
export function resolveSearchTtl(env: NodeJS.ProcessEnv = process.env): number {
  const minutes = Number(env.YCS_SEARCH_TTL_MINUTES);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 30) * MINUTE;
}

export const TTL = {
  /** Term/semester/grade/credit/campus lists and the category → college → department cascade. */
  codeLists: 24 * HOUR,
  /** Course searches. */
  search: resolveSearchTtl(),
  /** Description, notes, equivalents, mileage. */
  details: 24 * HOUR,
  /** Download links for uploaded files; Yonsei issues them for one day. Kept in memory only. */
  fileLink: HOUR,
} as const;

/** Limits for the disk cache; expired entries are kept this long as a fallback for when Yonsei is down. */
export const CACHE_LIMITS = {
  maxAgeMs: 30 * 24 * HOUR,
  maxBytes: 256 * 1024 * 1024,
  /** How often a running server tidies the cache folder. */
  pruneEveryMs: 6 * HOUR,
} as const;

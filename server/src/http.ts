/**
 * HTTP layer: /api routes (JSON + one SSE stream) and the built frontend.
 */
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CourseStreamBatch, CourseStreamDone, CourseStreamProgress } from '../../shared/types.ts';
import type { CacheResult } from './cache.ts';
import type { Service } from './service.ts';
import { serveStatic } from './static.ts';
import {
  HttpError,
  isRefresh,
  paramsFromSearch,
  parseCollegesQuery,
  parseCourseQuery,
  parseCourseRef,
  parseDepartmentsQuery,
  parseDescriptionQuery,
  parseEquivalentsQuery,
  parseFileId,
  parseTerm,
} from './validate.ts';
import type { Params } from './validate.ts';
import { YonseiError } from './yonsei/client.ts';

export interface AppOptions {
  service: Service;
  /** Folder with the built frontend (may not exist). */
  webDist: string;
  /** Returns the HTML page for GET /api/syllabus, or null when the feature is off. */
  syllabusPage?: ((params: Params) => Promise<string>) | null;
  log?: (line: string) => void;
}

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * The API is for the local frontend only. Other websites open in the same
 * browser must not be able to use it to send searches to Yonsei: refuse
 * requests a browser marks as cross-site, and requests addressed to a foreign
 * host name (DNS rebinding).
 */
function assertLocalRequest(req: IncomingMessage): void {
  const host = req.headers.host;
  if (typeof host === 'string' && !LOCAL_HOST.test(host)) throw new HttpError(403, 'This server only answers on localhost');
  const origin = req.headers.origin;
  const foreignOrigin = typeof origin === 'string' && !LOCAL_ORIGIN.test(origin);
  if (foreignOrigin || req.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'Requests from other websites are not allowed');
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

function cacheHeaders(result: CacheResult<unknown>): Record<string, string> {
  return {
    'X-Cache': result.stale ? 'STALE' : result.fromCache ? 'HIT' : 'MISS',
    'X-Fetched-At': new Date(result.fetchedAt).toISOString(),
  };
}

/** Turns any thrown value into a status code and a message that is safe to show. */
export function describeError(error: unknown): { status: number; message: string } {
  if (error instanceof HttpError) return { status: error.status, message: error.message };
  if (error instanceof YonseiError) return { status: error.timedOut ? 504 : 502, message: error.message };
  console.error('[server] unexpected error:', error);
  return { status: 500, message: 'Internal server error' };
}

export function createApp(options: AppOptions): http.Server {
  const { service } = options;
  const log = options.log ?? (() => {});

  /** JSON endpoints backed by the cache: name → loader. */
  const cachedRoutes: Record<string, (params: Params, refresh: boolean) => Promise<CacheResult<unknown>>> = {
    '/api/meta': (_params, refresh) => service.meta(refresh),
    '/api/categories': (params, refresh) => {
      const { year, semester } = parseTerm(params);
      return service.categories(year, semester, refresh);
    },
    '/api/colleges': (params, refresh) => {
      const q = parseCollegesQuery(params);
      return service.colleges(q.year, q.semester, q.category, refresh);
    },
    '/api/departments': (params, refresh) => {
      const q = parseDepartmentsQuery(params);
      return service.departments(q.year, q.semester, q.category, q.college, refresh);
    },
    '/api/course/description': (params, refresh) => service.description(parseDescriptionQuery(params), refresh),
    '/api/course/notes': (params, refresh) => service.notes(parseCourseRef(params), refresh),
    '/api/course/equivalents': (params, refresh) => service.equivalents(parseEquivalentsQuery(params), refresh),
    '/api/course/mileage': (params, refresh) => service.mileage(parseCourseRef(params), refresh),
    '/api/course/mileage/ranks': (params, refresh) => service.mileageRanks(parseCourseRef(params), refresh),
    '/api/syllabus/file': (params, refresh) => service.syllabusFile(parseFileId(params), refresh),
  };

  async function streamCourses(res: ServerResponse, params: Params): Promise<void> {
    const query = parseCourseQuery(params); // invalid input → 400 JSON before the stream starts
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    let open = true;
    const send = (event: string, data: unknown) => {
      if (open) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const heartbeat = setInterval(() => {
      if (open) res.write(': keep-alive\n\n');
    }, 15_000);
    // 'close' on the response: the client went away (or the stream ended).
    res.on('close', () => {
      open = false;
      clearInterval(heartbeat);
    });
    res.write(': stream open\n\n');
    try {
      const response = await service.courses(query, isRefresh(params), {
        onProgress: (progress: CourseStreamProgress) => send('progress', progress),
        onBatch: (courses) => send('batch', { courses } satisfies CourseStreamBatch),
      });
      const { courses, ...rest } = response;
      send('done', { ...rest, count: courses.length } satisfies CourseStreamDone);
    } catch (error) {
      send('error', { error: describeError(error).message });
    } finally {
      clearInterval(heartbeat);
      if (open) res.end();
      open = false;
    }
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    assertLocalRequest(req);
    const origin = req.headers.origin;
    if (typeof origin === 'string' && LOCAL_ORIGIN.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Only GET is supported');

    const path = url.pathname.replace(/\/+$/, '') || '/';
    const params = paramsFromSearch(url.searchParams);

    const cached = cachedRoutes[path];
    if (cached) {
      const result = await cached(params, isRefresh(params));
      sendJson(res, 200, result.value, cacheHeaders(result));
      return;
    }
    if (path === '/api/courses') {
      const response = await service.courses(parseCourseQuery(params), isRefresh(params));
      sendJson(res, 200, response, { 'X-Cache': response.fromCache ? 'HIT' : 'MISS', 'X-Fetched-At': response.fetchedAt });
      return;
    }
    if (path === '/api/courses/stream') {
      await streamCourses(res, params);
      return;
    }
    if (path === '/api/syllabus') {
      if (!options.syllabusPage) throw new HttpError(501, 'The syllabus viewer is not available');
      const html = await options.syllabusPage(params);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action https://underwood1.yonsei.ac.kr",
      });
      res.end(html);
      return;
    }
    if (path === '/api/syllabus/file/open') {
      // Yonsei serves the file only to browsers signed in to its portal, so the user's browser has to ask for it.
      const { url: location } = await service.syllabusFileLink(parseFileId(params));
      res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end();
      return;
    }
    throw new HttpError(404, `Unknown API endpoint: ${path}`);
  }

  return http.createServer((req, res) => {
    const started = Date.now();
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL' });
      return;
    }
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
    res.on('finish', () => {
      if (isApi) log(`${req.method} ${url.pathname}${url.search} → ${res.statusCode} (${Date.now() - started} ms)`);
    });
    const work = isApi ? handleApi(req, res, url) : serveStatic(req, res, url, options.webDist);
    work.catch((error) => {
      const { status, message } = describeError(error);
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, status, { error: message });
    });
  });
}

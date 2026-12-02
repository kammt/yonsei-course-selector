import { queryParams } from '../lib/query';
import type {
  Course,
  CourseQuery,
  CourseStreamBatch,
  CourseStreamDone,
  CourseStreamProgress,
} from '../types';

/** Query parameters: any object of string values (empty / missing values are left out). */
export type Params = object;

export function buildUrl(path: string, params: Params = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (typeof value === 'string' && value !== '') search.set(key, value);
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function toError(res: Response): Promise<ApiError> {
  let message = '';
  try {
    const body: unknown = await res.clone().json();
    if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
      message = (body as { error: string }).error;
    }
  } catch {
    // not JSON
  }
  if (!message) {
    message =
      res.status === 502 || res.status === 503 || res.status === 504
        ? 'The local server is not reachable. Is it running?'
        : `Request failed (${res.status} ${res.statusText || 'error'}).`;
  }
  return new ApiError(message, res.status);
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return 'Could not reach the local server. Check that it is running, then retry.';
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}

async function getJson<T>(path: string, params?: Params): Promise<T> {
  const res = await fetch(buildUrl(path, params), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw await toError(res);
  return (await res.json()) as T;
}

const cache = new Map<string, Promise<unknown>>();

/** GET with an in-memory cache per URL (failed requests are not cached). */
export function getCached<T>(path: string, params?: Params): Promise<T> {
  const url = buildUrl(path, params);
  let hit = cache.get(url) as Promise<T> | undefined;
  if (!hit) {
    hit = getJson<T>(path, params);
    cache.set(url, hit);
    hit.catch(() => cache.delete(url));
  }
  return hit;
}

// ─────────────────────────── course search (Server-Sent Events) ───────────────────────────

export interface StreamHandlers {
  onProgress?: (progress: CourseStreamProgress) => void;
  onBatch: (courses: Course[]) => void;
  onDone: (done: CourseStreamDone) => void;
}

/**
 * Runs a course search over GET /api/courses/stream and resolves after `done`.
 * Rejects on an `error` event, an HTTP error or a stream that ends early.
 */
export async function streamCourses(query: CourseQuery, handlers: StreamHandlers, signal?: AbortSignal): Promise<void> {
  const params = queryParams(query);
  const res = await fetch(buildUrl('/api/courses/stream', params), {
    headers: { Accept: 'text/event-stream' },
    signal,
  });
  if (!res.ok) throw await toError(res);
  if (!res.body) throw new ApiError('The server sent an empty answer. Try again.', 0);

  let finished = false;
  const dispatch = (event: string, data: string) => {
    if (!data) return;
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    if (event === 'progress') handlers.onProgress?.(payload as CourseStreamProgress);
    else if (event === 'batch') handlers.onBatch((payload as CourseStreamBatch).courses ?? []);
    else if (event === 'done') {
      finished = true;
      handlers.onDone(payload as CourseStreamDone);
    } else if (event === 'error') {
      const message = (payload as { error?: string }).error;
      throw new ApiError(message || 'The search failed.', 502);
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const drain = (final: boolean) => {
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = final ? '' : (blocks.pop() ?? '');
    for (const block of blocks) {
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      dispatch(event, data.join('\n'));
    }
  };
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      drain(false);
    }
    if (!finished) {
      buffer += decoder.decode();
      drain(true);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  if (!finished) throw new ApiError('The connection closed before the search finished. Try again.', 0);
}

/**
 * Entry point: `npm start` / `npm run dev`.
 * Serves the API on http://127.0.0.1:8787 (PORT overrides) and, when built,
 * the frontend from ../web/dist.
 */
import { DiskCache } from './cache.ts';
import { CACHE_DIR, CACHE_LIMITS, HOST, WEB_DIST, resolvePort } from './config.ts';
import { createApp } from './http.ts';
import { Service } from './service.ts';
import { SyllabusBuilder } from './syllabus.ts';
import { YonseiApi } from './yonsei/api.ts';

const cache = new DiskCache(CACHE_DIR);
const service = new Service(new YonseiApi(), cache, { syllabus: true });

const pruneCache = () => {
  void cache.prune(CACHE_LIMITS).then((removed) => {
    if (removed > 0) console.log(`[cache] removed ${removed} old file${removed === 1 ? '' : 's'}`);
  });
};
pruneCache();
setInterval(pruneCache, CACHE_LIMITS.pruneEveryMs).unref();
const syllabus = new SyllabusBuilder(service);

const server = createApp({
  service,
  webDist: WEB_DIST,
  syllabusPage: (params) => syllabus.page(params),
  log: (line) => console.log(`[api] ${line}`),
});

const port = resolvePort();
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Set PORT to use another one.`);
  else console.error(error);
  process.exit(1);
});
server.listen(port, HOST, () => {
  console.log(`Yonsei course selector API listening on http://${HOST}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    // Open SSE streams would keep the server alive; do not wait for them.
    server.closeAllConnections();
  });
}

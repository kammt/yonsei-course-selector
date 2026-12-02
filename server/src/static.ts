/**
 * Serves the built frontend (web/dist) with an SPA fallback to index.html.
 * Works (with a friendly hint) when the frontend has not been built yet.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const NOT_BUILT = `<!doctype html>
<meta charset="utf-8">
<title>Yonsei Course Selector</title>
<body style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5">
<h1>Frontend not built yet</h1>
<p>The API server is running (try <a href="/api/meta">/api/meta</a>), but <code>web/dist</code> does not exist.</p>
<p>Run <code>npm run build</code> in the repository root, or use <code>npm run dev</code> for development.</p>
</body>
`;

async function fileAt(target: string): Promise<fs.Stats | null> {
  try {
    const stats = await fsp.stat(target);
    return stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

async function sendFile(req: IncomingMessage, res: ServerResponse, target: string, stats: fs.Stats, immutable: boolean): Promise<void> {
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': stats.size,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(fs.createReadStream(target), res);
}

export async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL, root: string): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    pathname = '/';
  }
  // Resolve inside the root; anything that escapes it is treated as an app route.
  const target = path.resolve(root, `.${path.posix.normalize(`/${pathname}`)}`);
  const inside = target === root || target.startsWith(root + path.sep);

  if (inside && !pathname.includes('\0')) {
    const stats = await fileAt(target);
    if (stats) {
      // Vite fingerprints everything under /assets/.
      await sendFile(req, res, target, stats, pathname.startsWith('/assets/'));
      return;
    }
  }

  // A missing file with an extension is a real 404; everything else is an SPA route.
  if (path.extname(pathname) !== '' && pathname !== '/index.html') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const index = path.join(root, 'index.html');
  const indexStats = await fileAt(index);
  if (indexStats) {
    await sendFile(req, res, index, indexStats, false);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : NOT_BUILT);
}

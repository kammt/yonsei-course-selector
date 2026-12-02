// Runs the API server (port 8787, restarts on changes) and the Vite dev server (port 5173) together.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// The tools are started directly, not through `npm run`: a signal sent to npm
// does not reach the process behind it, which would then keep its port.
const run = (dir, entry, args = []) =>
  spawn(process.execPath, [path.join(root, dir, 'node_modules', entry), ...args], { cwd: path.join(root, dir), stdio: 'inherit' });

const children = [run('server', 'tsx/dist/cli.mjs', ['watch', 'src/index.ts']), run('web', 'vite/bin/vite.js')];

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exit(code);
}

for (const child of children) child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

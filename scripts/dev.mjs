// Runs the API server (port 8787, restarts on changes) and the Vite dev server (port 5173) together.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// The tools are started directly, not through `npm run`: a signal sent to npm
// does not reach the process behind it, which would then keep its port.
// npm workspaces may install a tool in the workspace's own node_modules or in
// the root one, so its bin is looked up the way Node resolves the package.
function bin(dir, pkg) {
  const manifestPath = createRequire(path.join(root, dir, 'package.json')).resolve(`${pkg}/package.json`);
  const { bin } = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return path.join(path.dirname(manifestPath), typeof bin === 'string' ? bin : bin[pkg]);
}

const run = (dir, pkg, args = []) =>
  spawn(process.execPath, [bin(dir, pkg), ...args], { cwd: path.join(root, dir), stdio: 'inherit' });

const children = [run('server', 'tsx', ['watch', 'src/index.ts']), run('web', 'vite')];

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

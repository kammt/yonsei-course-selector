import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLES = path.resolve(here, '..', '..', 'docs', 'yonsei-api-samples');

export function sample<T = any>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(SAMPLES, name), 'utf8')) as T;
}

export function tempDir(prefix = 'ycs-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

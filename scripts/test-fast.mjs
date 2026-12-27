#!/usr/bin/env node
/**
 * Run every test file that does not need the built bundle (#866).
 *
 *   npm run test:fast
 *
 * The render tests mount dist/, need `npm run build` first and take most of
 * `npm test`'s time. A file is one of them when it checks "the built bundle is
 * present", so a new render test is left out here without a list to update.
 * `npm test` and `npm run check` still run everything.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const BUNDLE_MARKER = 'the built bundle is present';

/** The test files in `dir` that do not mount the built bundle, sorted. */
export function fastTestFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.test.mjs'))
    .filter((name) => !fs.readFileSync(path.join(dir, name), 'utf8').includes(BUNDLE_MARKER))
    .sort()
    .map((name) => path.join(dir, name));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests');
  const { status } = spawnSync(process.execPath, ['--test', ...fastTestFiles(dir)], {
    stdio: 'inherit',
  });
  process.exit(status ?? 1);
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fastTestFiles, BUNDLE_MARKER } from '../scripts/test-fast.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

test('test:fast runs every test file except those that mount the built bundle (#866)', () => {
  const all = fs.readdirSync(here).filter((name) => name.endsWith('.test.mjs'));
  const fast = fastTestFiles(here).map((file) => path.basename(file));
  const left = all.filter((name) => !fast.includes(name)).sort();

  assert.deepEqual(left, ['render-smoke.test.mjs', 'render-views.test.mjs']);
  for (const name of left) {
    assert.ok(fs.readFileSync(path.join(here, name), 'utf8').includes(BUNDLE_MARKER), name);
  }
  assert.ok(fast.includes('test-fast.test.mjs'));
});

test('npm run test:fast runs scripts/test-fast.mjs, and npm test still runs everything', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(scripts['test:fast'], 'node scripts/test-fast.mjs');
  assert.equal(scripts.test, 'node --test tests/*.test.mjs');
});

/**
 * Scripts and tests find their own files from import.meta.url. Its .pathname is
 * still URL-encoded and, on Windows, starts with a slash before the drive
 * letter, so a checkout under a path with a space or on Windows reads a file
 * that does not exist. fileURLToPath() decodes it. #557 moved every script to
 * fileURLToPath (#537); a test added after it brought .pathname back and failed
 * on any such checkout, so this keeps it from coming back a third time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), '..');

const URL_PATHNAME = /new URL\([^)]*import\.meta\.url\s*\)\.pathname/;

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(full);
    return /\.(mjs|cjs|js|jsx)$/.test(entry.name) ? [full] : [];
  });
}

test('the check sees a URL pathname when one is there', () => {
  assert.match('path.dirname(new URL(import.meta.url).pathname)', URL_PATHNAME);
  assert.match("new URL('..', import.meta.url).pathname", URL_PATHNAME);
  assert.doesNotMatch('path.dirname(fileURLToPath(import.meta.url))', URL_PATHNAME);
});

test('no script or test turns import.meta.url into a path with .pathname', () => {
  const offenders = ['scripts', 'src', 'tests']
    .flatMap((dir) => sources(path.join(root, dir)))
    // This file names the pattern in its own examples above.
    .filter((file) => file !== self)
    .filter((file) => URL_PATHNAME.test(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(root, file));
  assert.deepEqual(offenders, [], 'use path.dirname(fileURLToPath(import.meta.url)) instead');
});

test('fileURLToPath decodes what .pathname leaves encoded', () => {
  const file = path.join(root, 'a dir with spaces', 'x.mjs');
  const url = pathToFileURL(file);
  assert.ok(url.pathname.includes('a%20dir%20with%20spaces'), url.pathname);
  assert.notEqual(url.pathname, file);
  assert.equal(fileURLToPath(url), file);
});

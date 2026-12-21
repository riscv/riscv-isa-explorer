/**
 * sync_instruction_metadata.mjs takes an optional UDB path plus --flags.
 * `npm run sync:instruction-metadata:check` passes only --check, and that
 * flag used to be read as the UDB path ("<repo>/--check/spec/std/isa/inst").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'sync_instruction_metadata.mjs');

function run(args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
}

test('a leading --flag is not taken as the UDB path', () => {
  for (const args of [['--check'], ['--revision=abc123', '--check'], ['--check', '/no/such/udb']]) {
    const { stderr } = run(args);
    assert.ok(
      !stderr.includes(`${path.sep}--check${path.sep}`),
      `${args.join(' ')} used --check as the path`,
    );
    assert.ok(
      !stderr.includes(`${path.sep}--revision=`),
      `${args.join(' ')} used --revision= as the path`,
    );
  }
});

test('a UDB path is used whether it comes before or after the flags', () => {
  const missing = path.resolve(root, 'no-such-udb');
  const expected = path.join(missing, 'spec', 'std', 'isa', 'inst');
  for (const args of [
    [missing, '--check'],
    ['--check', missing],
    ['--revision=abc123', missing, '--check'],
  ]) {
    const { status, stderr } = run(args);
    assert.notEqual(status, 0);
    assert.ok(stderr.includes(expected), `${args.join(' ')} should look in ${expected}`);
  }
});

test('a UDB checkout that exists is found in either position', () => {
  const udb = fs.mkdtempSync(path.join(os.tmpdir(), 'udb-args-'));
  try {
    fs.mkdirSync(path.join(udb, 'spec', 'std', 'isa', 'inst'), { recursive: true });
    for (const args of [
      [udb, '--revision=abc123', '--check'],
      ['--revision=abc123', '--check', udb],
    ]) {
      const { stderr } = run(args);
      assert.ok(
        !stderr.includes('instruction directory not found'),
        `${args.join(' ')}: ${stderr}`,
      );
    }
  } finally {
    fs.rmSync(udb, { recursive: true, force: true });
  }
});

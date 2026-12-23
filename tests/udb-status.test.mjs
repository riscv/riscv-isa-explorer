/**
 * The UDB sync reconciles each entry's version, state and ratification date
 * with UDB on every run, and defers to the ISA manual where it lists the
 * extension as ratified (#734). scripts/udb-status.cjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const require = createRequire(import.meta.url);
const {
  majorMinor,
  manualVersions,
  pickVersion,
  reconcileStatus,
  sameVersion,
} = require('../scripts/udb-status.cjs');

test('a version bump and ratification upstream reach an entry that already has both', () => {
  // Zibi: UDB moved 0.7.0 frozen to 1.0.0 ratified and dropped 0.7.0, and the
  // fill-only sync kept 0.7.0, which `udb validate` then rejected.
  const entry = { id: 'Zibi', version: '0.7.0', state: 'frozen' };
  const { changes, held } = reconcileStatus(entry, {
    version: '1.0.0',
    state: 'ratified',
    ratification_date: '2026-12',
  });
  assert.equal(held, null);
  assert.deepEqual(entry, {
    id: 'Zibi',
    version: '1.0.0',
    state: 'ratified',
    ratification_date: '2026-12',
  });
  assert.deepEqual(changes, [
    'version: 0.7.0 -> 1.0.0',
    'state: frozen -> ratified',
    'ratification_date: (none) -> 2026-12',
  ]);
});

test('an entry that already matches UDB reports no change', () => {
  const entry = { version: '1.0.0', state: 'ratified', ratification_date: '2021-11' };
  const ver = { version: '1.0.0', state: 'ratified', ratification_date: '2021-11' };
  assert.deepEqual(reconcileStatus(entry, ver).changes, []);
});

test('a null or "unknown" UDB date neither writes nor clears a ratified date', () => {
  for (const date of [null, 'null', 'unknown', undefined]) {
    const entry = { version: '1.0.0', state: 'ratified', ratification_date: '2021-11' };
    reconcileStatus(entry, { version: '1.0.0', state: 'ratified', ratification_date: date });
    assert.equal(entry.ratification_date, '2021-11', String(date));
  }
});

test('a date is dropped when the entry is no longer ratified', () => {
  const entry = { version: '1.0.0', state: 'ratified', ratification_date: '2021-11' };
  const { changes } = reconcileStatus(entry, { version: '2.0.0', state: 'development' });
  assert.equal(entry.ratification_date, undefined);
  assert.ok(changes.includes('ratification_date: 2021-11 -> (none)'), changes.join('; '));
});

test("a version bump with no usable date drops the old version's date", () => {
  // UDB allows `ratification_date: unknown` on a ratified version; keeping the
  // previous version's date would date 2.0.0 by 1.0.0's ratification.
  const entry = { version: '1.0.0', state: 'ratified', ratification_date: '2021-11' };
  const { changes } = reconcileStatus(entry, {
    version: '2.0.0',
    state: 'ratified',
    ratification_date: 'unknown',
  });
  assert.equal(entry.version, '2.0.0');
  assert.equal(entry.ratification_date, undefined);
  assert.ok(changes.includes('ratification_date: 2021-11 -> (none)'), changes.join('; '));
});

test('only pass 1c writes version, state and date, through the reconcile', () => {
  // The gap pass wrote them with the minimal parser, which bypassed the
  // manual's precedence and read `state: ratified # note` as the whole line.
  const src = fs.readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      'scripts',
      'sync_udb_extensions.cjs',
    ),
    'utf8',
  );
  assert.equal((src.match(/reconcileStatus\(/g) ?? []).length, 1);
  assert.doesNotMatch(src, /entry\.(version|state|ratification_date) = /);
});

test('an entry gaining its first version keeps its date', () => {
  const entry = { state: 'ratified', ratification_date: '2021-11' };
  reconcileStatus(entry, { version: '1.0.0', state: 'ratified', ratification_date: 'unknown' });
  assert.deepEqual(entry, { state: 'ratified', ratification_date: '2021-11', version: '1.0.0' });
});

test('a version YAML parsed as a number is written as a string', () => {
  const entry = { version: '2.1', state: 'ratified' };
  const { changes } = reconcileStatus(entry, { version: 2.1, state: 'ratified' });
  assert.deepEqual(changes, []);
  assert.equal(entry.version, '2.1');
});

test('a respelled version keeps its date', () => {
  // UDB treats 1.0 and 1.0.0 as the same version; the date still belongs to it.
  assert.ok(sameVersion('1.0', '1.0.0'));
  assert.ok(!sameVersion('1.0', '1.1'));
  const entry = { version: '1.0', state: 'ratified', ratification_date: '2019-05' };
  reconcileStatus(entry, { version: '1.0.0', state: 'ratified', ratification_date: 'unknown' });
  assert.equal(entry.version, '1.0.0');
  assert.equal(entry.ratification_date, '2019-05');
});

test('the manual outranks UDB when UDB lags behind it', () => {
  // Sm 1.13: ratified in the manual while UDB still listed it frozen
  // (riscv-unified-db#2740). The hand fix in the catalogue must survive.
  const entry = { id: 'Sm', version: '1.13.0', state: 'ratified', ratification_date: '2025-05' };
  const before = { ...entry };
  const { changes, held } = reconcileStatus(entry, { version: '1.13.0', state: 'frozen' }, '1.13');
  assert.deepEqual(entry, before);
  assert.deepEqual(changes, []);
  assert.match(held, /manual lists it ratified at 1\.13/);

  const wrongVersion = reconcileStatus(
    { ...before },
    { version: '1.12.0', state: 'ratified' },
    '1.13',
  );
  assert.ok(wrongVersion.held, 'a ratified UDB version other than the manual one is held too');
});

test('UDB values that agree with the manual are still written', () => {
  const entry = { id: 'Zicond', version: '1.0', state: 'frozen' };
  const { held } = reconcileStatus(
    entry,
    { version: '1.0.0', state: 'ratified', ratification_date: '2023-11' },
    '1.0',
  );
  assert.equal(held, null);
  assert.equal(entry.state, 'ratified');
  assert.equal(entry.version, '1.0.0');
});

test('manualVersions maps plain ids and expands a family row', () => {
  const manual = {
    volumes: {
      privileged: { ratified: [{ id: 'Sm', version: '1.13' }] },
      unprivileged: {
        ratified: [
          { id: 'zvl*', version: '1.0' },
          { id: null, version: '2.0' },
        ],
      },
    },
  };
  const map = manualVersions(manual, ['Sm', 'Zvl32b', 'Zvl64b', 'Zba']);
  assert.deepEqual(Object.fromEntries(map), { sm: '1.13', zvl32b: '1.0', zvl64b: '1.0' });
  assert.deepEqual(manualVersions({}, ['Sm']).size, 0);
});

test('majorMinor compares the way the manual check does', () => {
  assert.equal(majorMinor('1.13.0'), '1.13');
  assert.equal(majorMinor('2'), '2.0');
  assert.equal(majorMinor('1.0'), majorMinor('1.0.0'));
});

test('the catalogue agrees with UDB on version and state, except where the manual outranks it', (t) => {
  // The guard the fill-only sync lacked: CI clones UDB at the pinned commit,
  // so a stale version or state fails here instead of in the export check.
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const udb = path.resolve(process.env.UDB_DIR || path.join(root, '..', 'riscv-unified-db'));
  const extDir = path.join(udb, 'spec', 'std', 'isa', 'ext');
  if (!fs.existsSync(extDir)) return t.skip('no riscv-unified-db checkout available (set UDB_DIR)');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'src', f), 'utf8'));
  const pin = read('isa-dependency-graph.json').sources?.udb?.commit;
  let head = null;
  try {
    head = execFileSync('git', ['-C', udb, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    // not a git checkout: nothing to compare the pin with
  }
  if (!pin || head !== pin) return t.skip(`UDB checkout is not at the pinned commit ${pin}`);

  const entries = Object.values(read('riscv_extensions.json')).flat().filter(Boolean);
  const manual = manualVersions(
    read('isa-manual-status.json'),
    entries.map((e) => e.id),
  );
  const aliases = { RV32I: 'I', RV64I: 'I' };
  const stale = [];
  for (const entry of entries) {
    const file = path.join(extDir, (aliases[entry.id] ?? entry.id) + '.yaml');
    if (!fs.existsSync(file)) continue;
    const copy = { ...entry };
    const { changes } = reconcileStatus(
      copy,
      pickVersion(YAML.parse(fs.readFileSync(file, 'utf8'))?.versions),
      manual.get(entry.id.toLowerCase()),
    );
    if (changes.length) stale.push(`${entry.id}: ${changes.join(', ')}`);
  }
  assert.deepEqual(stale, [], 'run npm run sync:udb at the pinned commit');
});

test('Zvdot4a8i is listed under the id UDB gives it, with UDB state and version (#805)', (t) => {
  // Listed as Zvdot4a, the sync found no UDB file for it and left it with
  // neither, and the check above skipped it for the same reason.
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(root, 'src', f), 'utf8'));
  const entries = Object.values(read('riscv_extensions.json')).flat().filter(Boolean);
  const entry = entries.find((e) => e.id === 'Zvdot4a8i');
  assert.ok(entry, 'the catalogue has no Zvdot4a8i');
  assert.ok(!entries.some((e) => e.id === 'Zvdot4a'), 'Zvdot4a is still listed');
  assert.ok(entry.state && entry.version, 'Zvdot4a8i has no state or version');

  const udb = path.resolve(process.env.UDB_DIR || path.join(root, '..', 'riscv-unified-db'));
  const file = path.join(udb, 'spec', 'std', 'isa', 'ext', 'Zvdot4a8i.yaml');
  const pin = read('isa-dependency-graph.json').sources?.udb?.commit;
  let head = null;
  try {
    head = execFileSync('git', ['-C', udb, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    // not a git checkout: nothing to compare the pin with
  }
  if (!fs.existsSync(file) || head !== pin) {
    return t.skip(`no riscv-unified-db checkout at the pinned commit ${pin}`);
  }
  const { version, state } = pickVersion(YAML.parse(fs.readFileSync(file, 'utf8')).versions);
  assert.deepEqual({ version: entry.version, state: entry.state }, { version, state });
});

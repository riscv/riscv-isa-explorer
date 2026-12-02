// The QEMU upstream history (#700): reading QEMU's extension table history
// (scripts/qemu-git.mjs) from a small repository built here, the project
// settings the shared sync uses for QEMU (scripts/sync_qemu_history.mjs), and
// the committed data (src/upstream-history-qemu.json and its index). Offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gitEnv } from '../scripts/kernel-git.mjs';
import {
  currentSwitches,
  currentTable,
  firstRelease,
  messageIdOf,
  tableCommits,
  tableNames,
  tableSwitches,
} from '../scripts/qemu-git.mjs';
import { qemuProject, QEMU_CURATED, QEMU_DATA, QEMU_INDEX } from '../scripts/sync_qemu_history.mjs';
import { buildIndex } from '../scripts/sync_upstream_history.mjs';
import { groupSeries, selectLanded } from '../scripts/upstream-history-lib.mjs';

test('each form QEMU has listed extensions in is read, with its tier', () => {
  assert.deepEqual(
    tableNames('    DEFINE_PROP_BOOL("Zifencei", RISCVCPU, cfg.ext_ifencei, true),'),
    ['supported:zifencei'],
  );
  assert.deepEqual(tableNames('    DEFINE_PROP_BOOL("x-zba", RISCVCPU, cfg.ext_zba, false),'), [
    'experimental:zba',
  ]);
  assert.deepEqual(tableNames('    MULTI_EXT_CFG_BOOL("zacas", ext_zacas, false),'), [
    'supported:zacas',
  ]);
  assert.deepEqual(tableNames('    ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba),'), [
    'listed:zba',
  ]);
  assert.deepEqual(
    tableNames('    ISA_EXPERIMENTAL_EXT_DATA_ENTRY(zvabd, PRIV_VERSION_1_13_0, ext_zvabd),'),
    ['experimental:zvabd'],
  );
  assert.deepEqual(
    tableNames('    ISA_INTERNAL_EXT_DATA_ENTRY(ziccif, PRIV_VERSION_1_11_0, has_priv_1_11),'),
    ['internal:ziccif'],
  );
  // QEMU's old names, as the toolchain sync reads them.
  assert.deepEqual(tableNames('    DEFINE_PROP_BOOL("x-aia", RISCVCPU, cfg.aia, false),'), [
    'experimental:smaia',
    'experimental:ssaia',
  ]);
  assert.deepEqual(tableNames('    MISA_EXT_INFO(RVV, "v", "Vector operations"),'), [
    'supported:v',
  ]);
  assert.deepEqual(tableSwitches('    DEFINE_PROP_BOOL("x-aia", RISCVCPU, cfg.aia, false),'), [
    { name: 'smaia', option: 'x-aia' },
    { name: 'ssaia', option: 'x-aia' },
  ]);
  assert.deepEqual(
    tableSwitches('    ISA_EXPERIMENTAL_EXT_DATA_ENTRY(svukte, PRIV_VERSION_1_13_0, ext_svukte),'),
    [{ name: 'svukte', option: 'x-svukte' }],
  );
  assert.deepEqual(
    tableSwitches('    ISA_INTERNAL_EXT_DATA_ENTRY(ziccif, PRIV_VERSION_1_11_0, has_priv_1_11),'),
    [],
  );
  assert.deepEqual(
    tableSwitches('        object_property_add(obj, "sv48", "bool", &bool_type_info,'),
    [{ name: 'sv48', option: 'sv48' }],
  );
  // Code that mentions an extension is not the table.
  assert.deepEqual(tableNames('    if (cpu->cfg.ext_zba && !cpu->cfg.ext_zbb) {'), []);
  assert.deepEqual(tableNames('        warn_report("zba is deprecated");'), []);
});

test('the Message-ID trailer names the patch a commit was applied from', () => {
  const message =
    'target/riscv: Add support for Zacas extension\n\nReviewed-by: R <r@x>\nMessage-ID: <20231207153842.32401-2-rbradford@rivosinc.com>\nSigned-off-by: A <a@x>';
  assert.equal(messageIdOf(message), '20231207153842.32401-2-rbradford@rivosinc.com');
  assert.equal(messageIdOf('target/riscv: no trailer'), null);
});

test('the QEMU project searches qemu-riscv and strips its subject prefixes', () => {
  const project = qemuProject('/nowhere');
  assert.equal(project.list, 'qemu-riscv');
  for (const subject of [
    'target/riscv: Add support for Zacas extension',
    'target/riscv/cpu.c: Add support for Zacas extension',
    'riscv: Add support for Zacas extension',
  ])
    assert.equal(subject.replace(project.prefix, ''), 'Add support for Zacas extension');
});

function fakeQemu() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-qemu-'));
  const run = (args, env = {}) =>
    execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: gitEnv({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env }),
    });
  const at = (date) => ({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  run(['init', '-q', '-b', 'master']);
  run(['config', 'user.name', 'Committer Name']);
  run(['config', 'user.email', 'c@example.test']);
  run(['config', 'tag.gpgSign', 'false']);
  run(['config', 'commit.gpgSign', 'false']);
  fs.mkdirSync(path.join(repo, 'target/riscv'), { recursive: true });
  const write = (lines) =>
    fs.writeFileSync(
      path.join(repo, 'target/riscv/cpu.c'),
      `static Property riscv_cpu_properties[] = {\n${lines.map((l) => `    ${l},\n`).join('')}};\n`,
    );
  const commit = (message, date) => {
    run(['add', '-A']);
    run(['commit', '-q', '-m', message], at(date));
    return run(['rev-parse', 'HEAD']).trim();
  };
  const letters = ['i', 'e', 'm', 'a'].map(
    (l) => `DEFINE_PROP_BOOL("${l}", RISCVCPU, cfg.ext_${l}, true)`,
  );
  write(letters);
  const bulk = commit(
    'target/riscv: Allow setting ISA extensions via CPU props',
    '2019-06-01T10:00:00Z',
  );
  write([...letters, 'DEFINE_PROP_BOOL("x-zba", RISCVCPU, cfg.ext_zba, false)']);
  const zba = commit(
    'target/riscv: Add x-zba property\n\nMessage-ID: <20211001-1-a@example.test>',
    '2021-10-01T10:00:00Z',
  );
  run(['tag', '-a', 'v6.2.0-rc0', '-m', 'v6.2.0-rc0'], at('2021-11-01T10:00:00Z'));
  run(['tag', '-a', 'v6.2.0', '-m', 'v6.2.0'], at('2021-12-14T10:00:00Z'));
  write([...letters, 'DEFINE_PROP_BOOL("zba", RISCVCPU, cfg.ext_zba, true)']);
  const promoted = commit('target/riscv: Enable bitmanip Zba', '2021-12-20T10:00:00Z');
  // isa_edata_arr arrives listing what is already there: nothing is added.
  write([
    ...letters,
    'DEFINE_PROP_BOOL("zba", RISCVCPU, cfg.ext_zba, true)',
    'ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba)',
  ]);
  commit('target/riscv: Add isa extension strings to the device tree', '2022-04-22T10:00:00Z');
  write([
    ...letters,
    'ISA_EXT_DATA_ENTRY(zacas, PRIV_VERSION_1_12_0, ext_zacas)',
    'ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba)',
  ]);
  const zacas = commit('target/riscv: Add support for Zacas extension', '2024-01-10T10:00:00Z');
  // Before 2026 a device-tree entry sat beside an "x-" switch: still experimental.
  write([
    ...letters,
    'ISA_EXT_DATA_ENTRY(zacas, PRIV_VERSION_1_12_0, ext_zacas)',
    'ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba)',
    'ISA_EXT_DATA_ENTRY(zvfh, PRIV_VERSION_1_12_0, ext_zvfh)',
    'MULTI_EXT_CFG_BOOL("x-zvfh", ext_zvfh, false)',
  ]);
  const zvfh = commit('target/riscv: Expose properties for Zv* extensions', '2024-02-01T10:00:00Z');
  run(['tag', '-a', 'v9.0.0', '-m', 'v9.0.0'], at('2024-04-23T10:00:00Z'));
  write([
    ...letters,
    'ISA_EXT_DATA_ENTRY(zacas, PRIV_VERSION_1_12_0, ext_zacas)',
    'ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba)',
    'ISA_EXT_DATA_ENTRY(zvfh, PRIV_VERSION_1_12_0, ext_zvfh)',
    'MULTI_EXT_CFG_BOOL("zvfh", ext_zvfh, false)',
  ]);
  const zvfhPlain = commit(
    'target/riscv: move ratified exts to the plain list',
    '2024-03-01T10:00:00Z',
  );
  // A reorder adds nothing; since 2026 the array is the switch list itself.
  write([
    ...letters,
    'ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba)',
    'ISA_EXT_DATA_ENTRY(zacas, PRIV_VERSION_1_12_0, ext_zacas)',
    'ISA_EXT_DATA_ENTRY(zvfh, PRIV_VERSION_1_12_0, ext_zvfh)',
    'ISA_EXPERIMENTAL_EXT_DATA_ENTRY(zvabd, PRIV_VERSION_1_13_0, ext_zvabd)',
  ]);
  const zvabd = commit('target/riscv: Add support for the Zvabd extension', '2026-10-26T10:00:00Z');
  return { repo, bulk, zba, promoted, zacas, zvfh, zvfhPlain, zvabd };
}

test('first appearances, promotions and releases come from the table history', () => {
  const { repo, bulk, zba, promoted, zacas, zvfh, zvfhPlain, zvabd } = fakeQemu();
  try {
    const commits = tableCommits(repo);
    const bySha = new Map(commits.map((c) => [c.sha, c]));
    assert.deepEqual(
      bySha.get(bulk).adds.map((a) => a.id),
      ['i', 'e', 'm', 'a'],
    );
    assert.deepEqual(bySha.get(zba).adds, [{ id: 'zba', tier: 'experimental', option: 'x-zba' }]);
    assert.equal(bySha.get(zba).commit.message.includes('Message-ID'), true);
    assert.deepEqual(bySha.get(promoted).adds, []);
    assert.deepEqual(bySha.get(promoted).promotes, ['zba']);
    assert.deepEqual(bySha.get(promoted).promotedTo, { zba: 'zba' });
    assert.deepEqual(bySha.get(zacas).adds, [{ id: 'zacas', tier: 'supported', option: 'zacas' }]);
    assert.deepEqual(bySha.get(zvfh).adds, [
      { id: 'zvfh', tier: 'experimental', option: 'x-zvfh' },
    ]);
    assert.deepEqual(bySha.get(zvfhPlain).promotes, ['zvfh']);
    assert.deepEqual(bySha.get(zvabd).adds, [
      { id: 'zvabd', tier: 'experimental', option: 'x-zvabd' },
    ]);
    const switches = currentSwitches(repo);
    assert.equal(switches.get('zvfh'), 'zvfh');
    assert.equal(switches.get('zvabd'), 'x-zvabd');
    // The device-tree array and the reorder added nothing, so neither is listed.
    assert.equal(commits.length, 7);

    assert.deepEqual(firstRelease(repo, zba), { version: '6.2', date: '2021-12-14' });
    assert.deepEqual(firstRelease(repo, zacas), { version: '9.0', date: '2024-04-23' });
    assert.equal(firstRelease(repo, zvabd), null);
    const table = currentTable(repo);
    assert.equal(table.get('zba'), 'supported');
    assert.equal(table.get('zvabd'), 'experimental');
    assert.equal(table.get('zvfh'), 'supported');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('the index records the release that made an experimental extension a plain one', () => {
  const series = {
    abc: {
      release: { version: '6.2' },
      firstPatch: '2021-09-01',
      versions: [{}],
      review: { replies: 3 },
    },
  };
  const index = buildIndex({
    series,
    extensions: {
      Zba: {
        series: 'abc',
        landedWith: [],
        experimental: { until: { release: { version: '7.0' } } },
      },
      Zvabd: { series: 'abc', landedWith: [], experimental: { until: null } },
      Zacas: { series: 'abc', landedWith: [] },
    },
    listed: {},
    bundles: {},
    pending: {},
  });
  assert.equal(index.Zba.experimentalUntil, '7.0');
  assert.equal(index.Zvabd.experimentalUntil, null);
  assert.equal('experimentalUntil' in index.Zacas, false);
});

test('the committed QEMU data names catalogue extensions and agrees with its index', () => {
  const data = JSON.parse(fs.readFileSync(QEMU_DATA, 'utf8'));
  const index = JSON.parse(fs.readFileSync(QEMU_INDEX, 'utf8'));
  const catalogue = JSON.parse(fs.readFileSync('src/riscv_extensions.json', 'utf8'));
  const ids = new Set(
    Object.values(catalogue)
      .flat()
      .filter(Boolean)
      .map((e) => e.id),
  );
  for (const key of ['extensions', 'listed', 'pending'])
    for (const id of Object.keys(data[key])) assert.ok(ids.has(id), `${key}: ${id}`);
  for (const [id, e] of Object.entries(data.extensions)) {
    const s = data.series[e.series];
    assert.ok(s, `${id} points at a series`);
    assert.match(s.release.version, /^\d+\.\d+$/, id);
    assert.ok(s.versions.length > 0, id);
  }
  assert.deepEqual(index, buildIndex(data));
  // Linux's history is its own file; nothing of QEMU's leaks into it.
  const linux = JSON.parse(fs.readFileSync('src/upstream-history-index.json', 'utf8'));
  for (const v of Object.values(linux)) assert.equal('experimentalUntil' in v, false);
});

test('a series filed under its first title is still found by the applied cover letter', () => {
  const at = (d) => new Date(`${d}T10:00:00Z`);
  const posting = (subject, date) => ({
    subject,
    title: subject,
    author: 'Atish Patra',
    date: at(date),
    href: `https://lore.kernel.org/qemu-riscv/${date}/`,
  });
  const groups = groupSeries([
    posting('[PATCH 0/5] risc-v: Add ISA extension smcntrpmf support', '2024-02-01'),
    posting('[PATCH v8 00/13] Add RISC-V ISA extension smcntrpmf support', '2024-07-11'),
  ]);
  // Filed under its first title, so the applied cover letter's title alone misses it.
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title.includes('Add RISC-V ISA'), false);
  const landed = selectLanded(
    groups,
    'target/riscv: Add cycle & instret privilege mode filtering properties',
    'Add RISC-V ISA extension smcntrpmf support',
  );
  assert.ok(landed);
  assert.equal(landed.partial, false);
});

test("QEMU's RISC-V port gives the base letters, bases and paging modes their history (#710)", () => {
  const data = JSON.parse(fs.readFileSync(QEMU_DATA, 'utf8'));
  // Every curated extension has a history, never the 4.1 bookkeeping listing.
  for (const [id, c] of Object.entries(QEMU_CURATED)) {
    const e = data.extensions[id];
    assert.ok(e, `${id} has a QEMU history`);
    assert.equal(data.listed[id], undefined, `${id} is not listed only`);
    const s = data.series[e.series];
    assert.equal(s.commit.sha, c.sha.slice(0, 12), `${id} comes from its curated commit`);
    if (c.title) assert.equal(s.title, c.title);
  }
  const port = data.series[data.extensions.A.series];
  assert.equal(port.release.version, '2.12');
  assert.equal(port.archive, 'qemu-devel', 'the port went to qemu-devel, not qemu-riscv');
  assert.ok(port.versions.length >= 8, 'v1 to v8 of the port');
  for (const id of ['C', 'RV64I', 'Sv39', 'Sv57'])
    assert.equal(data.extensions[id].series, data.extensions.A.series, `${id} shares the port`);
  // Not experimental: the port's letters were never x- switches.
  assert.equal(data.extensions.A.experimental, undefined);
  assert.ok(data.extensions.B.experimental, 'B, also curated, arrived as x-b');
});

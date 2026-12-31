/**
 * The synchronisation tooling, exercised as processes.
 *
 * These scripts had no tests, which is uncomfortable given how much rides on
 * them: they decide which upstream instructions attach to which extension, and
 * a silent misroute there shows up much later as a catalogue that looks fine
 * and is wrong. Two real examples reached production — RV128I displaying
 * RV64I's 52 instructions because it was routed through the rv64_i tag, and
 * MRET/WFI reachable from nowhere because no catalogue entry claimed them.
 *
 * They export nothing and run on load, so they are driven the way CI drives
 * them rather than imported. That is the honest surface: it tests the thing
 * that actually runs.
 *
 * These tests leave the committed catalogue alone. The instruction sync runs
 * with --dry-run, and one test checks that it really leaves the file untouched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const CATALOG = path.join(root, 'src', 'riscv_extensions.json');
const UDB = path.resolve(process.env.UDB_DIR ?? path.join(root, '..', 'riscv-unified-db'));

/*
 * A reason to skip the UDB comparisons, or null when the checkout is at the
 * commit the graph pins. CI clones exactly that commit; a local checkout on
 * some other commit would pass or fail these for reasons unrelated to the
 * branch under test.
 */
function udbNotAtPin() {
  if (!fs.existsSync(path.join(UDB, 'spec', 'std', 'isa', 'ext'))) {
    return 'no riscv-unified-db checkout available (set UDB_DIR)';
  }
  const graph = JSON.parse(
    fs.readFileSync(path.join(root, 'src', 'isa-dependency-graph.json'), 'utf8'),
  );
  const pinned = graph.sources.udb.commit;
  let head = '';
  try {
    head = execFileSync('git', ['-C', UDB, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'riscv-unified-db checkout is not a git repository';
  }
  return head === pinned
    ? null
    : `UDB checkout is at ${head.slice(0, 7)}, not the pinned ${pinned.slice(0, 7)}`;
}

const hashCatalog = () => createHash('sha256').update(fs.readFileSync(CATALOG)).digest('hex');

/** Run a script and keep stdout separate from diagnostics, even on failure. */
function run(script, args = []) {
  try {
    const stdout = execFileSync('node', [path.join(root, 'scripts', script), ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '', output: stdout };
  } catch (err) {
    const stdout = String(err.stdout ?? '');
    const stderr = String(err.stderr ?? '');
    return {
      status: err.status ?? 1,
      stdout,
      stderr,
      output: stdout + stderr,
    };
  }
}

function makeUdbSyncFixture(t, owners, malformedCsrs = []) {
  const fixtureRoot = fs.mkdtempSync(path.join(tmpdir(), 'udb-sync-parse-failures-'));
  t.after(() => fs.rmSync(fixtureRoot, { recursive: true, force: true }));

  const workspace = path.join(fixtureRoot, 'workspace');
  const udb = path.join(fixtureRoot, 'udb');
  const extDir = path.join(udb, 'spec', 'std', 'isa', 'ext');
  const csrDir = path.join(udb, 'spec', 'std', 'isa', 'csr');
  fs.mkdirSync(path.join(workspace, 'src'), { recursive: true });
  fs.mkdirSync(extDir, { recursive: true });
  fs.mkdirSync(csrDir, { recursive: true });

  const catalogPath = path.join(workspace, 'src', 'riscv_extensions.json');
  fs.writeFileSync(
    catalogPath,
    JSON.stringify({ supervisor: owners.map((id) => ({ id })) }, null, 2) + '\n',
  );
  for (const id of owners) {
    fs.writeFileSync(
      path.join(extDir, `${id}.yaml`),
      [
        'kind: extension',
        `name: ${id}`,
        'long_name: Fixture supervisor extension',
        'versions:',
        "  - version: '1.0.0'",
        '    state: development',
        '',
      ].join('\n'),
    );
  }

  // Keep one valid CSR at the root so the fixture has the same basic layout as UDB.
  fs.writeFileSync(
    path.join(csrDir, 'unrelated.yaml'),
    'kind: csr\nname: unrelated\naddress: 0x100\ndefinedBy: Other\n',
  );
  for (const [index, { owners: csrOwners }] of malformedCsrs.entries()) {
    fs.writeFileSync(
      path.join(csrDir, `malformed-${index}.yaml`),
      [
        'kind: csr',
        `name: malformed${index}`,
        'address: 0x777',
        'definedBy:',
        '  anyOf:',
        ...csrOwners.map((id) => `    - name: ${id}`),
        'fields:',
        '  bad: [',
        '',
      ].join('\n'),
    );
  }

  return { workspace, udb, catalogPath };
}

function runUdbSyncFixture(fixture, args = []) {
  const result = spawnSync(
    process.execPath,
    [
      path.join(root, 'scripts', 'sync_udb_extensions.cjs'),
      fixture.udb,
      '--revision=fixture',
      ...args,
    ],
    { cwd: fixture.workspace, encoding: 'utf8' },
  );
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  return {
    status: result.status ?? 1,
    stdout,
    stderr,
    output: stdout + stderr,
  };
}

test('the committed catalogue is what the instruction sync produces', () => {
  // --strict fails when a mapped tag yields no instructions, so a clean exit
  // means every routing rule still resolves against the current instr_dict.
  // If someone hand-edits an extension's instructions, this is what notices.
  const { status, stdout, output } = run('sync_instructions.mjs', ['--dry-run', '--strict']);
  assert.equal(status, 0, `sync reported a problem:\n${output}`);
  assert.match(stdout, /Instructions written:\s+\d+/, 'expected a summary line');
});

test('--dry-run does not touch the catalogue', () => {
  // Everything else here leans on this being true.
  const before = hashCatalog();
  run('sync_instructions.mjs', ['--dry-run', '--strict']);
  assert.equal(hashCatalog(), before, '--dry-run wrote to the catalogue');
});

function runInstructionSyncFixture(t, { dictText, catalogText, args }) {
  const workspace = fs.mkdtempSync(path.join(tmpdir(), 'instruction-sync-check-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workspace, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspace, 'src', 'instr_dict.json'), dictText, 'utf8');
  const catalogCopy = path.join(workspace, 'src', 'riscv_extensions.json');
  fs.writeFileSync(catalogCopy, catalogText, 'utf8');
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'sync_instructions.mjs'), ...args],
    { cwd: workspace, encoding: 'utf8' },
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    catalogText: fs.readFileSync(catalogCopy, 'utf8'),
  };
}

test('sync:check passes --dry-run --strict and fails on stderr without rewriting a drifted catalogue', (t) => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const script = pkg.scripts['sync:check'] ?? '';
  const match = script.match(/^npm run sync -- (.+)$/);
  assert.ok(match, `unexpected sync:check script: ${script}`);
  const flags = match[1].trim().split(/\s+/);
  assert.ok(flags.includes('--dry-run'), `sync:check must include --dry-run: ${script}`);
  assert.ok(flags.includes('--strict'), `sync:check must include --strict: ${script}`);

  const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  const mExt = Object.values(catalog)
    .flat()
    .find((ext) => ext?.id === 'M');
  assert.ok(mExt?.instructions?.DIV, 'M.instructions.DIV must exist in the catalogue');
  mExt.instructions.DIV.match = '0xdeadbeef';
  const drifted = JSON.stringify(catalog, null, 2) + '\n';

  const { status, stdout, stderr, catalogText } = runInstructionSyncFixture(t, {
    dictText: fs.readFileSync(path.join(root, 'src', 'instr_dict.json'), 'utf8'),
    catalogText: drifted,
    args: flags,
  });
  assert.equal(status, 1, `expected exit 1 on drifted catalogue:\n${stdout}${stderr}`);
  assert.match(stderr, /riscv_extensions\.json/, 'drift error must be written to stderr');
  assert.equal(catalogText, drifted, 'sync:check rewrote the catalogue');
});

test('--dry-run --strict fails on stderr when instr_dict changes without re-syncing', (t) => {
  const dict = JSON.parse(fs.readFileSync(path.join(root, 'src', 'instr_dict.json'), 'utf8'));
  assert.ok(dict.div, 'div must exist in instr_dict.json');
  dict.div.match = '0x0200c033';
  const committedCatalog = fs.readFileSync(CATALOG, 'utf8');

  const { status, stdout, stderr, catalogText } = runInstructionSyncFixture(t, {
    dictText: JSON.stringify(dict, null, 2),
    catalogText: committedCatalog,
    args: ['--dry-run', '--strict'],
  });
  assert.equal(status, 1, `expected exit 1 when instr_dict drifts:\n${stdout}${stderr}`);
  assert.match(stderr, /riscv_extensions\.json/, 'drift error must be written to stderr');
  assert.equal(catalogText, committedCatalog, '--dry-run wrote to the catalogue');
});

test('the sync reports the instruction count it actually wrote', () => {
  const { stdout } = run('sync_instructions.mjs', ['--dry-run']);
  const reported = Number(stdout.match(/Instructions written:\s+(\d+)/)?.[1]);
  const actual = Object.values(JSON.parse(fs.readFileSync(CATALOG, 'utf8')))
    .flat()
    .filter(Boolean)
    .reduce((n, e) => n + Object.keys(e.instructions || {}).length, 0);
  assert.equal(reported, actual, 'the summary disagrees with the catalogue it describes');
});

test('every routed tag resolves to a catalogue entry', () => {
  // The reverse direction is deliberately not asserted. Upstream carries tags
  // this catalogue has no entry for — vector dot/zip/fp8 proposals that appear
  // zero times in the ratified manual — and their absence is correct, not a
  // gap. What must hold is that nothing the catalogue claims to route from has
  // gone away upstream.
  const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  const dict = JSON.parse(fs.readFileSync(path.join(root, 'src', 'instr_dict.json'), 'utf8'));
  const upstream = new Set();
  for (const v of Object.values(dict))
    for (const t of v.extension ?? []) upstream.add(t.toLowerCase());

  const dangling = [];
  for (const e of Object.values(catalog).flat().filter(Boolean)) {
    for (const t of e.tags ?? []) {
      if (!upstream.has(t.toLowerCase())) dangling.push(`${e.id} -> ${t}`);
    }
  }
  assert.deepEqual(dangling, [], 'these entries route from tags upstream no longer defines');
});

test('the UDB sync fails loudly when pointed somewhere wrong', () => {
  // It used to be possible for a sync to report an error and still exit 0,
  // which lets a scheduled job look successful while having done nothing.
  const { status, stdout, stderr } = run('sync_udb_extensions.cjs', ['/nonexistent-udb-path']);
  assert.equal(status, 1, 'a missing UDB checkout must be a failure, not a warning');
  assert.match(stdout + stderr, /not found/i, 'it should say what it could not find');
});

test('the UDB sync counts one malformed shared CSR only once across owners', (t) => {
  const owners = Array.from({ length: 11 }, (_, i) => `SsFixture${String(i + 1).padStart(2, '0')}`);
  const fixture = makeUdbSyncFixture(t, owners, [{ owners }]);

  const { status, stdout, stderr, output } = runUdbSyncFixture(fixture);
  assert.equal(status, 0, output);
  assert.match(stdout, /Parse failures: 1 \(threshold 10\)/);
  assert.equal((stderr.match(/could not parse/g) ?? []).length, 12);
  assert.doesNotMatch(output, /ERROR: .*parse failures exceed the threshold/);
});

test('the UDB sync still completes with one malformed CSR owner', (t) => {
  const owners = ['SsFixture01'];
  const fixture = makeUdbSyncFixture(t, owners, [{ owners }]);

  const { status, stdout, stderr, output } = runUdbSyncFixture(fixture);
  assert.equal(status, 0, output);
  assert.match(stdout, /Parse failures: 1 \(threshold 10\)/);
  assert.equal((stderr.match(/could not parse/g) ?? []).length, 2);
  assert.match(stdout, /Done\. Updated: 1, Still missing: 0/);
});

test('the UDB sync aborts on more than ten distinct malformed files without writing', (t) => {
  const owners = ['SsFixture01'];
  const malformedCsrs = Array.from({ length: 11 }, () => ({ owners }));
  const fixture = makeUdbSyncFixture(t, owners, malformedCsrs);
  const before = fs.readFileSync(fixture.catalogPath, 'utf8');

  const { status, output, stderr } = runUdbSyncFixture(fixture);
  assert.equal(status, 1, output);
  assert.match(output, /ERROR: 11 YAML parse failures exceed the threshold of 10/);
  assert.equal((stderr.match(/could not parse/g) ?? []).length, 22);
  assert.equal(fs.readFileSync(fixture.catalogPath, 'utf8'), before);
});

test('the UDB sync dry-run does not write catalogue changes', (t) => {
  const fixture = makeUdbSyncFixture(t, ['SsFixture01']);
  const before = fs.readFileSync(fixture.catalogPath, 'utf8');

  const { status, stdout, output } = runUdbSyncFixture(fixture, ['--dry-run']);
  assert.equal(status, 0, output);
  assert.match(stdout, /--dry-run: catalogue not written/);
  assert.equal(fs.readFileSync(fixture.catalogPath, 'utf8'), before);
});

test('the UDB sync captures the extension version, when a UDB checkout is available', (t) => {
  // Skipped rather than failed when UDB is absent, matching the graph test
  // below: contributors are not required to clone it.
  const udb = UDB;
  if (!fs.existsSync(path.join(udb, 'spec', 'std', 'isa', 'ext'))) {
    t.skip('no riscv-unified-db checkout beside this repo');
    return;
  }

  // The version was parsed and then dropped for a long time: pickVersion()
  // already chose the right entry to read state and ratification_date from,
  // and the number beside them went nowhere. Anything that has to pin an
  // extension — an ACT4 DUB config, a profile, a report — had to re-derive it.
  const before = hashCatalog();
  const { status, stdout, output } = run('sync_udb_extensions.cjs', [udb, '--dry-run']);
  assert.equal(status, 0, output);
  assert.match(stdout, /--dry-run: catalogue not written/, 'dry-run should say so');
  assert.equal(hashCatalog(), before, '--dry-run must not touch the catalogue');

  // Asserts the pass runs and reports, not how many it wrote: the count is
  // "gained a version", so it is large on a catalogue that has none and zero
  // once the data is committed. Coverage of the committed catalogue is
  // asserted in data-integrity.test.mjs, where the data lives.
  assert.match(
    stdout,
    /Version pass: \d+ extension\(s\) gained a version/,
    `the sync should report a version pass:\n${stdout}`,
  );
});

test('Smidctrl in the interrupt catalogue survives a repeat sync at the UDB pin', (t) => {
  const { s_interrupt } = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  const entry = s_interrupt.find((ext) => ext.id === 'Smidctrl');
  assert.ok(entry, 'Smidctrl is missing from the interrupt catalogue');

  const reason = udbNotAtPin();
  if (reason) return t.skip(reason);

  const workspace = fs.mkdtempSync(path.join(tmpdir(), 'smidctrl-sync-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workspace, 'src'));
  const file = path.join(workspace, 'src', 'riscv_extensions.json');
  fs.writeFileSync(file, JSON.stringify({ s_interrupt: [entry] }));
  execFileSync(process.execPath, [path.join(root, 'scripts', 'sync_udb_extensions.cjs'), UDB], {
    cwd: workspace,
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).s_interrupt, [entry]);
});

test('--dry-run leaves the UDB sync catalogue alone', () => {
  // Guard on the guard, mirroring the instruction-sync test above: every
  // assertion made through --dry-run depends on it really not writing.
  const udb = UDB;
  if (!fs.existsSync(path.join(udb, 'spec', 'std', 'isa', 'ext'))) return;
  const before = hashCatalog();
  run('sync_udb_extensions.cjs', [udb, '--dry-run']);
  assert.equal(hashCatalog(), before);
});

test('extensions UDB does not carry stay on the watchlist, and leave it once UDB does', (t) => {
  /*
   * The report's watchlist is derived: an entry carrying a long_name is taken
   * to be already synced and dropped from it. That rule assumes UDB is always
   * ahead of us, so ALWAYS_WATCH names the extensions we describe by hand
   * because UDB has none.
   *
   * Both directions are checked against the checkout, so UDB catching up never
   * fails the weekly sync: a watched id UDB still lacks must be reported
   * missing, and one UDB now ships must be populated instead. The SPMP family
   * is the case that taught this: it sat on the list until UDB shipped it in
   * 2026-10, and a test that insisted it stay missing stopped that week's sync.
   */
  const udb = UDB;
  if (!fs.existsSync(path.join(udb, 'spec', 'std', 'isa', 'ext'))) {
    t.skip('no riscv-unified-db checkout beside this repo');
    return;
  }

  const source = fs.readFileSync(path.join(root, 'scripts', 'sync_udb_extensions.cjs'), 'utf8');
  const watched = [
    ...(source.match(/const ALWAYS_WATCH = new Set\(\[([^\]]*)\]\)/)?.[1] ?? '').matchAll(
      /'([^']+)'/g,
    ),
  ].map((m) => m[1]);
  const inUdb = (id) => fs.existsSync(path.join(udb, 'spec', 'std', 'isa', 'ext', `${id}.yaml`));

  const { status, stdout, output } = run('sync_udb_extensions.cjs', [udb, '--dry-run']);
  assert.equal(status, 0, output);
  const missing = (id) => new RegExp(`^\\s+- ${id}$`, 'm').test(stdout);
  for (const id of watched) {
    assert.equal(
      missing(id),
      !inUdb(id),
      `${id}: watched, ${inUdb(id) ? 'in' : 'not in'} UDB\n${stdout}`,
    );
  }
  // Now that UDB ships SPMP, it is synced like anything else, not listed.
  for (const id of ['Sspmp', 'Sspmpen', 'Smpmpdeleg']) {
    if (inUdb(id)) assert.equal(missing(id), false, `${id} is in UDB but still reported missing`);
  }
});

test('the graph seeder fails loudly when pointed somewhere wrong', () => {
  const { status } = run('seed-dependency-graph.mjs', [
    '--check',
    '--udb',
    '/nonexistent-udb-path',
  ]);
  assert.equal(status, 1, 'a missing UDB checkout must be a failure');
});

test('the graph matches upstream, when a UDB checkout is available', (t) => {
  // Skipped rather than failed when UDB is absent: contributors are not
  // required to clone it, and CI has its own step for this.
  const udb = UDB;
  if (!fs.existsSync(path.join(udb, 'spec', 'std', 'isa', 'ext'))) {
    t.skip('no riscv-unified-db checkout beside this repo');
    return;
  }
  const { status, stdout, stderr } = run('seed-dependency-graph.mjs', ['--check', '--udb', udb]);
  // Drift against a non-trunk branch says more about the branch than about us,
  // and the seeder now names the branch precisely so this stays diagnosable.
  if (status !== 0 && /not main/i.test(stdout + stderr)) {
    t.skip(
      `UDB checkout is on a feature branch:\n${(stdout + stderr).split('\n').slice(-6).join('\n')}`,
    );
    return;
  }
  assert.equal(status, 0, stdout + stderr);
});

test('the UDB completeness JSON is parseable', (t) => {
  const udb = UDB;
  if (!fs.existsSync(path.join(udb, 'spec', 'std', 'isa', 'ext'))) {
    t.skip('no riscv-unified-db checkout available (set UDB_DIR)');
    return;
  }

  const { status, stdout, output } = run('check-udb-completeness.mjs', [udb, '--json']);
  assert.ok(status === 0 || status === 1, `unexpected checker status ${status}:\n${output}`);
  const report = JSON.parse(stdout);
  assert.equal(typeof report.complete, 'boolean');
  assert.ok(report.coverage?.global, 'JSON report should contain global coverage');
});

test('the catalogue covers every encoding UDB defines, at the pinned commit', (t) => {
  // Global coverage is the number the weekly report gates on, yet nothing here
  // asserted it: a reader change that surfaced eight unlisted instructions
  // (C.NTL.*, SSPUSH, SSPOPCHK and their compressed forms) passed CI while
  // flipping `complete` to false. Only meaningful at the pin, since a newer UDB
  // can add instructions the catalogue has not caught up with yet.
  const udb = UDB;
  const skip = udbNotAtPin();
  if (skip) return t.skip(skip);

  const { status, stdout } = run('check-udb-completeness.mjs', [udb, '--published', '--json']);
  assert.ok(status === 0 || status === 1, `unexpected checker status ${status}:\n${stdout}`);
  const report = JSON.parse(stdout);
  assert.deepEqual(
    report.missingInstructions.map((i) => i.name ?? i),
    [],
    'instructions UDB defines that the catalogue lacks',
  );
  assert.equal(report.complete, true, 'udb:check --published must report complete');
});

test('every encoding the catalogue publishes agrees with UDB, drafts included', (t) => {
  // Ratified-only scope never looked at Zvabd, so when ARC reassigned its
  // opcodes the catalogue kept the old ones with every check green. The
  // published scope covers everything we list, whatever its state.
  const udb = UDB;
  const skip = udbNotAtPin();
  if (skip) return t.skip(skip);

  const { status, stdout, output } = run('check-udb-completeness.mjs', [
    udb,
    '--published',
    '--json',
  ]);
  assert.ok(status === 0 || status === 1, `unexpected checker status ${status}:\n${output}`);
  const report = JSON.parse(stdout);
  assert.deepEqual(
    report.encodingMismatches.map(
      (m) => `${m.extension} ${m.mnemonic}: ${m.local} vs ${m.upstream}`,
    ),
    [],
    'a published encoding disagrees with UDB',
  );
  assert.deepEqual(report.malformed, []);
});

test('every UDB erratum is still in UDB', async (t) => {
  const udb = UDB;
  const specDir = path.join(udb, 'spec', 'std', 'isa');
  const skip = udbNotAtPin();
  if (skip) return t.skip(skip);
  const { UPSTREAM_ERRATA, parseUpstream } = await import('../scripts/check-udb-completeness.mjs');
  const upstream = new Set(parseUpstream(specDir).instructions.map((i) => i.mnemonic));
  for (const mnemonic of Object.keys(UPSTREAM_ERRATA)) {
    assert.ok(
      upstream.has(mnemonic),
      `UDB no longer lists ${mnemonic}; drop it from UPSTREAM_ERRATA`,
    );
  }
});

test('the catalogue carries none of the UDB extensions with no specification (#631)', async () => {
  const { UPSTREAM_PHANTOM_EXTENSIONS } = await import('../scripts/check-udb-completeness.mjs');
  const catalogue = JSON.parse(
    fs.readFileSync(new URL('../src/riscv_extensions.json', import.meta.url), 'utf8'),
  );
  const ids = new Set(
    Object.values(catalogue)
      .flat()
      .map((e) => e.id),
  );
  for (const id of Object.keys(UPSTREAM_PHANTOM_EXTENSIONS)) {
    assert.ok(!ids.has(id), `${id} has no specification; see UPSTREAM_PHANTOM_EXTENSIONS`);
  }
});

test('every UDB extension left out for having no specification is still in UDB', async (t) => {
  const specDir = path.join(UDB, 'spec', 'std', 'isa');
  const skip = udbNotAtPin();
  if (skip) return t.skip(skip);
  const { UPSTREAM_PHANTOM_EXTENSIONS, parseUpstream } =
    await import('../scripts/check-udb-completeness.mjs');
  const upstream = new Set(parseUpstream(specDir).extensions);
  for (const id of Object.keys(UPSTREAM_PHANTOM_EXTENSIONS)) {
    assert.ok(
      upstream.has(id),
      `UDB no longer lists ${id}; drop it from UPSTREAM_PHANTOM_EXTENSIONS`,
    );
  }
});

test('every sync bot signs off as the same identity it authors as, and signs', () => {
  // The DCO gate compares the Signed-off-by trailer against the commit author
  // (%an <%ae>), but create-pull-request writes that trailer from the
  // *committer*, and defaults `author` to whoever triggered the run. Left at
  // the defaults the two never match and every weekly sync PR fails DCO.
  //
  // Worth a test because the failure is invisible until the cron fires: the
  // workflow only runs on a schedule, so a regression here surfaces as a
  // blocked PR on a Monday morning rather than a red check on the change
  // that caused it.
  //
  // Every workflow that opens a pull request is checked, not only the UDB one,
  // and each must also sign its commits: main requires signed commits, and an
  // unsigned bot commit opens a pull request that can never merge.
  const dir = path.join(root, '.github', 'workflows');
  const bots = fs
    .readdirSync(dir)
    .map((file) => [file, fs.readFileSync(path.join(dir, file), 'utf8')])
    .filter(([, wf]) => wf.includes('peter-evans/create-pull-request'));
  assert.ok(bots.length >= 2, 'expected the UDB and the Sail/Spike sync workflows');

  for (const [file, wf] of bots) {
    const author = wf.match(/^\s*author:\s*'(.+)'\s*$/m);
    const committer = wf.match(/^\s*committer:\s*'(.+)'\s*$/m);

    assert.ok(author, `${file}: the create-pull-request step must pin an explicit author`);
    assert.ok(committer, `${file}: the create-pull-request step must pin an explicit committer`);
    assert.equal(
      author[1],
      committer[1],
      `${file}: author and committer must be the same identity, or the sign-off cannot match`,
    );
    assert.match(wf, /^\s*signoff:\s*true\s*$/m, `${file}: the sync commit must be signed off`);
    assert.match(wf, /^\s*sign-commits:\s*true\s*$/m, `${file}: the sync commit must be signed`);
  }
});

test('every workflow that runs the tests builds first', () => {
  // tests/render-smoke.test.mjs mounts dist/bundle.js, so `npm test` without a
  // prior `npm run build` fails 27 tests on a fresh runner. The first run of
  // the Sail/Spike sync did exactly that.
  const dir = path.join(root, '.github', 'workflows');
  for (const file of fs.readdirSync(dir)) {
    const wf = fs.readFileSync(path.join(dir, file), 'utf8');
    const testAt = wf.search(/^\s*run:\s*npm test\b/m);
    if (testAt < 0) continue;
    const buildAt = wf.search(/^\s*run:\s*npm run build\b/m);
    assert.ok(buildAt >= 0 && buildAt < testAt, `${file}: runs npm test without building first`);
  }
});

test('every scheduled sync and check is watched by the failure alert', () => {
  // A scheduled sync that fails opens nothing, so without the alert a broken
  // week is invisible: the UDB sync failed on 2026-10-12 and was noticed two
  // days later. The scheduled checks fail as quietly: their report issue is
  // filed only when they run. Every workflow that runs on a schedule must be
  // named in sync-failure-alert.yml.
  const dir = path.join(root, '.github', 'workflows');
  const alert = fs.readFileSync(path.join(dir, 'sync-failure-alert.yml'), 'utf8');
  const watched = (alert.match(/workflows:\n((?:\s+- .+\n)+)/)?.[1] ?? '')
    .split('\n')
    .map((line) => line.replace(/^\s+- /, '').trim())
    .filter(Boolean);
  assert.match(alert, /issues: write/);
  const syncs = fs
    .readdirSync(dir)
    .map((file) => fs.readFileSync(path.join(dir, file), 'utf8'))
    .filter((text) => /\n\s+schedule:/.test(text))
    .map((text) => text.match(/^name:\s*(.+)$/m)[1].trim());
  assert.ok(syncs.length >= 6, `expected the scheduled syncs and checks, found ${syncs}`);
  for (const name of syncs)
    assert.ok(watched.includes(name), `${name} is not watched by the alert`);
});

test('a workflow that runs a script importing a package installs dependencies first', () => {
  // #469 made the completeness checker import `yaml`, and its workflow never ran
  // npm ci. The import failed with exit 1, which the workflow reads as "gaps
  // found", so it filed the crash as a report (#480) and the run stayed green.
  const dir = path.join(root, '.github', 'workflows');
  const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
  const packagesOf = (file, seen = new Set()) => {
    if (seen.has(file)) return [];
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    const specifiers = [
      ...text.matchAll(/(?:^import\s[^;]*?from\s|^import\s|require\()\s*'([^']+)'/gm),
    ].map((match) => match[1]);
    return specifiers.flatMap((specifier) => {
      // Data files (.json) import nothing, and are left to the scripts' own tests.
      if (specifier.startsWith('.'))
        return /\.[cm]?js$/.test(specifier)
          ? packagesOf(path.resolve(path.dirname(file), specifier), seen)
          : [];
      return isBuiltin(specifier) ? [] : [specifier];
    });
  };
  let checked = 0;
  for (const name of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    const run = [
      ...[...text.matchAll(/\bnode (scripts\/[\w./-]+)/g)].map((match) => match[1]),
      ...[...text.matchAll(/\bnpm run ([\w:-]+)/g)]
        .map((match) => scripts[match[1]]?.match(/^node (scripts\/[\w./-]+)/)?.[1])
        .filter(Boolean),
    ];
    for (const script of new Set(run)) {
      checked += 1;
      const packages = packagesOf(path.join(root, script));
      if (packages.length)
        assert.ok(
          /\bnpm ci\b/.test(text),
          `${name} runs ${script}, which imports ${packages[0]}, without npm ci`,
        );
    }
  }
  assert.ok(checked >= 5, `expected workflow scripts to check, found ${checked}`);
});

test('every external action a workflow uses is pinned to a commit SHA', () => {
  // A tag can be moved to other code; a full commit SHA cannot. #321 made SHA
  // pinning with a `# vN` comment the convention, and ci.yml, changelog.yml and
  // dco.yml still used floating tags (#556), ci.yml's deploy job among them,
  // which holds contents: write and force-pushes gh-pages. Local actions
  // (`uses: ./...`) are part of this repository and are not checked.
  const dir = path.join(root, '.github', 'workflows');
  const files = fs.readdirSync(dir).filter((file) => /\.ya?ml$/.test(file));
  assert.ok(files.length >= 9, `expected the workflows, found ${files}`);
  const offenders = [];
  let checked = 0;
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      const uses = line.match(/^\s*(?:-\s+)?uses:\s*(.*)$/);
      if (!uses) return;
      const ref = uses[1]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2');
      if (ref.startsWith('./')) return;
      checked += 1;
      if (!/@[0-9a-f]{40}$/.test(ref)) offenders.push(`${file}:${index + 1}: ${ref}`);
    });
  }
  assert.ok(checked >= 20, `expected the workflows' action references, found ${checked}`);
  assert.equal(
    offenders.length,
    0,
    `pin these to a full commit SHA with a # vN comment:\n${offenders.join('\n')}`,
  );
});

test('the pre-push hook runs what CI runs, and npm install sets it up', () => {
  // So a failing build, lint or test is caught before the push, not by CI.
  const hook = path.join(root, '.githooks', 'pre-push');
  // Windows has no executable bit, so this check only means something on POSIX.
  // Git for Windows runs the hook anyway (#537).
  if (process.platform !== 'win32') {
    assert.ok(fs.statSync(hook).mode & 0o111, '.githooks/pre-push must be executable');
  }
  const text = fs.readFileSync(hook, 'utf8');
  const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  for (const step of ['npm run build', 'npm run lint', 'npm run sync:check', 'npm test']) {
    assert.ok(ci.includes(step), `ci.yml no longer runs ${step}; update the hook and this list`);
  }
  for (const step of ['build', 'lint', 'sync:check', 'npm test']) {
    assert.ok(text.includes(step), `the hook does not run ${step}`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.prepare ?? '', /core\.hooksPath \.githooks/);
});

test('npm run check runs what CI runs, in the same order', () => {
  const steps = ['npm run build', 'npm run lint', 'npm run sync:check', 'npm test'];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const check = (pkg.scripts.check ?? '').split('&&').map((step) => step.trim());
  assert.deepEqual(
    check,
    steps,
    `package.json "check" must run ${steps.join(' && ')}; found ${JSON.stringify(pkg.scripts.check)}`,
  );
  const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const lines = ci.split(/\r?\n/);
  const at = steps.map((step) =>
    lines.findIndex((line) => line.match(/^\s*(?:-\s+)?run:\s*(.*?)\s*$/)?.[1] === step),
  );
  steps.forEach((step, index) => {
    assert.notEqual(
      at[index],
      -1,
      `ci.yml no longer runs ${step}; update package.json "check" and this list`,
    );
  });
  const where = steps.map((step, index) => `${step} (line ${at[index] + 1})`).join(', ');
  assert.ok(
    at.every((line, index) => index === 0 || at[index - 1] < line),
    `ci.yml must run ${steps.join(', ')} in that order, as package.json "check" does; found ${where}`,
  );
});

test('every workflow takes its Node version from .nvmrc, and engines allows it', () => {
  const dir = path.join(root, '.github', 'workflows');
  const files = fs.readdirSync(dir).filter((file) => /\.ya?ml$/.test(file));
  let checked = 0;
  for (const file of files) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const setups = text.match(/^\s*(?:-\s+)?uses:\s*actions\/setup-node@/gm) ?? [];
    if (setups.length === 0) continue;
    checked += 1;
    const fromFile = text.match(/^\s*node-version-file:\s*\.nvmrc\s*$/gm) ?? [];
    assert.equal(
      fromFile.length,
      setups.length,
      `${file}: every actions/setup-node step must set node-version-file: .nvmrc`,
    );
    assert.doesNotMatch(
      text,
      /^\s*node-version:/m,
      `${file}: use node-version-file: .nvmrc, not node-version:`,
    );
  }
  assert.ok(checked >= 8, `expected the workflows that set up Node, found ${checked}`);
  const nvmrc = fs.readFileSync(path.join(root, '.nvmrc'), 'utf8').trim();
  assert.match(nvmrc, /^\d+$/, `.nvmrc must hold a major Node version; found ${nvmrc}`);
  const major = Number(nvmrc);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const range = pkg.engines?.node;
  assert.ok(range, 'package.json must declare engines.node');
  const allowed = range.split('||').some((part) => {
    const bound = part.trim().match(/^(\^|>=)(\d+)\.\d+\.\d+$/);
    assert.ok(bound, `engines.node part "${part.trim()}" is not ^X.Y.Z or >=X.Y.Z`);
    return bound[1] === '^' ? major === Number(bound[2]) : major >= Number(bound[2]);
  });
  assert.ok(allowed, `.nvmrc says Node ${major}, which engines.node "${range}" does not allow`);
});

test('Renovate opens its update pull requests every other week, before 06:00 UTC on a Monday', () => {
  // Renovate's cron cannot say "every other Monday", so the schedule names the
  // first and third Monday of each month. Day of month and day of week must
  // both match, as Renovate documents for cron.
  const config = JSON.parse(fs.readFileSync(path.join(root, 'renovate.json'), 'utf8'));
  assert.equal(config.timezone, 'UTC');
  const values = (field, min, max) =>
    field === '*'
      ? null
      : field.split(',').flatMap((part) => {
          const m = part.match(/^(\d+)(?:-(\d+))?$/);
          assert.ok(m, `unsupported cron field "${field}"`);
          const [from, to] = [Number(m[1]), Number(m[2] ?? m[1])];
          assert.ok(
            min <= from && from <= to && to <= max,
            `cron field "${field}" is out of range`,
          );
          return Array.from({ length: to - from + 1 }, (_, i) => from + i);
        });
  const entries = config.schedule.map((entry) => {
    const fields = entry.split(' ');
    assert.equal(fields.length, 5, `"${entry}" is not a five-field cron schedule`);
    assert.equal(fields[0], '*', `"${entry}": Renovate requires * for minutes`);
    const [hours, days, months, weekdays] = [
      values(fields[1], 0, 23),
      values(fields[2], 1, 31),
      values(fields[3], 1, 12),
      values(fields[4], 0, 6),
    ];
    assert.ok(
      hours?.every((h) => h < 6),
      `"${entry}" runs at 06:00 or later`,
    );
    return (date) =>
      (!days || days.includes(date.getUTCDate())) &&
      (!months || months.includes(date.getUTCMonth() + 1)) &&
      (!weekdays || weekdays.includes(date.getUTCDay()));
  });
  const runDays = [];
  for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2029, 0, 1); t += 86_400_000) {
    const date = new Date(t);
    if (entries.some((matches) => matches(date))) runDays.push(date);
  }
  assert.ok(runDays.length > 0, 'the schedule never runs');
  for (const date of runDays)
    assert.equal(date.getUTCDay(), 1, `${date.toISOString()} is not a Monday`);
  for (let i = 1; i < runDays.length; i++) {
    const gap = (runDays[i] - runDays[i - 1]) / 86_400_000;
    assert.ok(gap === 14 || gap === 21, `${gap} days between runs at ${runDays[i].toISOString()}`);
  }
});

test('Renovate holds webpack below 5.114, which builds a blank page (#854)', () => {
  // 5.114.0 and 5.114.1 build without an error, but nothing renders in #root and
  // the render tests fail. Drop the rule, and this test, once a release passes them.
  const config = JSON.parse(fs.readFileSync(path.join(root, 'renovate.json'), 'utf8'));
  const hold = config.packageRules.find(
    (rule) => rule.matchPackageNames?.includes('webpack') && rule.allowedVersions,
  );
  assert.ok(hold, 'renovate.json must hold webpack');
  assert.equal(hold.allowedVersions, '<5.114.0');
  assert.match(hold.description, /#854/);
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const [major, minor] = lock.packages['node_modules/webpack'].version.split('.').map(Number);
  assert.ok(major === 5 && minor < 114, `the lock has webpack ${major}.${minor}`);
});

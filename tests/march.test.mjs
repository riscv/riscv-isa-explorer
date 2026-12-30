/**
 * Unit tests for src/marchUtils.js — the -march generator and dependency table.
 *
 * These are pure-function tests: marchUtils imports no React and no JSON, and
 * takes the flat extension array as a parameter, so it can be exercised
 * directly with no DOM and no fixtures beyond the catalog itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  buildMarchString,
  buildCombinedCatalog,
  parseMarchString,
  SMART_DEPENDENCIES,
  INCOMPATIBLE_WITH,
  NON_MARCH_IDS,
  SHORTHAND_BUNDLES,
  absorbedByShorthand,
  DATA_PROVENANCE,
} from '../src/marchUtils.js';
import { buildIsaConfigYaml } from '../src/exportUtils.js';
import { resolveSelection } from '../src/isaGraph.js';
import { PROFILES } from '../src/profiles.js';

const here = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(join(here, '..', 'src', 'riscv_extensions.json'), 'utf8'));
const ALL = Object.values(catalog).flat();
const metadata = JSON.parse(
  readFileSync(join(here, '..', 'src', 'instruction-metadata.json'), 'utf8'),
);

const march = (ids) => buildMarchString(ids, ALL);

// ---------------------------------------------------------------------------
// Canonical generation — these encode spec §27 rules and must always hold.
// ---------------------------------------------------------------------------

test('emits canonical single-letter order, base letter not repeated', () => {
  const r = march(['RV64I', 'M', 'A', 'F', 'D', 'C']);
  assert.equal(r.march, 'rv64imafdc');
});

test('multi-letter tokens are underscore-prefixed and alphabetical', () => {
  const r = march(['RV64I', 'M', 'Zbb', 'Zba', 'Zicsr']);
  assert.equal(r.march, 'rv64im_zba_zbb_zicsr');
});

test('never emits the g shorthand', () => {
  const r = march(['RV64I', 'M', 'A', 'F', 'D', 'Zicsr', 'Zifencei']);
  assert.ok(!/(^|[^a-z])g([^a-z]|$)/.test(r.march), `g leaked into ${r.march}`);
});

test('decoder expands g, encoder round-trips to explicit tokens', () => {
  const p = parseMarchString('rv64gc', ALL);
  assert.equal(p.xlen, 64);
  assert.ok(p.gExpanded, 'g should be flagged as expanded');
  const r = march(p.resolvedIds);
  assert.ok(!r.march.includes('g'), `re-encoded string still contains g: ${r.march}`);
});

test('requires a base ISA', () => {
  const r = march(['M', 'A']);
  assert.equal(r.march, null);
  assert.match(r.warnings.join(' '), /base ISA/i);
});

test('decoder rejects a string that does not start with the base ISA', () => {
  // GCC and LLVM reject these: the first letter after rv32/rv64 must be i, e or g.
  for (const s of ['rv64mafdc', 'rv64h', 'rv32_zba', 'rv64']) {
    const p = parseMarchString(s, ALL);
    assert.deepEqual(p.resolvedIds, [], `${s} resolved ${p.resolvedIds.join(', ')}`);
    assert.match(p.warnings.join(' '), /base ISA/i, `${s} gave no base ISA warning`);
  }
  for (const s of ['rv64imafdc', 'rv32e', 'rv64gc', 'rv64i2p1_m2p0']) {
    assert.ok(parseMarchString(s, ALL).resolvedIds.length > 0, `${s} should still parse`);
  }
});

test('UI-only grouping tags are excluded, not emitted', () => {
  for (const tag of NON_MARCH_IDS) {
    const r = march(['RV64I', tag]);
    assert.ok(
      r.excluded.some((e) => e.id === tag),
      `${tag} should appear in excluded[]`,
    );
    assert.ok(!r.march.includes(tag.toLowerCase()), `${tag} leaked into ${r.march}`);
  }
});

test('architectural roots and vector umbrella names never become compiler tokens', () => {
  for (const id of ['Sm', 'Zv', 'Zve', 'Zvf', 'Zvk']) {
    const r = march(['RV64I', id]);
    assert.ok(r.excluded.some((entry) => entry.id === id), `${id} should be excluded`);
    assert.ok(!r.march.split('_').includes(id.toLowerCase()), `${id} leaked into ${r.march}`);
  }
});

test('a VLEN floor is not emitted without a vector ISA provider', () => {
  const bare = march(['RV64I', 'Zvl32b']);
  assert.equal(bare.march, 'rv64i');
  assert.ok(bare.excluded.some((entry) => entry.id === 'Zvl32b'));

  const provided = march(['RV64I', 'Zve32x', 'Zvl32b']);
  assert.match(provided.march, /_zve32x_zvl32b$/);
});

test('privileged spec version tags are excluded', () => {
  const r = march(['RV64I', 'Sm1p12']);
  assert.ok(r.excluded.some((e) => e.id === 'Sm1p12'));
});

// ---------------------------------------------------------------------------
// Dependency table integrity
// ---------------------------------------------------------------------------

test('every dependency target exists in the catalog', () => {
  const ids = new Set(ALL.map((e) => e.id));
  const missing = [];
  for (const [ext, deps] of Object.entries(SMART_DEPENDENCIES)) {
    for (const d of deps) if (!ids.has(d)) missing.push(`${ext} -> ${d}`);
  }
  assert.deepEqual(
    missing,
    [],
    `dependencies pointing at non-existent extensions:\n  ${missing.join('\n  ')}`,
  );
});

// ---------------------------------------------------------------------------
// Known defects — these are expected to FAIL until fixed.
// Each corresponds to a review finding on PR #139.
// ---------------------------------------------------------------------------

test('[defect] E-base and F are rejected as incompatible', () => {
  // INCOMPATIBLE_WITH declares RV32E/RV64E incompatible with F, but nothing
  // consults the table, so an invalid string is produced silently.
  assert.ok(INCOMPATIBLE_WITH.RV32E.includes('F'), 'table should declare the conflict');
  const r = march(['RV32E', 'F']);
  assert.ok(
    r.march === null || r.excluded.some((e) => e.id === 'F') || r.warnings.length > 0,
    `RV32E + F produced "${r.march}" with no warning or exclusion`,
  );
});

test('[defect] I and E cannot both be selected', () => {
  // buildMarchString filters only the base's own letter, so an E base with I
  // also selected yields rv32ei..., which no toolchain accepts.
  const r = march(['RV32E', 'I']);
  assert.ok(!/^rv32ei/.test(r.march ?? ''), `produced mutually exclusive base letters: ${r.march}`);
});

test('[defect] F implies Zicsr', () => {
  // F defines fcsr/frm/fflags, so it depends on Zicsr; GCC's riscv_ext_info
  // encodes the same implication. Absent here, a config with F but no Zicsr
  // resolves without complaint.
  assert.ok(SMART_DEPENDENCIES.F?.includes('Zicsr'), 'SMART_DEPENDENCIES has no F -> Zicsr entry');
});

test('decoder names the profile when given a profile name (#873)', () => {
  for (const [name, card] of [
    ['rvi20u32', 'RVI20U32'],
    ['rvi20u64', 'RVI20U64'],
    ['rva20u64', 'RVA20'],
    ['rva22s64', 'RVA22'],
    ['RVA23U64', 'RVA23'],
    ['rvb23u64', 'RVB23'],
  ]) {
    assert.ok(PROFILES[card], `${card} is not a profile card`);
    const p = parseMarchString(name, ALL);
    assert.deepEqual(p.resolvedIds, [], name);
    assert.equal(p.warnings.length, 1, name);
    assert.ok(p.warnings[0].startsWith(`"${name.toLowerCase()}" is a profile name`), p.warnings[0]);
    assert.ok(p.warnings[0].includes(`Load ${card} from the profile cards`), p.warnings[0]);
  }

  const extra = parseMarchString('rva22u64_v_zvkng', ALL);
  assert.match(extra.warnings[0], /^"rva22u64" is a profile name.*Load RVA22 .*then add v, zvkng\.$/);

  for (const s of ['rvfoo', 'rva23u', 'rva23u64zba', 'rva99u64', 'rv_v']) {
    assert.match(parseMarchString(s, ALL).warnings[0], /Could not parse XLEN/, s);
  }
});

test('decoder accepts a string pasted with its -march= flag (#907)', () => {
  for (const s of ['rv64gc_zba_zbb', 'RV32IMAC', 'rva23u64']) {
    assert.deepEqual(parseMarchString(`-march=${s}`, ALL), parseMarchString(s, ALL), s);
  }
  assert.deepEqual(
    parseMarchString('-march=rv64gc -mabi=lp64d', ALL),
    parseMarchString('rv64gc', ALL),
    'a flag after -march was read as extensions',
  );
  assert.match(parseMarchString('-march=', ALL).warnings[0], /start with "rv"/);
});

test('decoder ignores the flags after a string pasted without -march= (#907)', () => {
  for (const s of ['rv64gc', 'rv64gc_zba', 'rva23u64']) {
    assert.deepEqual(parseMarchString(`${s} -mabi=lp64d`, ALL), parseMarchString(s, ALL), s);
  }
  assert.ok(
    parseMarchString('rv64gc zba', ALL).resolvedIds.includes('Zba'),
    'an extension after a space was dropped',
  );
});

// ---------------------------------------------------------------------------
// Extension version suffix handling (RISC-V §27)
// ---------------------------------------------------------------------------

test('decoder handles extension version suffixes on base and sub-extensions (RISC-V §27)', () => {
  // Compilers (GCC, LLVM) emit and accept version numbers on extensions (e.g. rv64i2p0, rv32i2p1_m2p0, rv64i_zba1p0).
  const p1 = parseMarchString('rv64i2p0', ALL);
  assert.equal(p1.xlen, 64);
  assert.deepEqual(p1.resolvedIds, ['RV64I']);
  assert.deepEqual(p1.unknownTokens, []);
  assert.equal(p1.warnings.length, 0);

  const p2 = parseMarchString('rv32i2p1m2p0c2p0', ALL);
  assert.equal(p2.xlen, 32);
  assert.deepEqual(p2.resolvedIds, ['RV32I', 'M', 'C']);
  assert.deepEqual(p2.unknownTokens, []);

  const p3 = parseMarchString('rv64i2p1_zba1p0_zicsr2p0', ALL);
  assert.equal(p3.xlen, 64);
  assert.deepEqual(p3.resolvedIds, ['RV64I', 'Zba', 'Zicsr']);
  assert.deepEqual(p3.unknownTokens, []);

  const p4 = parseMarchString('rv64i_unknown1p0', ALL);
  assert.deepEqual(p4.resolvedIds, ['RV64I']);
  assert.deepEqual(p4.unknownTokens, ['unknown1p0']);
});

test('decoder reads a multi-letter name that directly follows the single letters (RISC-V §27)', () => {
  // The manual's own example: only multi-letter names need underscores between them.
  const p1 = parseMarchString('RV32IMACZicsr_Zifencei', ALL);
  assert.deepEqual(p1.resolvedIds, ['RV32I', 'M', 'A', 'C', 'Zicsr', 'Zifencei']);
  assert.deepEqual(p1.unknownTokens, []);

  const p2 = parseMarchString('rv64gcxtheadba', ALL);
  assert.deepEqual(p2.resolvedIds, parseMarchString('rv64gc', ALL).resolvedIds);
  assert.deepEqual(p2.unknownTokens, ['xtheadba']);

  // S and U can also be misa letters, as the riscv-config export writes them.
  const p3 = parseMarchString('RV64IMAFDCVSHUZicbom_Zicsr', ALL);
  assert.deepEqual(
    p3.resolvedIds,
    parseMarchString('rv64imafdcvh_zicbom_zicsr', ALL).resolvedIds,
  );
  assert.deepEqual(p3.unknownTokens, ['s', 'u']);

  // Without a Z name, the export puts the S name straight after them.
  const p4 = parseMarchString('RV64IMACSUSvnapot', ALL);
  assert.deepEqual(p4.resolvedIds, ['RV64I', 'M', 'A', 'C', 'Svnapot']);
  assert.deepEqual(p4.unknownTokens, ['s', 'u']);

  // Every other name reads the same with and without the underscore.
  const names = ALL.map((ext) => ext.id.toLowerCase()).filter((id) => /^[zsx][a-z]/.test(id));
  assert.ok(names.length > 100);
  for (const base of ['rv32i', 'rv64im', 'rv64gc', 'rv64i2p1m2p0']) {
    for (const name of names) {
      const { resolvedIds, unknownTokens } = parseMarchString(`${base}_${name}`, ALL);
      const joined = parseMarchString(`${base}${name}`, ALL);
      assert.deepEqual(joined.resolvedIds, resolvedIds, `${base}${name}`);
      assert.deepEqual(joined.unknownTokens, unknownTokens, `${base}${name}`);
    }
  }
});

test('decoder reads back the riscv-config ISA line', () => {
  const isaLine = (ids) =>
    buildIsaConfigYaml(ids, ALL, { format: 'riscv-config' }).yaml.match(/^ {2}ISA: (\S+)/m)[1];

  // The builder's selection S, U, Svnapot and Sv39, which has no Z name.
  assert.equal(
    isaLine(['RV64I', 'M', 'A', 'C', 'S', 'U', 'Svnapot', 'Sv39']),
    'RV64IMACSUSvnapot',
  );

  const multi = ALL.map((ext) => ext.id).filter((id) => /^[ZSX][a-z]/.test(id));
  let checked = 0;
  for (const singles of [[], ['S'], ['U'], ['S', 'U'], ['S', 'H', 'U'], ['V', 'S', 'H', 'U']]) {
    for (const id of multi) {
      const isa = isaLine(['RV64I', 'M', 'A', 'C', ...singles, id]);
      // The export leaves out the names riscv-config does not know.
      if (!isa.endsWith(id)) continue;
      checked += 1;
      const { resolvedIds, unknownTokens } = parseMarchString(isa, ALL);
      assert.ok(resolvedIds.includes(id), `${isa} lost ${id}`);
      const letters = isa.slice('RV64I'.length, -id.length).split('');
      assert.deepEqual(
        [...resolvedIds, ...unknownTokens.map((t) => t.toUpperCase())].sort(),
        ['RV64I', ...letters, id].sort(),
        isa,
      );
    }
  }
  assert.ok(checked > 300, `only ${checked} ISA lines checked`);
});

test('suffix-stripping does not resolve naming-prefix/umbrella typos (e.g. zve32, zve64)', () => {
  // zve32 and zve64 are typos for zve32x, zve64d, etc. Suffix-stripping must NOT
  // fall back to matching the umbrella/prefix tag Zve, preserving unrecognised tokens.
  const p1 = parseMarchString('rv64i_zve32', ALL);
  assert.deepEqual(p1.resolvedIds, ['RV64I']);
  assert.deepEqual(p1.unknownTokens, ['zve32']);

  const p2 = parseMarchString('rv64i_zve64', ALL);
  assert.deepEqual(p2.resolvedIds, ['RV64I']);
  assert.deepEqual(p2.unknownTokens, ['zve64']);

  // Real architectural extensions with version suffixes must still resolve
  const p3 = parseMarchString('rv64i_zve32x1p0', ALL);
  assert.deepEqual(p3.resolvedIds, ['RV64I', 'Zve32x']);
  assert.deepEqual(p3.unknownTokens, []);

  // Exact catalog names ending in digits (e.g. Sm1p11) must continue resolving directly
  const p4 = parseMarchString('rv64i_sm1p11', ALL);
  assert.deepEqual(p4.resolvedIds, ['RV64I', 'Sm1p11']);
  assert.deepEqual(p4.unknownTokens, []);
});

test('a shared member is absorbed by the widest bundle that claims it', () => {
  // Zbkb and Zknd belong to both Zkn and Zk, and Zk lists Zkn among its own
  // members, so Zk is the wider claim and has to win. This used to be decided
  // by whichever entry Object.entries reached last, which made it a property of
  // how SHORTHAND_BUNDLES happens to be declared rather than of the ISA.
  const absorbed = absorbedByShorthand(['Zk', 'Zkn', 'Zks']);
  assert.equal(absorbed.get('Zbkb'), 'Zk');
  assert.equal(absorbed.get('Zknd'), 'Zk');
  assert.equal(absorbed.get('Zkn'), 'Zk', 'Zk lists Zkn, so it absorbs it');
  assert.equal(absorbed.get('Zksed'), 'Zks', 'Zksed is claimed only by Zks');
});

test('absorption does not depend on the order SHORTHAND_BUNDLES is declared in', () => {
  // The declared order happens to put Zk last, so simply iterating the object
  // gives the right answer today and a test that only checks the outcome would
  // pass even if the rule were deleted. Feed the same bundles in a different
  // key order instead: widest-wins has to survive that, key order cannot.
  const selected = Object.keys(SHORTHAND_BUNDLES);
  const reversed = Object.fromEntries(Object.entries(SHORTHAND_BUNDLES).reverse());
  const asDeclared = absorbedByShorthand(selected);
  const asReversed = absorbedByShorthand(selected, reversed);
  assert.ok(asDeclared.size > 0, 'the fixture should absorb something');
  assert.deepEqual(
    [...asDeclared].sort(),
    [...asReversed].sort(),
    'reordering SHORTHAND_BUNDLES must not change which shorthand absorbs a member',
  );
  // and the surviving answer is the widest claimant, not merely a stable one
  for (const [member, shorthand] of asDeclared) {
    const claimants = selected.filter((s) => SHORTHAND_BUNDLES[s].includes(member));
    const widest = claimants.reduce((a, b) =>
      SHORTHAND_BUNDLES[b].length > SHORTHAND_BUNDLES[a].length ? b : a,
    );
    assert.equal(shorthand, widest, `${member} should be absorbed by ${widest}, not ${shorthand}`);
  }
});

test('nothing is absorbed without a shorthand, and the input may be empty', () => {
  assert.equal(absorbedByShorthand(['RV64I', 'Zbkb']).size, 0, 'a bare member absorbs nothing');
  assert.equal(absorbedByShorthand([]).size, 0);
  assert.equal(absorbedByShorthand(undefined).size, 0, 'must not throw on no selection');
});

test('DATA_PROVENANCE is an array of rows, because a consumer maps over it', () => {
  // WorkspacePanel renders DATA_PROVENANCE.map(...). It was briefly replaced by
  // an object of prose strings, which threw "DATA_PROVENANCE.map is not a
  // function" and unmounted the entire app the moment the builder panel opened.
  assert.ok(Array.isArray(DATA_PROVENANCE), 'a consumer calls .map on this');
  assert.ok(DATA_PROVENANCE.length > 0);
  for (const row of DATA_PROVENANCE) {
    for (const key of ['label', 'source', 'url']) {
      assert.equal(
        typeof row[key],
        'string',
        `provenance row is missing ${key}: ${JSON.stringify(row)}`,
      );
      assert.ok(row[key].length > 0, `provenance row has an empty ${key}`);
    }
  }
});

/**
 * The general form of the bug above.
 *
 * Neither build nor lint nor any unit test noticed that an exported constant
 * changed shape under a consumer that maps over it, because no test opens the
 * builder panel. Rather than add one test per constant, read the JSX for
 * `X.map(` where X is imported from marchUtils, and require X to be an array.
 */
test('every marchUtils export a component maps over is actually an array', async () => {
  const mod = await import('../src/marchUtils.js');
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const jsx = readdirSync(srcDir).filter((f) => f.endsWith('.jsx'));
  const checked = [];
  for (const file of jsx) {
    const text = readFileSync(join(srcDir, file), 'utf8');
    if (!/from '\.\/marchUtils\.js'/.test(text)) continue;
    for (const [, name] of text.matchAll(/\b([A-Z][A-Z0-9_]+)\.map\(/g)) {
      if (!(name in mod)) continue;
      checked.push(`${file}:${name}`);
      assert.ok(
        Array.isArray(mod[name]),
        `${file} calls ${name}.map(...) but marchUtils exports it as ${typeof mod[name]}`,
      );
    }
  }
  assert.ok(
    checked.length > 0,
    'this guard found nothing to check — has the import shape changed?',
  );
});

test('the combined catalog filters RV32 and RV64 instructions without losing shared mnemonics', () => {
  for (const base of ['RV32I', 'RV32E', 'RV64I', 'RV64E']) {
    const mnemonics = new Set(
      buildCombinedCatalog([base, 'C', 'Zbb'], ALL, metadata).map(({ mnemonic }) => mnemonic),
    );
    const rv32 = base.startsWith('RV32');
    assert.equal(mnemonics.has('C.JAL'), rv32, base);
    assert.equal(mnemonics.has('ZEXT.H.RV32'), rv32, `${base}: ZEXT.H.RV32`);
    assert.equal(mnemonics.has('ZEXT.H'), !rv32, `${base}: ZEXT.H`);
    for (const mnemonic of ['C.SLLI', 'C.SRLI', 'C.SRAI']) {
      assert.equal(mnemonics.has(`${mnemonic}.RV32`), rv32, `${base}: ${mnemonic}.RV32`);
      assert.equal(mnemonics.has(mnemonic), !rv32, `${base}: ${mnemonic}`);
    }
    for (const mnemonic of ['C.ADDIW', 'C.LD', 'C.SDSP', 'RORW']) {
      assert.equal(mnemonics.has(mnemonic), !rv32, `${base}: ${mnemonic}`);
    }
    for (const mnemonic of ['C.ADDI', 'RORI', 'REV8']) {
      assert.ok(mnemonics.has(mnemonic), `${base}: ${mnemonic}`);
    }
  }
});

test('RV32 and RV64 use width-specific encodings for C.SLLI, C.SRLI and C.SRAI (#872)', () => {
  const cases = [
    [
      'C.SLLI',
      '----------------0000----------10',
      '0x2',
      '0xf003',
      ['rd_rs1_n0', 'c_nzuimm6lo'],
      '0xe003',
    ],
    [
      'C.SRLI',
      '----------------100000--------01',
      '0x8001',
      '0xfc03',
      ['rd_rs1_p', 'c_nzuimm5'],
      '0xec03',
    ],
    [
      'C.SRAI',
      '----------------100001--------01',
      '0x8401',
      '0xfc03',
      ['rd_rs1_p', 'c_nzuimm5'],
      '0xec03',
    ],
  ];

  for (const ext of ['C', 'Zca', 'Zce']) {
    for (const base of ['RV32I', 'RV32E', 'RV64I', 'RV64E']) {
      const rv32 = base.startsWith('RV32');
      const byName = new Map(
        buildCombinedCatalog([base, ext], ALL, metadata).map((row) => [row.mnemonic, row]),
      );
      for (const [name, rv32Enc, match, rv32Mask, rv32Fields, rv64Mask] of cases) {
        const expected = rv32 ? `${name}.RV32` : name;
        const absent = rv32 ? name : `${name}.RV32`;
        const row = byName.get(expected);
        assert.ok(row, `${base} + ${ext} missing ${expected}`);
        assert.equal(byName.has(absent), false, `${base} + ${ext} leaked ${absent}`);
        assert.equal(row.match, match, `${base} + ${ext} ${expected} match`);
        assert.equal(row.mask, rv32 ? rv32Mask : rv64Mask, `${base} + ${ext} ${expected} mask`);
        if (rv32) {
          assert.equal(row.encoding, rv32Enc, `${base} + ${ext} ${expected} encoding`);
          assert.deepEqual(row.variable_fields, rv32Fields, `${base} + ${ext} ${expected} fields`);
        }
      }
    }
  }

  const rv32Yaml = buildIsaConfigYaml(['RV32I', 'C'], ALL, {
    includeInstructions: true,
    instructionMetadata: metadata,
  }).yaml;
  for (const [name, encoding, match, mask] of cases) {
    const entry = [
      `  - mnemonic: ${name}.RV32`,
      `    encoding: "${encoding}"`,
      `    match: "${match}"`,
      `    mask: "${mask}"`,
    ].join('\n');
    assert.ok(rv32Yaml.includes(`${entry}\n`), `RV32 YAML missing ${name}.RV32 entry`);
    assert.ok(!rv32Yaml.includes(`  - mnemonic: ${name}\n`), `RV32 YAML leaked ${name}`);
  }
});

test('the combined catalog keeps the RV32 register-pair forms under Zilsd and Zclsd', () => {
  const instructions = buildCombinedCatalog(['RV32I', 'C', 'Zilsd', 'Zclsd'], ALL, metadata);
  assert.equal(instructions.find(({ mnemonic }) => mnemonic === 'LD.RV32')?.primaryExtId, 'Zilsd');
  assert.equal(
    instructions.find(({ mnemonic }) => mnemonic === 'C.LD.RV32')?.primaryExtId,
    'Zclsd',
  );
  assert.ok(!instructions.some(({ mnemonic }) => mnemonic === 'C.LD'));

  // Tag-only RV32 extensions like Zcf do not leak onto RV64 when passed directly.
  assert.equal(
    buildCombinedCatalog(['RV64I', 'Zcf'], ALL, metadata).some((r) => r.mnemonic === 'C.FLW'),
    false,
  );
  assert.equal(
    buildCombinedCatalog(['RV32I', 'Zcf'], ALL, metadata).some((r) => r.mnemonic === 'C.FLW'),
    true,
  );
});

test('the combined catalog lists amocas.b and amocas.h only with both Zabha and Zacas', () => {
  const amocas = (ids) =>
    buildCombinedCatalog(['RV64I', 'Zaamo', ...ids], ALL, metadata)
      .map(({ mnemonic }) => mnemonic)
      .filter((mnemonic) => mnemonic.startsWith('AMOCAS'));
  assert.deepEqual(amocas(['Zabha']), []);
  assert.deepEqual(amocas(['Zacas']), ['AMOCAS.D', 'AMOCAS.Q', 'AMOCAS.W']);
  const both = ['AMOCAS.B', 'AMOCAS.D', 'AMOCAS.H', 'AMOCAS.Q', 'AMOCAS.W'];
  assert.deepEqual(amocas(['Zabha', 'Zacas']), both);
  assert.deepEqual(amocas(['Zacas', 'Zabha']), both);
});

test('the combined catalog and YAML export list what a selected sub-extension brings (#849)', () => {
  const catalogOf = (...ids) => buildCombinedCatalog(ids, ALL, metadata);
  const names = (rows) => new Set(rows.map(({ mnemonic }) => mnemonic));
  const base = names(catalogOf('RV64I'));
  assert.ok(base.has('ADDI') && base.has('LD'));
  const rv32 = names(catalogOf('RV32I'));
  assert.ok(rv32.has('ADDI') && !rv32.has('LD'));

  // Named instructions rather than totals, so a UDB or riscv-opcodes sync that
  // adds an instruction does not fail this test.
  const known = {
    Zmmul: ['MUL', 'MULH', 'MULHSU', 'MULHU', 'MULW'],
    Zaamo: ['AMOADD.W', 'AMOADD.D', 'AMOSWAP.W', 'AMOMAXU.D'],
    Zalrsc: ['LR.W', 'LR.D', 'SC.W', 'SC.D'],
    Zca: ['C.ADDI', 'C.LW', 'C.LD', 'C.ADDIW'],
    Zve64d: ['VSETVLI', 'VADD.VV', 'VLE64.V', 'VFADD.VV'],
    Zkn: ['ANDN', 'ROR', 'CLMUL', 'AES64ES', 'SHA256SUM0'],
  };
  for (const [id, expected] of Object.entries(known)) {
    const instructions = catalogOf('RV64I', id);
    const listed = names(instructions);
    for (const mnemonic of base) assert.ok(listed.has(mnemonic), `${id} keeps ${mnemonic}`);

    const fromId = names(instructions.filter((r) => r.sources.some(({ extId }) => extId === id)));
    for (const mnemonic of expected) {
      assert.ok(!base.has(mnemonic), `${mnemonic} is not in RV64I`);
      assert.ok(fromId.has(mnemonic), `${id} brings ${mnemonic}`);
    }

    // Nothing else comes with it, and nothing is listed twice.
    assert.equal(instructions.length, base.size + fromId.size, `RV64I + ${id}`);

    // Everything the extension lists is there, except its RV32-only forms.
    const { instructions: own } = ALL.find((ext) => ext.id === id);
    for (const [mnemonic, { extension: tags }] of Object.entries(own)) {
      const rv32Only = tags.every((tag) => tag.startsWith('rv32_'));
      assert.equal(fromId.has(mnemonic), !rv32Only, `${id}: ${mnemonic}`);
    }

    const { yaml } = buildIsaConfigYaml(['RV64I', id], ALL, {
      includeInstructions: true,
      instructionMetadata: metadata,
    });
    assert.ok(yaml.includes(`Catalog (${instructions.length} instructions)`), `${id}: YAML count`);
    for (const mnemonic of fromId) {
      assert.ok(yaml.includes(`  - mnemonic: ${mnemonic}\n`), `${id}: ${mnemonic} in the YAML`);
    }
  }
});

test('the combined catalog lists for Zk what its members bring, without SM3 and SM4 (#874)', () => {
  const rows = (ids) => buildCombinedCatalog(ids, ALL, metadata);
  const names = (ids) => rows(ids).map(({ mnemonic }) => mnemonic);
  for (const base of ['RV32I', 'RV64I']) {
    assert.deepEqual(names([base, 'Zk']), names([base, 'Zkn', 'Zkr', 'Zkt']), base);

    const shangmi = rows([base, 'Zk', 'Zks']).filter((r) => /^SM[34]/.test(r.mnemonic));
    assert.deepEqual(
      shangmi.map((r) => `${r.mnemonic}: ${r.sources.map((s) => s.extId).join(', ')}`),
      ['SM3P0: Zks', 'SM3P1: Zks', 'SM4ED: Zks', 'SM4KS: Zks'],
      base,
    );
  }
});

test('the combined catalog lists an instruction once with every selected source', () => {
  for (const ids of [
    ['RV64I', 'M', 'Zmmul'],
    ['RV64I', 'Zmmul', 'M'],
  ]) {
    const mul = buildCombinedCatalog(ids, ALL, metadata).filter((r) => r.mnemonic === 'MUL');
    assert.equal(mul.length, 1);
    assert.deepEqual(
      mul[0].sources.map(({ extId }) => extId),
      ['M', 'Zmmul'],
    );
  }
});

test('the combined catalog lists flh, fsh and the moves with Zfbfmin, Zfhmin or both (#875)', () => {
  const half = (ids) =>
    buildCombinedCatalog(ids, ALL, metadata)
      .filter(({ mnemonic }) =>
        /^(FLH|FSH|FMV\.(H\.X|X\.H)|FCVT\..*BF16.*|FCVT\.(S\.H|H\.S))$/.test(mnemonic),
      )
      .map(({ mnemonic, sources }) => `${mnemonic}: ${sources.map((s) => s.extId).join(', ')}`);
  const shared = (from) => ['FLH', 'FMV.H.X', 'FMV.X.H', 'FSH'].map((m) => `${m}: ${from}`);
  const bf16 = ['FCVT.BF16.S: Zfbfmin', 'FCVT.S.BF16: Zfbfmin'];
  const binary16 = ['FCVT.H.S: Zfhmin', 'FCVT.S.H: Zfhmin'];
  for (const base of ['RV32I', 'RV64I']) {
    const listed = (...ids) => half([base, 'F', ...ids]).sort();
    assert.deepEqual(listed('Zfbfmin'), [...bf16, ...shared('Zfbfmin')].sort(), base);
    assert.deepEqual(listed('Zfhmin'), [...binary16, ...shared('Zfhmin')].sort(), base);
    const both = [...bf16, ...binary16, ...shared('Zfhmin, Zfbfmin')].sort();
    assert.deepEqual(listed('Zfbfmin', 'Zfhmin'), both, base);
    assert.deepEqual(listed('Zfhmin', 'Zfbfmin'), both, `${base}, other order`);
  }
});

test('a base ISA alone does not list the Zicsr instructions nested in it', () => {
  const csr = (ids) =>
    buildCombinedCatalog(ids, ALL, metadata).filter((r) => r.mnemonic.startsWith('CSRR'));
  for (const base of ['RV32I', 'RV32E', 'RV64I', 'RV64E']) {
    assert.equal(csr([base]).length, 0, base);
    assert.equal(csr([base, 'Zicsr']).length, 6, `${base} + Zicsr`);
  }
});

test('the combined catalog lists hinval.vvma and hinval.gvma only with both H and Svinval', () => {
  const privileged = (ids) =>
    buildCombinedCatalog(['RV64I', 'S', ...ids], ALL, metadata)
      .filter(({ mnemonic }) => /^(HINVAL|HFENCE|SINVAL)/.test(mnemonic))
      .map(({ mnemonic, sources }) => `${mnemonic}: ${sources.map((s) => s.extId).join(', ')}`);
  const hfence = ['HFENCE.GVMA: H', 'HFENCE.VVMA: H'];
  assert.deepEqual(privileged(['H']), hfence);
  assert.deepEqual(privileged(['Svinval']), ['SINVAL.VMA: Svinval']);
  for (const ids of [
    ['H', 'Svinval'],
    ['Svinval', 'H'],
  ]) {
    assert.deepEqual(privileged(ids), [
      ...hfence,
      'HINVAL.GVMA: H, Svinval',
      'HINVAL.VVMA: H, Svinval',
      'SINVAL.VMA: Svinval',
    ]);
  }
});

test('the combined catalog gates C.NTL.*, C.SSPUSH/C.SSPOPCHK, and FCVT.H.Q/FCVT.Q.H on both extensions (#871)', () => {
  const matching = (ids, pattern) =>
    buildCombinedCatalog(resolveSelection({ selected: ['RV64I', ...ids], base: 'RV64I' }).resolved, ALL, metadata)
      .map(({ mnemonic }) => mnemonic)
      .filter((mnemonic) => pattern.test(mnemonic));

  const ntl = ['NTL.ALL', 'NTL.P1', 'NTL.PALL', 'NTL.S1'];
  const cntl = ['C.NTL.ALL', 'C.NTL.P1', 'C.NTL.PALL', 'C.NTL.S1'];
  assert.deepEqual(matching(['Zihintntl'], /^(C\.)?NTL\./), ntl);
  assert.deepEqual(matching(['Zca', 'Zihintntl'], /^(C\.)?NTL\./), [...cntl, ...ntl]);
  assert.deepEqual(matching(['C', 'Zihintntl'], /^(C\.)?NTL\./), [...cntl, ...ntl]);

  const ss = ['SSPOPCHK', 'SSPUSH'];
  const css = ['C.SSPOPCHK', 'C.SSPUSH'];
  assert.deepEqual(matching(['Zicfiss'], /^(C\.)?SS(PUSH|POPCHK)$/), ss);
  assert.deepEqual(matching(['Zcmop', 'Zicfiss'], /^(C\.)?SS(PUSH|POPCHK)$/), [...css, ...ss]);

  assert.deepEqual(matching(['Zfhmin'], /^FCVT\.(H\.Q|Q\.H)$/), []);
  assert.deepEqual(matching(['Q', 'Zfhmin'], /^FCVT\.(H\.Q|Q\.H)$/), ['FCVT.H.Q', 'FCVT.Q.H']);
  assert.deepEqual(matching(['Q', 'Zfh'], /^FCVT\.(H\.Q|Q\.H)$/), ['FCVT.H.Q', 'FCVT.Q.H']);
});

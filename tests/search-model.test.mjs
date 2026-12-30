import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EMPTY_MATCH_SET,
  buildSearchIndex,
  hasVisibleMatch,
  instructionMatchesQuery,
  pickSearchTarget,
  searchMatchIds,
} from '../src/searchModel.js';
import { RV64_FORM_TEXT, instructionName } from '../src/instructionMetadata.js';

const ext = (id, fields = {}) => ({ id, name: `${id} extension`, instructions: {}, ...fields });
const insn = (match, extra = {}) => ({
  encoding: '0000000----------000-----0110011',
  variable_fields: ['rd', 'rs1', 'rs2'],
  extension: ['rv_test'],
  match,
  mask: '0xfe00707f',
  ...extra,
});

const nothingDimmed = () => false;
const dimming = (...ids) => {
  const dimmed = new Set(ids);
  return (id) => dimmed.has(id);
};

function pick(extensions, searchQuery, options = {}) {
  const instructionMetadata = options.instructionMetadata ?? {};
  return pickSearchTarget({
    searchQuery,
    extensions,
    searchIndex: buildSearchIndex(extensions, instructionMetadata),
    instructionMetadata,
    selectedExt: options.selectedExt ?? null,
    isDimmed: options.isDimmed ?? nothingDimmed,
  });
}

test('an empty query matches nothing', () => {
  const extensions = [ext('Zfoo', { instructions: { FOO: insn('0x33') } })];
  const index = buildSearchIndex(extensions, {});
  for (const q of ['', '   ']) {
    assert.equal(searchMatchIds(q, index), EMPTY_MATCH_SET);
    assert.equal(searchMatchIds(q, index).size, 0);
    assert.equal(
      hasVisibleMatch(q, extensions, index, () => true),
      true,
    );
    assert.equal(instructionMatchesQuery('FOO', extensions[0].instructions.FOO, q), false);
  }
});

test('a tile matches if the query is a substring of its index', () => {
  const extensions = [
    ext('Zfoo', {
      name: 'Foo Ops',
      short: 'Fo',
      long_name: 'Bounded-Latency Gadgets',
      desc: 'Describes foo.',
      use: 'Used for widgets.',
      csrs: { fooctl: { desc: 'Foo control register' } },
      instructions: { 'FOO.W': insn('0x1234') },
    }),
    ext('Zbar'),
  ];
  const instructionMetadata = {
    'foo.w': { long_name: 'Foo Word', description: 'Performs a quux operation.' },
  };
  const index = buildSearchIndex(extensions, instructionMetadata);
  for (const q of [
    'zfoo',
    'FOO OPS',
    'bounded-latency gadgets',
    'describes',
    'widgets',
    'fooctl',
    'control register',
    'foo.w',
    '0000000---',
    '0x1234',
    '0xfe00707f',
    'rs2',
    'rv_test',
    'foo word',
    'quux',
  ]) {
    assert.deepEqual([...searchMatchIds(q, index)], ['Zfoo'], q);
  }
  assert.equal(index.get('Zfoo'), index.get('Zfoo').toLowerCase());
  assert.deepEqual([...searchMatchIds('z', index)].sort(), ['Zbar', 'Zfoo']);
  assert.deepEqual([...searchMatchIds('  ZBAR  ', index)], ['Zbar']);
  assert.equal(
    instructionMatchesQuery('FOO.W', extensions[0].instructions['FOO.W'], '  foo.w  '),
    true,
  );
  assert.equal(searchMatchIds('0x00001234', index).size, 0);
});

test('no results found shows when no visible extension matches', () => {
  const extensions = [ext('Zfoo', { desc: 'unique word' }), ext('Zbar')];
  const index = buildSearchIndex(extensions, {});
  assert.equal(hasVisibleMatch('unique', extensions, index, nothingDimmed), true);
  assert.equal(hasVisibleMatch('unique', extensions, index, dimming('Zfoo')), false);
  assert.equal(hasVisibleMatch('nomatch', extensions, index, nothingDimmed), false);
});

test('clearing the query keeps the current selection', () => {
  const extensions = [ext('Zfoo')];
  for (const q of ['', '  ']) {
    assert.equal(pick(extensions, q, { selectedExt: extensions[0] }), null);
  }
});

test('candidates are the catalogue and sandbox extensions, minus dimmed ones', () => {
  const sandbox = ext('Xext1', { instructions: { XQWOP: insn('0x0000000b') } });
  const extensions = [ext('Zfoo'), sandbox];
  assert.equal(pick(extensions, 'xext1').ext, sandbox);
  assert.equal(pick(extensions, 'xqwop').ext, sandbox);
  assert.equal(pick(extensions, 'xext1', { isDimmed: dimming('Xext1') }).ext, null);
  assert.equal(pick([ext('Zfoo')], 'xqwop').ext, null);
});

test('the selected extension is checked first for the mnemonic, CSR and name rules', () => {
  const first = ext('Zaaa', {
    name: 'Shared Name',
    csrs: { sharedcsr: {} },
    instructions: { SHARED: insn('0x1') },
  });
  const second = ext('Zbbb', {
    name: 'Shared Name',
    csrs: { sharedcsr: {} },
    instructions: { SHARED: insn('0x2') },
  });
  const extensions = [first, second];
  for (const q of ['shared', 'sharedcsr', 'shared name']) {
    assert.equal(pick(extensions, q).ext, first, q);
    assert.equal(pick(extensions, q, { selectedExt: second }).ext, second, q);
    assert.equal(
      pick(extensions, q, { selectedExt: second, isDimmed: dimming('Zbbb') }).ext,
      first,
      q,
    );
  }
  const deep = [ext('Zaaa', { desc: 'deep word' }), ext('Zbbb', { desc: 'deep word' })];
  assert.equal(pick(deep, 'deep', { selectedExt: deep[1] }).ext, deep[0]);
});

test('an exact extension id wins first', () => {
  const owner = ext('Zfoo');
  const extensions = [
    ext('Zbar', { name: 'zfoo helper', instructions: { ZFOO: insn('0x1') } }),
    owner,
  ];
  const result = pick(extensions, 'ZFOO', { selectedExt: extensions[0] });
  assert.equal(result.ext, owner);
  assert.equal(result.csrName, null);
});

test('then an exact instruction mnemonic, which also opens that instruction', () => {
  const details = insn('0x33');
  const owner = ext('Zbar', { instructions: { ADDX: insn('0x1'), ADD: details } });
  const extensions = [ext('Zfoo', { name: 'add things' }), owner];
  const result = pick(extensions, 'Add');
  assert.equal(result.ext, owner);
  assert.equal(result.mnemonic, 'ADD');
  assert.equal(result.details, details);
  assert.equal(result.csrName, null);
});

test('then an exact CSR name, which also opens that register', () => {
  const owner = ext('Zbar', { csrs: { fooctl: { desc: 'Control' } } });
  const extensions = [ext('Zfoo', { name: 'fooctl helper' }), owner];
  const result = pick(extensions, 'FOOCTL');
  assert.equal(result.ext, owner);
  assert.equal(result.csrName, 'fooctl');
  const withProse = pick(
    [ext('Zbar', { csrs: { fooctl: {} }, instructions: { WAIT: insn('0x1') } })],
    'fooctl',
    { instructionMetadata: { wait: { description: 'Reads fooctl.' } } },
  );
  assert.equal(withProse.csrName, 'fooctl');
  assert.equal(withProse.mnemonic, null);
  assert.deepEqual(withProse.hits, []);
});

test('then a substring of the name or short name', () => {
  const byName = ext('Zbbb', { name: 'Vector Things' });
  const byShort = ext('Zccc', { name: 'Other', short: 'Counters' });
  const extensions = [ext('Zaaa', { desc: 'vector and counters' }), byName, byShort];
  assert.equal(pick(extensions, 'vector').ext, byName);
  assert.equal(pick(extensions, 'counter').ext, byShort);
});

test('last, a substring of the full index, in catalogue order', () => {
  const extensions = [
    ext('Zaaa'),
    ext('Zbbb', { desc: 'deep word' }),
    ext('Zccc', { desc: 'deep word' }),
  ];
  assert.equal(pick(extensions, 'deep').ext, extensions[1]);
  assert.equal(pick(extensions, 'deep', { isDimmed: dimming('Zbbb') }).ext, extensions[2]);
  const none = pick(extensions, 'nomatch');
  assert.deepEqual(
    { ext: none.ext, mnemonic: none.mnemonic, details: none.details, hits: none.hits },
    { ext: null, mnemonic: null, details: null, hits: [] },
  );
});

test('inside the chosen extension, a hit list of matching instructions is built', () => {
  const instructions = { ADDI: insn('0x13'), ADD: insn('0x33'), SUB: insn('0x40000033') };
  const target = ext('Zfoo', { instructions });
  const exact = pick([target], 'add');
  assert.equal(exact.mnemonic, 'ADD');
  assert.deepEqual(exact.hits, ['ADD', 'ADDI']);
  const byId = pick([target], 'zfoo');
  assert.deepEqual(byId.hits, []);
  assert.equal(byId.mnemonic, null);
  const byEncoding = pick([target], '33');
  assert.deepEqual(byEncoding.hits, ['ADD', 'SUB']);
  assert.equal(byEncoding.mnemonic, 'ADD');
  assert.equal(byEncoding.details, instructions.ADD);
  const byProse = pick([target], 'subtract', {
    instructionMetadata: { sub: { long_name: 'Subtract' } },
  });
  assert.deepEqual(byProse.hits, ['SUB']);
  assert.equal(byProse.mnemonic, 'SUB');
  const exactId = pick([ext('A', { instructions: { AMOADD: insn('0x1') } })], 'a');
  assert.equal(exactId.mnemonic, null);
  assert.deepEqual(exactId.hits, []);
});

test('an exact mnemonic match leads the hit list so the counter starts on the opened instruction', () => {
  // C.ADDIW is listed before C.ADDI and also contains "c.addi" (#749).
  const instructions = {
    'C.ADDIW': insn('0x2001'),
    'C.ADDI': insn('0x1'),
    'C.ADDI16SP': insn('0x6101'),
  };
  const result = pick([ext('C', { instructions })], 'c.addi');
  assert.equal(result.mnemonic, 'C.ADDI');
  assert.deepEqual(result.hits, ['C.ADDI', 'C.ADDIW', 'C.ADDI16SP']);
  assert.equal(result.hits[0], result.mnemonic);
});

test('RV32 width rows match their base metadata in search without leaking RV64-only text (#919)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const catalog = JSON.parse(
    readFileSync(join(here, '..', 'src', 'riscv_extensions.json'), 'utf8'),
  );
  const metadata = JSON.parse(
    readFileSync(join(here, '..', 'src', 'instruction-metadata.json'), 'utf8'),
  );
  const catalogExts = Object.values(catalog).flat();
  const fullIndex = buildSearchIndex(catalogExts, metadata);

  // Zilsd's LD.RV32 matches "load doubleword"; Zclsd must not match via RV64-only C.LDSP text.
  const doublewordHits = searchMatchIds('load doubleword', fullIndex);
  assert.equal(doublewordHits.has('Zilsd'), true);
  assert.equal(doublewordHits.has('Zclsd'), false);

  const zilsd = catalogExts.find((e) => e.id === 'Zilsd');
  const zilsdHit = pick([zilsd], 'load doubleword', { instructionMetadata: metadata });
  assert.equal(zilsdHit.ext, zilsd);
  assert.equal(zilsdHit.mnemonic, 'LD.RV32');
  assert.deepEqual(zilsdHit.hits, ['LD.RV32']);
  assert.equal(pick([zilsd], 'for rv64', { instructionMetadata: metadata }).ext, null);
  assert.equal(pick([zilsd], 'extensions.zilsd', { instructionMetadata: metadata }).ext, null);

  const zclsd = catalogExts.find((e) => e.id === 'Zclsd');
  assert.equal(
    pick([zclsd], 'load double', { instructionMetadata: metadata }).mnemonic,
    'C.LD.RV32',
  );
  for (const rv64Query of [
    'from stack pointer',
    'to stack',
    'RV64C/RV128C',
    'register xs2 to memory',
  ]) {
    assert.equal(pick([zclsd], rv64Query, { instructionMetadata: metadata }).ext, null, rv64Query);
  }

  const rv32Rows = catalogExts.flatMap((entry) =>
    Object.entries(entry.instructions ?? {})
      .filter(([mnemonic]) => /\.rv32$/i.test(mnemonic))
      .map(([mnemonic, details]) => ({ extId: entry.id, mnemonic, details })),
  );
  const uniqueRows = new Set(rv32Rows.map((row) => row.mnemonic));
  assert.ok(uniqueRows.size >= 11, `expected at least 11 .RV32 rows, found ${uniqueRows.size}`);

  for (const { extId, mnemonic, details } of rv32Rows) {
    const base = mnemonic.toLowerCase().replace(/\.rv32$/, '');
    const record = metadata[base];
    assert.ok(record?.long_name, `${extId} ${mnemonic}: missing base metadata`);
    const single = ext(extId, { instructions: { [mnemonic]: details } });
    const singleIndex = buildSearchIndex([single], metadata);

    if (RV64_FORM_TEXT[mnemonic.toLowerCase()]) {
      assert.equal(searchMatchIds(record.long_name, singleIndex).size, 0, `${extId} ${mnemonic}`);
      assert.equal(
        pick([single], record.long_name, { instructionMetadata: metadata }).ext,
        null,
        `${extId} ${mnemonic}`,
      );
      continue;
    }

    const expectedName = instructionName(record.long_name, mnemonic);
    assert.deepEqual(
      [...searchMatchIds(expectedName, singleIndex)],
      [extId],
      `${extId} ${mnemonic}`,
    );
    const result = pick([single], expectedName, { instructionMetadata: metadata });
    assert.equal(result.ext, single, `${extId} ${mnemonic}`);
    assert.equal(result.mnemonic, mnemonic, `${extId} ${mnemonic}`);
    assert.deepEqual(result.hits, [mnemonic], `${extId} ${mnemonic}`);

    if (mnemonic === 'REV8.RV32') {
      assert.equal(searchMatchIds('rv64 encoding', singleIndex).size, 0);
      assert.equal(pick([single], 'rv64 encoding', { instructionMetadata: metadata }).ext, null);
    }
    if (record.description.includes('For RV32')) {
      assert.equal(searchMatchIds('for rv64', singleIndex).size, 0, `${extId} ${mnemonic}`);
      assert.deepEqual(
        [...searchMatchIds('for rv32', singleIndex)],
        [extId],
        `${extId} ${mnemonic}`,
      );
    }
  }

  // C lists C.SLLI.RV32/C.SRAI.RV32/C.SRLI.RV32 before C.SLLI/C.SRAI/C.SRLI;
  // general queries must still open the plain instruction ahead of the .RV32 row.
  const cExt = catalogExts.find((e) => e.id === 'C');
  for (const q of ['arithmetical', 'shift right arithmetical immediate']) {
    const hit = pick(catalogExts, q, { instructionMetadata: metadata });
    assert.equal(hit.ext, cExt, q);
    assert.equal(hit.mnemonic, 'C.SRAI', q);
    assert.deepEqual(hit.hits, ['C.SRAI', 'C.SRAI.RV32'], q);
  }
  const exactRv32 = pick(catalogExts, 'c.srai.rv32', { instructionMetadata: metadata });
  assert.equal(exactRv32.ext, cExt);
  assert.equal(exactRv32.mnemonic, 'C.SRAI.RV32');
  assert.deepEqual(exactRv32.hits, ['C.SRAI.RV32']);
  const cShiftLeft = pick([cExt], 'c.slli expands', { instructionMetadata: metadata });
  assert.equal(cShiftLeft.mnemonic, 'C.SLLI');
  assert.deepEqual(cShiftLeft.hits, ['C.SLLI', 'C.SLLI.RV32']);
});

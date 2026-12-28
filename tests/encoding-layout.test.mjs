import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encodingFieldsFor, encodingLayout } from '../src/encodingLayout.js';
import { encodingBitDiff } from '../src/compareModel.js';

const catalogue = JSON.parse(
  fs.readFileSync(new URL('../src/riscv_extensions.json', import.meta.url)),
);
const extensions = Object.values(catalogue).flat().filter(Boolean);
const cExtension = extensions.find((extension) => extension.id === 'C');
const instruction = (name) => cExtension.instructions[name];

test('compressed encodings use a 16-bit axis, op on bits 1..0, and preserve comparison offsets', () => {
  const addi = instruction('C.ADDI');
  const layout = encodingLayout(addi.encoding);
  assert.equal(layout.width, 16);
  assert.equal(layout.offset, 16);
  assert.equal(layout.fields.length, 16);
  assert.equal(layout.fields[0].name, 'fixed');
  assert.equal(layout.fields[14].name, 'op');
  assert.equal(layout.fields[15].name, 'op');

  const diff = encodingBitDiff([addi.encoding, instruction('C.ADDIW').encoding]);
  assert.deepEqual(
    diff.slice(layout.offset).flatMap((differs, index) => (differs ? [15 - index] : [])),
    [13],
  );
});

test('the catalogue is 16 bits exactly when match bits 1:0 are not 11', () => {
  for (const extension of extensions) {
    for (const [name, item] of Object.entries(extension.instructions || {})) {
      const width = encodingLayout(item.encoding)?.width;
      const expected = (Number.parseInt(item.match, 16) & 3) !== 3 ? 16 : 32;
      assert.equal(width, expected, `${extension.id} ${name}`);
    }
  }
});

test('32-bit encodings retain the original R-type grouping', () => {
  const layout = encodingLayout('0000000----------000-----0110011');
  assert.equal(layout.width, 32);
  assert.equal(layout.offset, 0);
  assert.deepEqual(
    layout.legend.map((field) => field.name),
    ['funct7', 'rs2', 'rs1', 'funct3', 'rd', 'opcode'],
  );
});

test('compressed encodings use UDB field names and group split bit ranges', () => {
  const layout = encodingLayout('----------------000-----------10', [
    { name: 'shamt', location: '12|6-2' },
    { name: 'xd', location: '11-7' },
  ]);
  assert.equal(layout.width, 16);
  // Bit 12 (index 3) and bits 6-2 (indices 9-13) belong to shamt with the same class.
  const bit12 = layout.fields[15 - 12];
  const bit6 = layout.fields[15 - 6];
  const bit2 = layout.fields[15 - 2];
  assert.equal(bit12.name, 'shamt');
  assert.equal(bit6.name, 'shamt');
  assert.equal(bit2.name, 'shamt');
  assert.equal(bit12.cls, bit6.cls);
  assert.equal(bit6.cls, bit2.cls);

  // Bits 11-7 (indices 4-8) belong to xd with a distinct class.
  const bit11 = layout.fields[15 - 11];
  assert.equal(bit11.name, 'xd');
  assert.notEqual(bit11.cls, bit12.cls);

  // Legend labels the split field with its bit positions in text.
  assert.ok(
    layout.legend.some((f) => f.name === 'shamt (12|6-2)' && f.cls === bit12.cls),
    `expected split shamt label in legend: ${JSON.stringify(layout.legend)}`,
  );
});

test('RV32 compressed shift encodings label xd and 5-bit shamt on bits 6:2 only (#872)', () => {
  const metadata = JSON.parse(
    fs.readFileSync(new URL('../src/instruction-metadata.json', import.meta.url), 'utf8'),
  );
  const cases = [
    ['C.SLLI.RV32', [11, 7]],
    ['C.SRLI.RV32', [9, 7]],
    ['C.SRAI.RV32', [9, 7]],
  ];
  for (const [mnemonic, [regHi, regLo]] of cases) {
    const item = instruction(mnemonic);
    const layout = encodingLayout(item.encoding, encodingFieldsFor(mnemonic, metadata));
    assert.equal(layout.width, 16, mnemonic);
    assert.deepEqual(
      layout.legend.map((f) => f.name),
      ['fixed', 'xd', 'shamt', 'op'],
      mnemonic,
    );
    assert.equal(layout.fields[15 - 12].name, 'fixed', `${mnemonic} bit 12 must stay fixed`);
    for (let b = regLo; b <= regHi; b += 1) {
      assert.equal(layout.fields[15 - b].name, 'xd', `${mnemonic} bit ${b}`);
    }
    for (let b = 2; b <= 6; b += 1) {
      assert.equal(layout.fields[15 - b].name, 'shamt', `${mnemonic} bit ${b}`);
    }
  }
});

test('every instruction with encoding_fields covers exactly its variable bits with no overlaps', () => {
  const metadata = JSON.parse(
    fs.readFileSync(new URL('../src/instruction-metadata.json', import.meta.url), 'utf8'),
  );
  const instrDict = JSON.parse(
    fs.readFileSync(new URL('../src/instr_dict.json', import.meta.url), 'utf8'),
  );
  for (const [name, entry] of Object.entries(metadata)) {
    if (!entry.encoding_fields) continue;
    const dictKey = name.replace(/\./g, '_');
    const dictEntry = instrDict[dictKey];
    assert.ok(dictEntry, `missing instr_dict.json entry for ${name}`);
    const bits = dictEntry.encoding.slice(16);
    const expectedVarBits = new Set();
    for (let i = 0; i < 16; i += 1) {
      if (bits[i] === '-') expectedVarBits.add(15 - i);
    }
    const covered = new Set();
    for (const field of entry.encoding_fields) {
      for (const part of field.location.split('|')) {
        const [hiStr, loStr] = part.split('-');
        const hi = Number(hiStr);
        const lo = loStr === undefined ? hi : Number(loStr);
        for (let b = Math.min(hi, lo); b <= Math.max(hi, lo); b += 1) {
          assert.ok(!covered.has(b), `${name}: bit ${b} covered by multiple fields`);
          assert.ok(expectedVarBits.has(b), `${name}: bit ${b} is not a variable '-' bit`);
          covered.add(b);
        }
      }
    }
    assert.deepEqual(
      [...covered].sort((a, b) => a - b),
      [...expectedVarBits].sort((a, b) => a - b),
      `${name}: encoding_fields must cover all variable bits`,
    );
  }
});

/**
 * src/encodingLayout.js: the bits EncodingDiagram draws and their fields. A
 * compressed instruction is stored left-padded to 32 characters and must be
 * drawn as 16 bits with compressed fields, not as an R-type word (#746).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encodingLayout } from '../src/encodingLayout.js';
import { encodingBitDiff } from '../src/compareModel.js';

const catalogue = JSON.parse(
  fs.readFileSync(new URL('../src/riscv_extensions.json', import.meta.url)),
);
const C = Object.values(catalogue)
  .flat()
  .find((e) => e && e.id === 'C');

const ALL = Object.values(catalogue).flat().filter(Boolean);
const insn = (mnemonic) => C.instructions[mnemonic];
const layoutOf = (mnemonic) =>
  encodingLayout(insn(mnemonic).encoding, insn(mnemonic).variable_fields);
// The field names from inst[15] down to inst[0], one per run of equal names.
const runs = (layout) =>
  layout.fields
    .map((f, i) => ({ name: f.name, hi: 15 - i }))
    .reduce((acc, { name, hi }) => {
      const last = acc[acc.length - 1];
      if (last && last.name === name) last.lo = hi;
      else acc.push({ name, hi, lo: hi });
      return acc;
    }, [])
    .map(({ name, hi, lo }) => `${name} ${hi}:${lo}`);

test('C.ADDI is drawn as 16 bits in the CI format', () => {
  const layout = layoutOf('C.ADDI');
  assert.equal(layout.width, 16);
  assert.equal(layout.offset, 16);
  assert.equal(layout.bits, '000-----------01');
  assert.equal(layout.format, 'CI');
  assert.deepEqual(runs(layout), ['funct3 15:13', 'imm 12:12', 'rd/rs1 11:7', 'imm 6:2', 'op 1:0']);
  assert.deepEqual(
    layout.legend.map((f) => f.name),
    ['funct3', 'imm', 'rd/rs1', 'op'],
  );
});

test('C.ADD is CR: a 4-bit funct4 at 15..12', () => {
  const layout = layoutOf('C.ADD');
  assert.equal(layout.format, 'CR');
  assert.deepEqual(runs(layout), ['funct4 15:12', 'rd/rs1 11:7', 'rs2 6:2', 'op 1:0']);
});

test('C.ADDW is CA: funct6 at 15..10 and funct2 at 6..5', () => {
  const layout = layoutOf('C.ADDW');
  assert.equal(layout.bits, '100111---01---01');
  assert.equal(layout.format, 'CA');
  assert.deepEqual(runs(layout), [
    'funct6 15:10',
    "rd'/rs1' 9:7",
    'funct2 6:5',
    "rs2' 4:2",
    'op 1:0',
  ]);
});

test('each other Zca format names its own fields', () => {
  const cases = {
    'C.SWSP': ['CSS', ['funct3 15:13', 'imm 12:7', 'rs2 6:2', 'op 1:0']],
    'C.ADDI4SPN': ['CIW', ['funct3 15:13', 'imm 12:5', "rd' 4:2", 'op 1:0']],
    'C.LW': ['CL', ['funct3 15:13', 'imm 12:10', "rs1' 9:7", 'imm 6:5', "rd' 4:2", 'op 1:0']],
    'C.SW': ['CS', ['funct3 15:13', 'imm 12:10', "rs1' 9:7", 'imm 6:5', "rs2' 4:2", 'op 1:0']],
    'C.BEQZ': ['CB', ['funct3 15:13', 'offset 12:10', "rs1' 9:7", 'offset 6:2', 'op 1:0']],
    'C.ANDI': [
      'CB-funct2',
      ['funct3 15:13', 'imm 12:12', 'funct2 11:10', "rd'/rs1' 9:7", 'imm 6:2', 'op 1:0'],
    ],
    'C.J': ['CJ', ['funct3 15:13', 'jump target 12:2', 'op 1:0']],
  };
  for (const [mnemonic, [format, fields]] of Object.entries(cases)) {
    const layout = layoutOf(mnemonic);
    assert.equal(layout.format, format, mnemonic);
    assert.deepEqual(runs(layout), fields, mnemonic);
  }
});

test('a format the variable fields do not single out is labelled generically', () => {
  // C.EBREAK has no variable fields, so nothing names its format.
  const layout = layoutOf('C.EBREAK');
  assert.equal(layout.format, null);
  assert.deepEqual(runs(layout), ['fixed 15:2', 'op 1:0']);
  // Without its variable fields, C.ADDI is generic too.
  const bare = encodingLayout(insn('C.ADDI').encoding);
  assert.equal(bare.format, null);
  assert.deepEqual(runs(bare), ['fixed 15:13', 'operand 12:2', 'op 1:0']);
});

test('across the catalogue, an instruction is 16 bits exactly when match & 3 is not 3', () => {
  let compressed = 0;
  for (const ext of ALL) {
    for (const [mnemonic, it] of Object.entries(ext.instructions || {})) {
      const layout = encodingLayout(it.encoding, it.variable_fields);
      const want = (Number(it.match) & 3) !== 3 ? 16 : 32;
      assert.equal(layout.width, want, `${ext.id} ${mnemonic}`);
      if (want === 16) compressed++;
    }
  }
  assert.ok(compressed > 0, 'the catalogue has compressed instructions');
});

test('no compressed opcode field ever covers a variable bit', () => {
  const opcode = /^(funct\d|op)$/;
  for (const ext of ALL) {
    for (const [mnemonic, it] of Object.entries(ext.instructions || {})) {
      const layout = encodingLayout(it.encoding, it.variable_fields);
      if (layout.width !== 16) continue;
      layout.fields.forEach((field, i) => {
        if (opcode.test(field.name)) {
          assert.notEqual(layout.bits[i], '-', `${ext.id} ${mnemonic} bit ${15 - i}`);
        }
      });
    }
  }
});

test('a 32-bit instruction keeps the R-type layout', () => {
  const layout = encodingLayout('0000000----------000-----0110011');
  assert.equal(layout.width, 32);
  assert.equal(layout.offset, 0);
  assert.equal(layout.fields.length, 32);
  assert.deepEqual(
    layout.legend.map((f) => f.name),
    ['funct7', 'rs2', 'rs1', 'funct3', 'rd', 'opcode'],
  );
  assert.equal(layout.fields[0].name, 'funct7');
  assert.equal(layout.fields[31].name, 'opcode');
  // An all-variable upper half with 11 in the low bits is still a 32-bit word.
  assert.equal(encodingLayout('-------------------------0110011').width, 32);
});

test('an encoding that is not 32 characters has no layout', () => {
  assert.equal(encodingLayout('0101'), null);
  assert.equal(encodingLayout(undefined), null);
});

test('the comparison diff mask lines up with the 16 drawn bits through the offset', () => {
  const addi = layoutOf('C.ADDI');
  const diff = encodingBitDiff([
    C.instructions['C.ADDI'].encoding,
    C.instructions['C.ADDIW'].encoding,
  ]);
  const drawn = diff.slice(addi.offset);
  assert.equal(drawn.length, addi.width);
  // C.ADDI is 000 and C.ADDIW 001 at inst[15:13]: only bit 13 differs.
  assert.deepEqual(
    drawn.map((d, i) => (d ? addi.width - 1 - i : null)).filter((b) => b !== null),
    [13],
  );
});

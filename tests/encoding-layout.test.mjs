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
const names = (layout) => layout.fields.map((f) => f.name);

test('C.ADDI is drawn as 16 bits with the fields every compressed format shares', () => {
  const layout = encodingLayout(C.instructions['C.ADDI'].encoding);
  assert.equal(layout.width, 16);
  assert.equal(layout.offset, 16);
  assert.equal(layout.bits, '000-----------01');
  assert.deepEqual(names(layout).slice(0, 3), ['funct3', 'funct3', 'funct3'], 'inst[15:13]');
  assert.deepEqual(names(layout).slice(14), ['op', 'op'], 'inst[1:0]');
  assert.deepEqual(
    layout.legend.map((f) => f.name),
    ['funct3', 'op'],
  );
});

test('a fixed bit inside inst[12:2] reads fixed, a variable one operand', () => {
  // C.ADDW is CA format: funct6 100111 at 15..10, funct2 01 at 6..5.
  const layout = encodingLayout(C.instructions['C.ADDW'].encoding);
  assert.equal(layout.bits, '100111---01---01');
  assert.deepEqual(names(layout), [
    ...['funct3', 'funct3', 'funct3'],
    ...['fixed', 'fixed', 'fixed', 'operand', 'operand', 'operand'],
    ...['fixed', 'fixed', 'operand', 'operand', 'operand'],
    ...['op', 'op'],
  ]);
  assert.deepEqual(
    layout.legend.map((f) => f.name),
    ['funct3', 'fixed', 'op'],
  );
});

test('every compressed instruction in the catalogue is drawn as 16 bits', () => {
  for (const [mnemonic, insn] of Object.entries(C.instructions)) {
    assert.equal(encodingLayout(insn.encoding).width, 16, mnemonic);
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
  const addi = encodingLayout(C.instructions['C.ADDI'].encoding);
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

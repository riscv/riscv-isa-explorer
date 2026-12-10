import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encodingLayout } from '../src/encodingLayout.js';
import { encodingBitDiff } from '../src/compareModel.js';

const catalogue = JSON.parse(fs.readFileSync(new URL('../src/riscv_extensions.json', import.meta.url)));
const extensions = Object.values(catalogue).flat().filter(Boolean);
const cExtension = extensions.find((extension) => extension.id === 'C');
const instruction = (name) => cExtension.instructions[name];

test('compressed CI encodings use a 16-bit axis and preserve comparison offsets', () => {
  const addi = instruction('C.ADDI');
  const layout = encodingLayout(addi.encoding, addi.variable_fields);
  assert.equal(layout.width, 16);
  assert.equal(layout.offset, 16);
  assert.equal(layout.format, 'CI');
  assert.equal(layout.fields[0].name, 'funct3');
  assert.equal(layout.fields[14].name, 'op');

  const diff = encodingBitDiff([addi.encoding, instruction('C.ADDIW').encoding]);
  assert.deepEqual(
    diff.slice(layout.offset).flatMap((differs, index) => (differs ? [15 - index] : [])),
    [13],
  );
});

test('compressed CR and CA encodings use their own funct widths', () => {
  const cr = instruction('C.ADD');
  const crLayout = encodingLayout(cr.encoding, cr.variable_fields);
  assert.equal(crLayout.format, 'CR');
  assert.deepEqual(crLayout.fields.slice(0, 4).map((field) => field.name), ['funct4', 'funct4', 'funct4', 'funct4']);

  const ca = instruction('C.ADDW');
  const caLayout = encodingLayout(ca.encoding, ca.variable_fields);
  assert.equal(caLayout.format, 'CA');
  assert.deepEqual(caLayout.fields.slice(0, 6).map((field) => field.name), Array(6).fill('funct6'));
  assert.deepEqual(caLayout.fields.slice(9, 11).map((field) => field.name), ['funct2', 'funct2']);
});

test('the catalogue is 16 bits exactly when match bits 1:0 are not 11', () => {
  for (const extension of extensions) {
    for (const [name, item] of Object.entries(extension.instructions || {})) {
      const width = encodingLayout(item.encoding, item.variable_fields)?.width;
      const expected = (Number.parseInt(item.match, 16) & 3) !== 3 ? 16 : 32;
      assert.equal(width, expected, `${extension.id} ${name}`);
    }
  }
});

test('unrecognized compressed formats use generic labels instead of guessed fields', () => {
  const item = extensions.find((extension) => extension.id === 'Zce').instructions['C.EBREAK'];
  const layout = encodingLayout(item.encoding, item.variable_fields);
  assert.equal(layout.width, 16);
  assert.equal(layout.format, null);
  assert.ok(layout.fields.every((field) => field.name === 'fixed' || field.name === 'op'));
});

test('32-bit encodings retain the original R-type grouping', () => {
  const layout = encodingLayout('0000000----------000-----0110011');
  assert.equal(layout.width, 32);
  assert.equal(layout.offset, 0);
  assert.deepEqual(layout.legend.map((field) => field.name), ['funct7', 'rs2', 'rs1', 'funct3', 'rd', 'opcode']);
});

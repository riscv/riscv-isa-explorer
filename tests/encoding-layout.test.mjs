import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encodingLayout } from '../src/encodingLayout.js';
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

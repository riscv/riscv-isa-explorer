/**
 * The Sm warning in src/udbImport.js follows the extension the importer read,
 * not the spelling in the file: "sm" is read as Sm, so Sm is listed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importUdbConfig } from '../src/udbImport.js';

const catalogue = JSON.parse(
  fs.readFileSync(new URL('../src/riscv_extensions.json', import.meta.url)),
);
const ALL = Object.values(catalogue).flat().filter(Boolean);
const importWith = (implemented_extensions) =>
  importUdbConfig(
    {
      kind: 'architecture configuration',
      type: 'fully configured',
      name: 't',
      implemented_extensions,
      params: { MXLEN: 64 },
    },
    ALL,
  );

test('Sm spelled in another case is read as Sm and not reported missing', () => {
  for (const sm of [{ name: 'sm' }, 'SM']) {
    const r = importWith([{ name: 'I' }, sm]);
    assert.ok(r.ids.includes('Sm'), `${JSON.stringify(sm)} imports Sm`);
    assert.doesNotMatch(r.warnings.join('\n'), /Sm is not listed/);
    assert.match(r.info.join('\n'), /read as Sm/);
  }
});

test('a file with no Sm in any spelling is still warned', () => {
  const r = importWith([{ name: 'I' }]);
  assert.match(r.warnings.join('\n'), /Sm is not listed/);
});

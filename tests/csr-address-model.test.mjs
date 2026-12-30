import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CSR_ADDRESS_RANGES,
  classifyCsrAddress,
  usedCsrAddresses,
} from '../src/csrAddressModel.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(
  fs.readFileSync(path.join(here, '..', 'src', 'riscv_extensions.json'), 'utf8'),
);
const ALL_ADDRESSES = Array.from({ length: 4096 }, (_, address) => address);
const hex = (address) => `0x${address.toString(16)}`;

test('the ranges cover all 4,096 CSR addresses exactly once', () => {
  assert.equal(CSR_ADDRESS_RANGES.length, 38);
  const covered = CSR_ADDRESS_RANGES.flatMap(({ first, last }) =>
    Array.from({ length: last - first + 1 }, (_, offset) => first + offset),
  );
  assert.deepEqual(
    covered.sort((a, b) => a - b),
    ALL_ADDRESSES,
  );
});

test('each range follows the address convention: csr[11:10] for read-only, csr[9:8] for privilege', () => {
  for (const address of ALL_ADDRESSES) {
    const accessBits = Math.floor(address / 1024) % 4;
    const privilegeBits = Math.floor(address / 256) % 4;
    const found = classifyCsrAddress(address);
    assert.equal(found.address, address);
    assert.equal(found.readOnly, accessBits === 0b11, hex(address));
    assert.equal(found.privilege, ['U', 'S', 'H', 'M'][privilegeBits], hex(address));
  }
});

test('the custom and debug ranges are the ones the privileged spec allocates', () => {
  const rangesFor = (use) =>
    CSR_ADDRESS_RANGES.filter((range) => range.use === use)
      .map(({ first, last }) => [first, last])
      .sort((a, b) => a[0] - b[0]);
  const countOf = (use) =>
    ALL_ADDRESSES.filter((address) => classifyCsrAddress(address).use === use).length;

  assert.deepEqual(rangesFor('custom'), [
    [0x5c0, 0x5ff],
    [0x6c0, 0x6ff],
    [0x7c0, 0x7ff],
    [0x800, 0x8ff],
    [0x9c0, 0x9ff],
    [0xac0, 0xaff],
    [0xbc0, 0xbff],
    [0xcc0, 0xcff],
    [0xdc0, 0xdff],
    [0xec0, 0xeff],
    [0xfc0, 0xfff],
  ]);
  assert.deepEqual(rangesFor('debug'), [[0x7a0, 0x7af]]);
  assert.deepEqual(rangesFor('debug-mode'), [[0x7b0, 0x7bf]]);
  assert.equal(countOf('custom'), 896);
  assert.equal(countOf('standard'), 3168);
});

test('known addresses classify as the spec table says', () => {
  const known = [
    [0x300, 'M', false, 'standard'],
    [0xc00, 'U', true, 'standard'],
    [0x180, 'S', false, 'standard'],
    [0x600, 'H', false, 'standard'],
    [0x800, 'U', false, 'custom'],
    [0xcc0, 'U', true, 'custom'],
    [0x5c0, 'S', false, 'custom'],
    [0xec0, 'H', true, 'custom'],
    [0x7c0, 'M', false, 'custom'],
    [0xfff, 'M', true, 'custom'],
    [0x7a0, 'M', false, 'debug'],
    [0x7b0, 'M', false, 'debug-mode'],
  ];
  for (const [address, privilege, readOnly, use] of known) {
    const found = classifyCsrAddress(address);
    assert.deepEqual(
      [found.address, found.privilege, found.readOnly, found.use],
      [address, privilege, readOnly, use],
      hex(address),
    );
  }
});

test('anything outside the 12-bit CSR space is not an address', () => {
  for (const value of [-1, 0x1000, 1.5, NaN, Infinity, '0x300', null, undefined]) {
    assert.equal(classifyCsrAddress(value), null, String(value));
  }
});

test('every catalogue CSR is listed once at its address, with every extension that defines it', () => {
  const expected = {};
  for (const entry of Object.values(catalog).flat()) {
    for (const [name, csr] of Object.entries(entry.csrs || {})) {
      if (!csr.address) continue;
      const names = (expected[Number(csr.address)] ??= {});
      (names[name] ??= []).push(entry.id);
    }
  }
  const used = usedCsrAddresses(catalog);
  const actual = {};
  for (const [address, csrs] of used) {
    assert.equal(typeof address, 'number');
    assert.equal(new Set(csrs.map((csr) => csr.name)).size, csrs.length, hex(address));
    actual[address] = Object.fromEntries(csrs.map((csr) => [csr.name, csr.extensions]));
  }
  assert.ok(used.size > 0);
  assert.deepEqual(actual, expected);

  const mstatus = used.get(0x300).find((csr) => csr.name === 'mstatus');
  assert.ok(mstatus.extensions.includes('Sm'));
});

test('no catalogue CSR sits in a custom range', () => {
  const used = usedCsrAddresses(catalog);
  assert.ok(used.size > 0);
  const inCustom = [...used]
    .filter(([address]) => classifyCsrAddress(address).use === 'custom')
    .map(([address, csrs]) => `${hex(address)} ${csrs.map((csr) => csr.name).join(', ')}`);
  assert.deepEqual(inCustom, []);
});

test('a CSR without a 12-bit address, or under an entry without an id, is left out', () => {
  const used = usedCsrAddresses({
    group: [
      {
        id: 'Xexample',
        csrs: {
          kept: { address: '0x7c0' },
          noAddress: { address: '' },
          tooHigh: { address: '0x1000' },
          notHex: { address: 'mstatus' },
        },
      },
      { csrs: { noId: { address: '0x7c1' } } },
    ],
  });
  assert.deepEqual([...used], [[0x7c0, [{ name: 'kept', extensions: ['Xexample'] }]]]);
});

export const CSR_ADDRESS_RANGES = [
  { first: 0x000, last: 0x0ff, privilege: 'U', readOnly: false, use: 'standard' },
  { first: 0x400, last: 0x4ff, privilege: 'U', readOnly: false, use: 'standard' },
  { first: 0x800, last: 0x8ff, privilege: 'U', readOnly: false, use: 'custom' },
  { first: 0xc00, last: 0xc7f, privilege: 'U', readOnly: true, use: 'standard' },
  { first: 0xc80, last: 0xcbf, privilege: 'U', readOnly: true, use: 'standard' },
  { first: 0xcc0, last: 0xcff, privilege: 'U', readOnly: true, use: 'custom' },
  { first: 0x100, last: 0x1ff, privilege: 'S', readOnly: false, use: 'standard' },
  { first: 0x500, last: 0x57f, privilege: 'S', readOnly: false, use: 'standard' },
  { first: 0x580, last: 0x5bf, privilege: 'S', readOnly: false, use: 'standard' },
  { first: 0x5c0, last: 0x5ff, privilege: 'S', readOnly: false, use: 'custom' },
  { first: 0x900, last: 0x97f, privilege: 'S', readOnly: false, use: 'standard' },
  { first: 0x980, last: 0x9bf, privilege: 'S', readOnly: false, use: 'standard' },
  { first: 0x9c0, last: 0x9ff, privilege: 'S', readOnly: false, use: 'custom' },
  { first: 0xd00, last: 0xd7f, privilege: 'S', readOnly: true, use: 'standard' },
  { first: 0xd80, last: 0xdbf, privilege: 'S', readOnly: true, use: 'standard' },
  { first: 0xdc0, last: 0xdff, privilege: 'S', readOnly: true, use: 'custom' },
  { first: 0x200, last: 0x2ff, privilege: 'H', readOnly: false, use: 'standard' },
  { first: 0x600, last: 0x67f, privilege: 'H', readOnly: false, use: 'standard' },
  { first: 0x680, last: 0x6bf, privilege: 'H', readOnly: false, use: 'standard' },
  { first: 0x6c0, last: 0x6ff, privilege: 'H', readOnly: false, use: 'custom' },
  { first: 0xa00, last: 0xa7f, privilege: 'H', readOnly: false, use: 'standard' },
  { first: 0xa80, last: 0xabf, privilege: 'H', readOnly: false, use: 'standard' },
  { first: 0xac0, last: 0xaff, privilege: 'H', readOnly: false, use: 'custom' },
  { first: 0xe00, last: 0xe7f, privilege: 'H', readOnly: true, use: 'standard' },
  { first: 0xe80, last: 0xebf, privilege: 'H', readOnly: true, use: 'standard' },
  { first: 0xec0, last: 0xeff, privilege: 'H', readOnly: true, use: 'custom' },
  { first: 0x300, last: 0x3ff, privilege: 'M', readOnly: false, use: 'standard' },
  { first: 0x700, last: 0x77f, privilege: 'M', readOnly: false, use: 'standard' },
  { first: 0x780, last: 0x79f, privilege: 'M', readOnly: false, use: 'standard' },
  { first: 0x7a0, last: 0x7af, privilege: 'M', readOnly: false, use: 'debug' },
  { first: 0x7b0, last: 0x7bf, privilege: 'M', readOnly: false, use: 'debug-mode' },
  { first: 0x7c0, last: 0x7ff, privilege: 'M', readOnly: false, use: 'custom' },
  { first: 0xb00, last: 0xb7f, privilege: 'M', readOnly: false, use: 'standard' },
  { first: 0xb80, last: 0xbbf, privilege: 'M', readOnly: false, use: 'standard' },
  { first: 0xbc0, last: 0xbff, privilege: 'M', readOnly: false, use: 'custom' },
  { first: 0xf00, last: 0xf7f, privilege: 'M', readOnly: true, use: 'standard' },
  { first: 0xf80, last: 0xfbf, privilege: 'M', readOnly: true, use: 'standard' },
  { first: 0xfc0, last: 0xfff, privilege: 'M', readOnly: true, use: 'custom' },
];

export function classifyCsrAddress(address) {
  if (!Number.isInteger(address)) return null;
  const row = CSR_ADDRESS_RANGES.find(({ first, last }) => address >= first && address <= last);
  return row ? { address, ...row } : null;
}

function toAddress(value) {
  return typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value) ? Number(value) : null;
}

export function usedCsrAddresses(catalog) {
  const used = new Map();
  for (const group of Object.values(catalog)) {
    for (const entry of group) {
      if (!entry.id) continue;
      for (const [name, csr] of Object.entries(entry.csrs || {})) {
        const address = toAddress(csr?.address);
        if (!classifyCsrAddress(address)) continue;
        if (!used.has(address)) used.set(address, []);
        const csrs = used.get(address);
        const known = csrs.find((item) => item.name === name);
        if (known) known.extensions.push(entry.id);
        else csrs.push({ name, extensions: [entry.id] });
      }
    }
  }
  return used;
}

/** Bit widths and field labels for the instruction encoding diagram. */

const ranges32 = [
  ['funct7', 31, 25, 'enc-funct7'],
  ['rs2', 24, 20, 'enc-rs2'],
  ['rs1', 19, 15, 'enc-rs1'],
  ['funct3', 14, 12, 'enc-funct3'],
  ['rd', 11, 7, 'enc-rd'],
  ['opcode', 6, 0, 'enc-opcode'],
];

function compressedFields(bits) {
  return Array.from({ length: 16 }, (_, index) => {
    const bit = 15 - index;
    if (bit < 2) return { name: 'op', cls: 'enc-opcode' };
    return bits[index] === '-'
      ? { name: 'operand', cls: 'enc-funct7' }
      : { name: 'fixed', cls: 'enc-funct7' };
  });
}

const legendFor = (fields) => [
  ...new Map(fields.map(({ name, cls }) => [name, { name, cls }])).values(),
];

/** Return the diagram layout; compressed encodings are stored left-padded to 32 bits. */
export function encodingLayout(encoding) {
  const normalized = String(encoding ?? '').replace(/\s+/g, '');
  if (normalized.length !== 32) return null;

  const compressed =
    /^-{16}$/.test(normalized.slice(0, 16)) && /^(00|01|10)$/.test(normalized.slice(30));
  if (!compressed) {
    const fields = Array.from({ length: 32 }, (_, index) => {
      const [name, , , cls] = ranges32.find(
        ([, top, bottom]) => 31 - index <= top && 31 - index >= bottom,
      );
      return { name, cls };
    });
    return {
      width: 32,
      offset: 0,
      bits: normalized,
      fields,
      legend: ranges32.map(([name, , , cls]) => ({ name, cls })),
    };
  }

  const bits = normalized.slice(16);
  const fields = compressedFields(bits);
  return {
    width: 16,
    offset: 16,
    bits,
    fields,
    legend: legendFor(fields),
  };
}

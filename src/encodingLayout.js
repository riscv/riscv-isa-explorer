/** Bit widths and field labels for the instruction encoding diagram. */

const ranges32 = [
  ['funct7', 31, 25, 'enc-funct7'],
  ['rs2', 24, 20, 'enc-rs2'],
  ['rs1', 19, 15, 'enc-rs1'],
  ['funct3', 14, 12, 'enc-funct3'],
  ['rd', 11, 7, 'enc-rd'],
  ['opcode', 6, 0, 'enc-opcode'],
];

const VAR_CLASSES = ['enc-rd', 'enc-rs1', 'enc-rs2', 'enc-funct7', 'enc-var'];

function activeFieldLocation(location, bits) {
  const activeBits = [];
  const segments = [];
  for (const part of String(location).split('|')) {
    const [hiStr, loStr] = part.split('-');
    const hi = Number(hiStr);
    const lo = loStr === undefined ? hi : Number(loStr);
    if (!Number.isInteger(hi) || !Number.isInteger(lo)) continue;
    const varBits = [];
    for (let b = Math.max(hi, lo); b >= Math.min(hi, lo); b -= 1) {
      if (b >= 0 && b < 16 && bits[15 - b] === '-') {
        varBits.push(b);
        activeBits.push(b);
      }
    }
    for (let i = 0; i < varBits.length;) {
      const runHi = varBits[i];
      let runLo = runHi;
      while (i + 1 < varBits.length && varBits[i + 1] === runLo - 1) {
        i += 1;
        runLo = varBits[i];
      }
      segments.push(runHi === runLo ? String(runHi) : `${runHi}-${runLo}`);
      i += 1;
    }
  }
  return { location: segments.join('|'), bits: activeBits };
}

function compressedFields(bits, fieldsMeta) {
  const bitToField = new Map();
  if (Array.isArray(fieldsMeta)) {
    fieldsMeta.forEach((field, idx) => {
      const active = activeFieldLocation(field.location, bits);
      if (!active.bits.length) return;
      const cls = VAR_CLASSES[idx % VAR_CLASSES.length];
      const split = active.location.includes('|');
      const label = split ? `${field.name} (${active.location})` : field.name;
      for (const b of active.bits) {
        bitToField.set(b, { name: field.name, label, cls });
      }
    });
  }

  return Array.from({ length: 16 }, (_, index) => {
    const bit = 15 - index;
    if (bit < 2) return { name: 'op', label: 'op', cls: 'enc-opcode' };
    if (bits[index] !== '-') return { name: 'fixed', label: 'fixed', cls: 'enc-funct3' };
    return bitToField.get(bit) || { name: 'operand', label: 'operand', cls: 'enc-var' };
  });
}

const legendFor = (fields) => [
  ...new Map(fields.map(({ name, label, cls }) => [name, { name: label || name, cls }])).values(),
];

/** Look up compressed UDB field metadata, falling back from a .RV32/.RV64 row to its base mnemonic. */
export function encodingFieldsFor(mnemonic, metadata) {
  const key = String(mnemonic ?? '').toLowerCase();
  if (!key || !metadata) return undefined;
  return (
    metadata[key]?.encoding_fields ?? metadata[key.replace(/\.rv(?:32|64)$/, '')]?.encoding_fields
  );
}

/** Return the diagram layout; compressed encodings are stored left-padded to 32 bits. */
export function encodingLayout(encoding, fieldsMeta) {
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
  const fields = compressedFields(bits, fieldsMeta);
  return {
    width: 16,
    offset: 16,
    bits,
    fields,
    legend: legendFor(fields),
  };
}

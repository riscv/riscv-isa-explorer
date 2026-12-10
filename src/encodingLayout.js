/** Bit widths and field labels for the instruction encoding diagram. */

const CLASS = {
  funct: 'enc-funct3',
  op: 'enc-opcode',
  register: 'enc-rd',
  immediate: 'enc-funct7',
  rs1: 'enc-rs1',
  rs2: 'enc-rs2',
};

const ranges32 = [
  ['funct7', 31, 25, 'enc-funct7'],
  ['rs2', 24, 20, 'enc-rs2'],
  ['rs1', 19, 15, 'enc-rs1'],
  ['funct3', 14, 12, 'enc-funct3'],
  ['rd', 11, 7, 'enc-rd'],
  ['opcode', 6, 0, 'enc-opcode'],
];

const range = (name, high, low, cls, fixed = false) => ({ name, high, low, cls, fixed });
const compressedRanges = {
  CR: [
    range('funct4', 15, 12, CLASS.funct, true),
    range('rd/rs1', 11, 7, CLASS.register),
    range('rs2', 6, 2, CLASS.rs2),
    range('op', 1, 0, CLASS.op, true),
  ],
  CI: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('imm', 12, 12, CLASS.immediate),
    range('rd/rs1', 11, 7, CLASS.register),
    range('imm', 6, 2, CLASS.immediate),
    range('op', 1, 0, CLASS.op, true),
  ],
  CA: [
    range('funct6', 15, 10, CLASS.funct, true),
    range("rd'/rs1'", 9, 7, CLASS.register),
    range('funct2', 6, 5, CLASS.funct, true),
    range("rs2'", 4, 2, CLASS.rs2),
    range('op', 1, 0, CLASS.op, true),
  ],
  CIW: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('imm', 12, 5, CLASS.immediate),
    range("rd'", 4, 2, CLASS.register),
    range('op', 1, 0, CLASS.op, true),
  ],
  CSS: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('imm', 12, 7, CLASS.immediate),
    range('rs2', 6, 2, CLASS.rs2),
    range('op', 1, 0, CLASS.op, true),
  ],
  CL: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('imm', 12, 10, CLASS.immediate),
    range("rs1'", 9, 7, CLASS.rs1),
    range('imm', 6, 5, CLASS.immediate),
    range("rd'", 4, 2, CLASS.register),
    range('op', 1, 0, CLASS.op, true),
  ],
  CS: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('imm', 12, 10, CLASS.immediate),
    range("rs1'", 9, 7, CLASS.rs1),
    range('imm', 6, 5, CLASS.immediate),
    range("rs2'", 4, 2, CLASS.rs2),
    range('op', 1, 0, CLASS.op, true),
  ],
  CB: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('offset', 12, 10, CLASS.immediate),
    range("rs1'", 9, 7, CLASS.rs1),
    range('offset', 6, 2, CLASS.immediate),
    range('op', 1, 0, CLASS.op, true),
  ],
  'CB-shift': [
    range('funct3', 15, 13, CLASS.funct, true),
    range('imm', 12, 12, CLASS.immediate),
    range('funct2', 11, 10, CLASS.funct, true),
    range("rd'/rs1'", 9, 7, CLASS.register),
    range('imm', 6, 2, CLASS.immediate),
    range('op', 1, 0, CLASS.op, true),
  ],
  CJ: [
    range('funct3', 15, 13, CLASS.funct, true),
    range('jump target', 12, 2, CLASS.immediate),
    range('op', 1, 0, CLASS.op, true),
  ],
};

const has = (fields, name) => fields.includes(name);
const includesPrefix = (fields, prefix) => fields.some((field) => field.startsWith(prefix));

function compressedFormat(variableFields) {
  const fields = Array.isArray(variableFields) ? variableFields : [];
  if (has(fields, 'rd_rs1_p') && has(fields, 'rs2_p')) return 'CA';
  if (has(fields, 'rd_p') && has(fields, 'c_nzuimm10')) return 'CIW';
  if (has(fields, 'c_rs2') && includesPrefix(fields, 'c_uimm9sp_')) return 'CSS';
  if (has(fields, 'rs1_p') && includesPrefix(fields, 'c_bimm9')) return 'CB';
  if (has(fields, 'c_imm12')) return 'CJ';
  if (has(fields, 'c_rs2_n0') || has(fields, 'c_rs1_n0') || has(fields, 'rs1_n0')) return 'CR';
  if (has(fields, 'rd_rs1_p') && (includesPrefix(fields, 'c_imm6') || includesPrefix(fields, 'c_nzuimm6')))
    return 'CB-shift';
  if (has(fields, 'rd_rs1_n0') && includesPrefix(fields, 'c_nzimm6')) return 'CI';
  if (has(fields, 'rd_rs1_n0') && includesPrefix(fields, 'c_imm6')) return 'CI';
  if (has(fields, 'rd_n0') && includesPrefix(fields, 'c_imm6')) return 'CI';
  if (has(fields, 'rd_n0') && includesPrefix(fields, 'c_uimm')) return 'CI';
  if (has(fields, 'rd_n2') && includesPrefix(fields, 'c_nzimm18')) return 'CI';
  if (has(fields, 'rd_n0') && includesPrefix(fields, 'c_nzimm')) return 'CI';
  if (has(fields, 'rd_p') && has(fields, 'rs1_p') && includesPrefix(fields, 'c_uimm')) return 'CL';
  if (has(fields, 'rs1_p') && has(fields, 'rs2_p') && includesPrefix(fields, 'c_uimm')) return 'CS';
  if (has(fields, 'c_rs2') && includesPrefix(fields, 'c_uimm')) return 'CSS';
  return null;
}

function makeFields(bits, ranges) {
  const fields = Array(16).fill(null);
  for (const item of ranges) {
    for (let bit = item.high; bit >= item.low; bit--) {
      const index = 15 - bit;
      if (item.fixed && bits[index] === '-') return null;
      fields[index] = { name: item.name, cls: item.cls };
    }
  }
  return fields.every(Boolean) ? fields : null;
}

function genericCompressedFields(bits) {
  return Array.from({ length: 16 }, (_, index) => {
    const bit = 15 - index;
    if (bit < 2) return { name: 'op', cls: CLASS.op };
    return bits[index] === '-'
      ? { name: 'operand', cls: CLASS.immediate }
      : { name: 'fixed', cls: CLASS.immediate };
  });
}

const legendFor = (fields) => [...new Map(fields.map(({ name, cls }) => [name, { name, cls }])).values()];

/** Return the diagram layout; compressed encodings are stored left-padded to 32 bits. */
export function encodingLayout(encoding, variableFields) {
  const normalized = String(encoding ?? '').replace(/\s+/g, '');
  if (normalized.length !== 32) return null;

  const compressed = /^-{16}$/.test(normalized.slice(0, 16)) && /^(00|01|10)$/.test(normalized.slice(30));
  if (!compressed) {
    const fields = Array.from({ length: 32 }, (_, index) => {
      const [name, high, low, cls] = ranges32.find(([, top, bottom]) => 31 - index <= top && 31 - index >= bottom);
      return { name, cls };
    });
    return {
      width: 32,
      offset: 0,
      bits: normalized,
      format: null,
      fields,
      legend: ranges32.map(([name, , , cls]) => ({ name, cls })),
    };
  }

  const bits = normalized.slice(16);
  const format = compressedFormat(variableFields);
  const namedFields = format && makeFields(bits, compressedRanges[format]);
  const fields = namedFields || genericCompressedFields(bits);
  return {
    width: 16,
    offset: 16,
    bits,
    format: namedFields ? format : null,
    fields,
    legend: legendFor(fields),
  };
}

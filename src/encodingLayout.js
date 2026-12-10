/**
 * encodingLayout.js — which bits EncodingDiagram draws, and the field each
 * bit belongs to. Pure module: no React, no data imports.
 *
 * The catalogue stores a 16-bit compressed encoding left-padded to 32
 * characters (`----------------000-----------01` for C.ADDI), so an encoding
 * whose upper half is all don't-care and whose low two bits are not 11 is a
 * compressed instruction, and is laid out as the 16-bit word it is (#746).
 */

// The R-type split the diagram has always drawn for a 32-bit word. `from` and
// `to` count from the most significant bit, as the encoding string does.
const WORD_FIELDS = [
  { name: 'funct7', from: 0, to: 6, cls: 'enc-funct7' },
  { name: 'rs2', from: 7, to: 11, cls: 'enc-rs2' },
  { name: 'rs1', from: 12, to: 16, cls: 'enc-rs1' },
  { name: 'funct3', from: 17, to: 19, cls: 'enc-funct3' },
  { name: 'rd', from: 20, to: 24, cls: 'enc-rd' },
  { name: 'opcode', from: 25, to: 31, cls: 'enc-opcode' },
];

const CLS = {
  funct: 'enc-funct3',
  op: 'enc-opcode',
  rd: 'enc-rd',
  rs1: 'enc-rs1',
  rs2: 'enc-rs2',
  imm: 'enc-funct7',
};

// The compressed formats of the Zca formats table, as [name, high bit, low
// bit, colour]. `fixed` marks a field that holds part of the opcode, so every
// one of its bits must be 0 or 1; any other field holds an operand.
const f = (name, hi, lo, cls, fixed = false) => ({ name, hi, lo, cls, fixed });
const funct = (name, hi, lo) => f(name, hi, lo, CLS.funct, true);
const OP = f('op', 1, 0, CLS.op, true);
const FUNCT3 = funct('funct3', 15, 13);
const FORMATS = {
  CR: [funct('funct4', 15, 12), f('rd/rs1', 11, 7, CLS.rd), f('rs2', 6, 2, CLS.rs2), OP],
  CI: [FUNCT3, f('imm', 12, 12, CLS.imm), f('rd/rs1', 11, 7, CLS.rd), f('imm', 6, 2, CLS.imm), OP],
  CSS: [FUNCT3, f('imm', 12, 7, CLS.imm), f('rs2', 6, 2, CLS.rs2), OP],
  CIW: [FUNCT3, f('imm', 12, 5, CLS.imm), f("rd'", 4, 2, CLS.rd), OP],
  CL: [
    FUNCT3,
    f('imm', 12, 10, CLS.imm),
    f("rs1'", 9, 7, CLS.rs1),
    f('imm', 6, 5, CLS.imm),
    f("rd'", 4, 2, CLS.rd),
    OP,
  ],
  CS: [
    FUNCT3,
    f('imm', 12, 10, CLS.imm),
    f("rs1'", 9, 7, CLS.rs1),
    f('imm', 6, 5, CLS.imm),
    f("rs2'", 4, 2, CLS.rs2),
    OP,
  ],
  CA: [
    funct('funct6', 15, 10),
    f("rd'/rs1'", 9, 7, CLS.rd),
    funct('funct2', 6, 5),
    f("rs2'", 4, 2, CLS.rs2),
    OP,
  ],
  // CB as the branches use it.
  CB: [
    FUNCT3,
    f('offset', 12, 10, CLS.imm),
    f("rs1'", 9, 7, CLS.rs1),
    f('offset', 6, 2, CLS.imm),
    OP,
  ],
  // CB as C.SRLI, C.SRAI and C.ANDI use it: inst[11:10] is a funct2.
  'CB-funct2': [
    FUNCT3,
    f('imm', 12, 12, CLS.imm),
    funct('funct2', 11, 10),
    f("rd'/rs1'", 9, 7, CLS.rd),
    f('imm', 6, 2, CLS.imm),
    OP,
  ],
  CJ: [FUNCT3, f('jump target', 12, 2, CLS.imm), OP],
};

const isImm = (v) => /^c_(nz)?u?imm\d+(sp)?(hi|lo)$/.test(v);

/**
 * The format named by an instruction's variable fields, or null when they do
 * not single one out.
 *
 * @param {string[]} vars
 * @returns {string | null}
 */
export function compressedFormat(vars) {
  const has = (v) => vars.includes(v);
  const only = (allowed) => vars.length > 0 && vars.every((v) => allowed.includes(v));
  const imms = vars.filter(isImm);
  const regs = vars.filter((v) => !isImm(v));
  const loadStoreImm = imms.length === 2 && imms.every((v) => /^c_uimm[78](hi|lo)$/.test(v));

  if (only(['rd_rs1_n0', 'rd_n0', 'c_rs2_n0', 'c_rs1_n0', 'rs1_n0'])) return 'CR';
  if (vars.length === 2 && has('rd_rs1_p') && has('rs2_p')) return 'CA';
  if (has('rd_rs1_p') && imms.length > 0 && regs.length === 1) return 'CB-funct2';
  if (has('rs1_p') && vars.length === 3 && vars.some((v) => /^c_bimm9(hi|lo)$/.test(v)))
    return 'CB';
  if (vars.length === 1 && has('c_imm12')) return 'CJ';
  if (vars.length === 2 && (has('c_rs2') || has('c_rs2_e')) && vars.some((v) => /sp_s$/.test(v)))
    return 'CSS';
  if (vars.length === 2 && has('rd_p') && has('c_nzuimm10')) return 'CIW';
  if (regs.length === 2 && loadStoreImm && has('rs1_p')) {
    if (has('rd_p') || has('rd_p_e')) return 'CL';
    if (has('rs2_p') || has('rs2_p_e')) return 'CS';
  }
  if (
    imms.length === 2 &&
    regs.length <= 1 &&
    regs.every((v) => ['rd_rs1_n0', 'rd_n0', 'rd', 'rd_n2', 'rd_n0_e'].includes(v))
  )
    return 'CI';
  return null;
}

// The fields of a format, one per drawn bit, or null if the bits do not fit
// it: an opcode field holding a don't-care bit, or an operand bit outside
// every field.
function formatFields(format, bits) {
  const out = Array.from({ length: 16 }, () => null);
  for (const field of FORMATS[format]) {
    for (let bit = field.hi; bit >= field.lo; bit--) {
      const i = 15 - bit;
      if (field.fixed && bits[i] === '-') return null;
      out[i] = { name: field.name, cls: field.cls };
    }
  }
  return out.every(Boolean) ? out : null;
}

// Labels that need no format: inst[1:0] is always op, and every other bit is
// named only by whether the encoding fixes it.
function genericFields(bits) {
  return Array.from({ length: 16 }, (_, i) => {
    if (i >= 14) return { name: 'op', cls: CLS.op };
    return bits[i] === '-' ? { name: 'operand', cls: CLS.imm } : { name: 'fixed', cls: CLS.imm };
  });
}

const legendOf = (fields) => {
  const seen = new Map();
  for (const { name, cls } of fields) if (!seen.has(name)) seen.set(name, { name, cls });
  return [...seen.values()];
};

/**
 * @param {string} encoding a 32-character pattern of 0, 1 and -
 * @param {string[]} [variableFields] the instruction's variable_fields; for a
 *   compressed instruction they name its format
 * @returns {null | {width: number, offset: number, bits: string, format: string | null,
 *   fields: {name: string, cls: string}[], legend: {name: string, cls: string}[]}}
 *   null when the encoding is not 32 characters. `bits` and `fields` have
 *   `width` entries, most significant first; `offset` is where `bits` starts
 *   in the 32-character encoding, which is how a 32-bit diff mask lines up.
 *   `format` is the compressed format the fields follow, or null when they
 *   are generic.
 */
export function encodingLayout(encoding, variableFields) {
  const normalized = String(encoding || '').replace(/\s+/g, '');
  if (normalized.length !== 32) return null;

  const compressed =
    /^-{16}$/.test(normalized.slice(0, 16)) && /^(00|01|10)$/.test(normalized.slice(30));
  if (!compressed) {
    const fields = Array.from({ length: 32 }, (_, i) => {
      const { name, cls } = WORD_FIELDS.find((w) => i <= w.to);
      return { name, cls };
    });
    const legend = WORD_FIELDS.map(({ name, cls }) => ({ name, cls }));
    return { width: 32, offset: 0, bits: normalized, format: null, fields, legend };
  }

  const bits = normalized.slice(16);
  const named = compressedFormat(Array.isArray(variableFields) ? variableFields : []);
  const formatted = named ? formatFields(named, bits) : null;
  const fields = formatted ?? genericFields(bits);
  return {
    width: 16,
    offset: 16,
    bits,
    format: formatted ? named : null,
    fields,
    legend: legendOf(fields),
  };
}

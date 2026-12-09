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

// What every compressed format shares: inst[15:13] and inst[1:0], the two
// indexes of the RVC opcode map. inst[12:2] is laid out by the format (CR, CI,
// CSS, CIW, CL, CS, CA, CB, CJ), which the encoding alone does not name, so a
// fixed bit there reads "fixed" and a variable one "operand".
const COMPRESSED_FIELDS = [
  { name: 'funct3', from: 0, to: 2, cls: 'enc-funct3' },
  { name: 'fixed', from: 3, to: 13, cls: 'enc-funct7' },
  { name: 'op', from: 14, to: 15, cls: 'enc-opcode' },
];

/**
 * @param {string} encoding a 32-character pattern of 0, 1 and -
 * @returns {null | {width: number, offset: number, bits: string,
 *   fields: {name: string, cls: string}[], legend: {name: string, cls: string}[]}}
 *   null when the encoding is not 32 characters. `bits` and `fields` have
 *   `width` entries, most significant first; `offset` is where `bits` starts
 *   in the 32-character encoding, which is how a 32-bit diff mask lines up.
 */
export function encodingLayout(encoding) {
  const normalized = String(encoding || '').replace(/\s+/g, '');
  if (normalized.length !== 32) return null;

  const compressed =
    /^-{16}$/.test(normalized.slice(0, 16)) && /^(00|01|10)$/.test(normalized.slice(30));
  if (!compressed) {
    const fields = Array.from({ length: 32 }, (_, i) => {
      const { name, cls } = WORD_FIELDS.find((f) => i <= f.to);
      return { name, cls };
    });
    const legend = WORD_FIELDS.map(({ name, cls }) => ({ name, cls }));
    return { width: 32, offset: 0, bits: normalized, fields, legend };
  }

  const bits = normalized.slice(16);
  const fields = Array.from({ length: 16 }, (_, i) => {
    const { name, cls } = COMPRESSED_FIELDS.find((f) => i <= f.to);
    if (name === 'fixed' && bits[i] === '-') return { name: 'operand', cls };
    return { name, cls };
  });
  const legend = COMPRESSED_FIELDS.filter(({ name }) => fields.some((f) => f.name === name)).map(
    ({ name, cls }) => ({ name, cls }),
  );
  return { width: 16, offset: 16, bits, fields, legend };
}

/**
 * Unified-db descriptions are AsciiDoc source, not plain UI copy. Keep the
 * catalogue's concise lead paragraph and remove common inline formatting;
 * tables, conditional templates, and the rest of the full specification stay
 * available through the pinned source link.
 *
 * Where UDB describes both widths, an RV32 row (`ld.rv32`) gets the part that
 * starts at "For RV32".
 */
export function instructionSynopsis(description, mnemonic = '') {
  if (typeof description !== 'string') return '';

  const rv32 = /\.rv32$/i.test(mnemonic) ? description.indexOf('For RV32') : -1;
  const lead = description
    .slice(Math.max(rv32, 0))
    .replace(/\r/g, '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .find((paragraph) => paragraph && !/^(?:<%-|\{%|\[%|\|===|\[={1,2})/.test(paragraph));

  if (!lead) return '';

  return stripInlineFormatting(
    lead
      // Correct this confirmed upstream grammar typo in the user-facing synopsis.
      .replace(/^Can causes\b/, 'Can cause')
      .split(/\s+\[(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i)[0]
      .replace(/<%[\s\S]*?%>|\{%[\s\S]*?%\}/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * An instruction's name. UDB names its one rev8 record "(RV64 encoding)", which
 * is wrong on the REV8.RV32 row; a test fails once UDB drops the suffix.
 */
export const instructionName = (longName, mnemonic) =>
  /\.rv32$/i.test(mnemonic) ? longName?.replace(/ \(RV64 encoding\)$/, '') : longName;

/**
 * Width rows whose UDB description is wrong for RV32, and why. The details show
 * the reason and the source link instead of UDB's name and text. Checked against
 * the ISA manual's Zclsd chapter; a test fails once UDB changes the text, so the
 * entry can be dropped.
 */
export const RV64_FORM_TEXT = {
  'c.ldsp.rv32': 'it calls C.LDSP an RV64C/RV128C-only instruction',
  'c.sdsp.rv32': 'it names one register, not the RV32 register pair',
};

/**
 * Removes AsciiDoc's inline formatting (`code`, **strong**, *strong*,
 * _emphasis_), keeping the text it marks. Shared with the extension notes,
 * which show UDB's behavior text.
 */
export function stripInlineFormatting(text) {
  return text
    .split(/(`[^`]+`)/g)
    .map((part) => {
      if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
        return part.slice(1, -1);
      }
      return part
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/_([^_]+)_/g, '$1');
    })
    .join('');
}

/** Returns 32 or 64 when `defined_by` restricts an instruction to one XLEN, else null. */
export const definedByXlen = (node) => {
  if (!node || typeof node !== 'object') return null;
  if (node.xlen === 32 || node.xlen === 64) return node.xlen;
  for (const child of node.allOf ?? []) {
    const found = definedByXlen(child);
    if (found) return found;
  }
  return null;
};

/** Returns 32 or 64 when every opcode extension tag carries the same XLEN prefix, else null. */
export const tagXlen = (extensionTags) => {
  const tags = Array.isArray(extensionTags) ? extensionTags : [];
  if (tags.length && tags.every((tag) => tag.startsWith('rv32_'))) return 32;
  if (tags.length && tags.every((tag) => tag.startsWith('rv64_'))) return 64;
  return null;
};

/*
 * Opcode tags for instructions that need two extensions, neither of which
 * requires the other: amocas.b exists only with both Zabha and Zacas (Zabha
 * chapter of the unprivileged manual; riscv-unified-db#3021), hinval.vvma
 * only with both H and Svinval (Svinval chapter of the privileged manual),
 * and c.ntl.*, c.sspush/c.sspopchk and fcvt.h.q/fcvt.q.h only with both
 * extensions listed below (matching riscv-unified-db defined_by). Listed
 * rather than read out of the tag, whose parts are not always extensions we
 * list.
 */
const TAG_REQUIRES = {
  rv_zabha_zacas: ['Zabha', 'Zacas'],
  rv_svinval_h: ['H', 'Svinval'],
  rv_c_zihintntl: ['Zca', 'Zihintntl'],
  rv_c_zicfiss: ['Zcmop', 'Zicfiss'],
  rv_q_zfhmin: ['Q', 'Zfhmin'],
};

/** The extensions an instruction needs together, or [] when one is enough. */
export const tagRequires = (extensionTags) =>
  (Array.isArray(extensionTags) ? extensionTags : []).flatMap((tag) => TAG_REQUIRES[tag] ?? []);

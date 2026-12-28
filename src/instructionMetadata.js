/**
 * Unified-db descriptions are AsciiDoc source, not plain UI copy. Keep the
 * catalogue's concise lead paragraph and remove common inline formatting;
 * tables, conditional templates, and the rest of the full specification stay
 * available through the pinned source link.
 */
export function instructionSynopsis(description) {
  if (typeof description !== 'string') return '';

  const lead = description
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
 * Removes AsciiDoc's inline formatting (`code`, **strong**, *strong*,
 * _emphasis_), keeping the text it marks. Shared with the extension notes,
 * which show UDB's behavior text.
 */
export function stripInlineFormatting(text) {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1');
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

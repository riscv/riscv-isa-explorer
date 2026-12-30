/**
 * searchModel.js — the search index, which tiles match a query, and what a
 * search opens. State, the debounce, scrolling and the URL stay in
 * risc_v_visualizer.jsx.
 */
import { RV64_FORM_TEXT, instructionName, instructionSynopsis } from './instructionMetadata.js';
import { assemblyRecord } from './instructionUsage.js';

// Shared so an empty query allocates nothing and searchMatchIds keeps a stable
// reference for anything that depends on it. Note this is NOT what protects the
// tile memo: tiles receive a boolean, so a fresh Set would compare the same.
export const EMPTY_MATCH_SET = new Set();

const WIDTH_SUFFIX = /\.rv(?:32|64)$/i;

function instructionProse(mnemonic, instructionMetadata) {
  if (!instructionMetadata || RV64_FORM_TEXT[String(mnemonic || '').toLowerCase()]) return null;
  const { record } = assemblyRecord(mnemonic, instructionMetadata);
  if (!record) return null;
  return {
    longName: instructionName(record.long_name, mnemonic),
    description: /\.rv32$/i.test(mnemonic)
      ? instructionSynopsis(record.description, mnemonic)
      : record.description,
  };
}

export function buildSearchIndex(extensions, instructionMetadata) {
  const index = new Map();

  for (const ext of extensions) {
    const parts = [];

    for (const field of [ext.id, ext.name, ext.short, ext.long_name, ext.desc, ext.use]) {
      if (field) parts.push(String(field));
    }

    const mnemonicList = Object.keys(ext.instructions || {});
    if (mnemonicList.length) {
      parts.push(mnemonicList.join(' '));
    }
    // CSRs now come from the catalogue entry, populated from
    // riscv-unified-db, rather than a hand-written table covering S and U.
    // Names and descriptions are both indexed, so 'mstatus' and 'machine
    // status' both find their extension.
    if (ext.csrs && typeof ext.csrs === 'object') {
      const names = Object.keys(ext.csrs);
      if (names.length) {
        parts.push(names.join(' '));
        parts.push(
          names
            .map((n) => ext.csrs[n]?.desc)
            .filter(Boolean)
            .join(' '),
        );
      }
    }

    const instructions = ext.instructions;
    if (instructions && typeof instructions === 'object') {
      for (const [mnemonic, details] of Object.entries(instructions)) {
        parts.push(mnemonic);

        if (!details || typeof details !== 'object') {
          if (details != null) parts.push(String(details));
          continue;
        }

        if (details.encoding) parts.push(String(details.encoding));
        if (details.match) parts.push(String(details.match));
        if (details.mask) parts.push(String(details.mask));

        if (Array.isArray(details.variable_fields)) {
          parts.push(details.variable_fields.join(' '));
        }
        if (Array.isArray(details.extension)) {
          parts.push(details.extension.join(' '));
        }
        const prose = instructionProse(mnemonic, instructionMetadata);
        if (prose?.longName) parts.push(prose.longName);
        if (prose?.description) parts.push(prose.description);
      }
    }

    index.set(ext.id, parts.join(' ').toLowerCase());
  }

  return index;
}

export function instructionMatchesQuery(mnemonic, details, q) {
  const needle = String(q || '')
    .trim()
    .toLowerCase();
  if (!needle) return false;

  if (mnemonic && String(mnemonic).toLowerCase().includes(needle)) return true;
  if (!details || typeof details !== 'object') return false;

  for (const field of [details.encoding, details.match, details.mask]) {
    if (field && String(field).toLowerCase().includes(needle)) return true;
  }
  for (const list of [details.variable_fields, details.extension]) {
    if (Array.isArray(list) && list.join(' ').toLowerCase().includes(needle)) return true;
  }

  return false;
}

export function searchMatchIds(searchQuery, searchIndex) {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return EMPTY_MATCH_SET;
  const hits = new Set();
  for (const [id, index] of searchIndex) {
    if ((index || '').includes(q)) hits.add(id);
  }
  return hits;
}

export function hasVisibleMatch(searchQuery, extensions, searchIndex, isDimmed) {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;
  return extensions.some((ext) => {
    if (isDimmed(ext.id)) return false;
    const indexStr = searchIndex.get(ext.id) || '';
    return indexStr.includes(q);
  });
}

export function pickSearchTarget({
  searchQuery,
  extensions,
  searchIndex,
  instructionMetadata,
  selectedExt,
  isDimmed,
}) {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return null;

  const allExts = extensions.filter((ext) => !isDimmed(ext.id));
  // A selection outside the filter must not be searched first either.
  const searchFirst = selectedExt && !isDimmed(selectedExt.id) ? selectedExt : null;
  let matchedMnemonic = null;
  let matchedDetails = null;
  let matchedCsrName = null;

  let targetExt = allExts.find((ext) => ext.id.toLowerCase() === q);
  const matchedId = Boolean(targetExt);

  if (!targetExt) {
    const instructionSearchOrder = searchFirst
      ? [searchFirst, ...allExts.filter((ext) => ext.id !== searchFirst.id)]
      : allExts;
    for (const ext of instructionSearchOrder) {
      const mnemonics = Object.keys(ext.instructions || {});
      const found = mnemonics.find((m) => m.toLowerCase() === q);
      if (found) {
        targetExt = ext;
        matchedMnemonic = found;
        matchedDetails = ext.instructions[found] || null;
        break;
      }
    }
  }

  const searchOrder = searchFirst
    ? [searchFirst, ...allExts.filter((ext) => ext.id !== searchFirst.id)]
    : allExts;

  // Exact CSR lookup selects the register itself so readers land on its
  // field map instead of only the extension that owns it.
  if (!targetExt) {
    const csrHit = searchOrder.flatMap((ext) =>
      Object.entries(ext.csrs || {})
        .filter(([name]) => name.toLowerCase() === q)
        .map(([name]) => ({ ext, name })),
    )[0];
    if (csrHit) {
      targetExt = csrHit.ext;
      matchedCsrName = csrHit.name;
    }
  }

  if (!targetExt) {
    targetExt =
      searchOrder.find((ext) =>
        [ext.name, ext.short].some((field) => field?.toLowerCase().includes(q)),
      ) || null;
  }

  if (!targetExt) {
    targetExt = allExts.find((ext) => (searchIndex.get(ext.id) || '').includes(q)) || null;
  }

  const hits = [];
  if (targetExt && !matchedId && !matchedCsrName) {
    if (targetExt.instructions && typeof targetExt.instructions === 'object') {
      for (const [mnemonic, details] of Object.entries(targetExt.instructions)) {
        const prose = instructionProse(mnemonic, instructionMetadata);
        if (
          instructionMatchesQuery(mnemonic, details, q) ||
          prose?.longName?.toLowerCase().includes(q) ||
          prose?.description?.toLowerCase().includes(q)
        ) {
          hits.push(mnemonic);
        }
      }
    }

    // Prefer general instructions over width-specific rows when prose matches both
    // (C lists C.SRAI.RV32 before C.SRAI); an exact mnemonic match moves first below.
    hits.sort((a, b) => Number(WIDTH_SUFFIX.test(a)) - Number(WIDTH_SUFFIX.test(b)));

    // The exact match is the instruction that opens, so it leads the hits even
    // when a longer mnemonic containing it is listed first.
    if (matchedMnemonic) {
      const at = hits.indexOf(matchedMnemonic);
      if (at !== -1) hits.splice(at, 1);
      hits.unshift(matchedMnemonic);
    }
    if (!matchedMnemonic && hits.length) matchedMnemonic = hits[0];
    matchedDetails = matchedMnemonic ? targetExt?.instructions?.[matchedMnemonic] : null;
  }

  return {
    query: q,
    ext: targetExt,
    mnemonic: matchedMnemonic,
    details: matchedDetails,
    csrName: matchedCsrName,
    hits,
  };
}

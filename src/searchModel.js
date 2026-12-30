/**
 * searchModel.js — the search index, which tiles match a query, and what a
 * search opens. State, the debounce, scrolling and the URL stay in
 * risc_v_visualizer.jsx.
 */

import { parseHexToBigInt } from './encodingUtils.js';

function hexQueryValue(query) {
  return /^0x[0-9a-f]+$/.test(query) ? parseHexToBigInt(query) : null;
}

function matchesEncodingValue(details, value) {
  return (
    value !== null &&
    (parseHexToBigInt(details?.match) === value || parseHexToBigInt(details?.mask) === value)
  );
}

function matchesIndex(entry, query, value) {
  return entry?.encodingValues.has(value) || entry?.text.includes(query);
}

// Shared so an empty query allocates nothing and searchMatchIds keeps a stable
// reference for anything that depends on it. Note this is NOT what protects the
// tile memo: tiles receive a boolean, so a fresh Set would compare the same.
export const EMPTY_MATCH_SET = new Set();

export function buildSearchIndex(extensions, instructionMetadata) {
  const index = new Map();

  for (const ext of extensions) {
    const parts = [];
    const encodingValues = new Set();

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
        for (const field of [details.match, details.mask]) {
          if (field) parts.push(String(field));
          const value = parseHexToBigInt(field);
          if (value !== null) encodingValues.add(value);
        }

        if (Array.isArray(details.variable_fields)) {
          parts.push(details.variable_fields.join(' '));
        }
        if (Array.isArray(details.extension)) {
          parts.push(details.extension.join(' '));
        }
        const prose = instructionMetadata[mnemonic.toLowerCase()];
        if (prose?.long_name) parts.push(prose.long_name);
        if (prose?.description) parts.push(prose.description);
      }
    }

    index.set(ext.id, { text: parts.join(' ').toLowerCase(), encodingValues });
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

  if (matchesEncodingValue(details, hexQueryValue(needle))) return true;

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
  const value = hexQueryValue(q);
  const hits = new Set();
  for (const [id, index] of searchIndex) {
    if (matchesIndex(index, q, value)) hits.add(id);
  }
  return hits;
}

export function hasVisibleMatch(searchQuery, extensions, searchIndex, isDimmed) {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;
  const value = hexQueryValue(q);
  return extensions.some(
    (ext) => !isDimmed(ext.id) && matchesIndex(searchIndex.get(ext.id), q, value),
  );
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

  const value = hexQueryValue(q);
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
    targetExt =
      allExts.find((ext) => searchIndex.get(ext.id)?.encodingValues.has(value)) ||
      allExts.find((ext) => searchIndex.get(ext.id)?.text.includes(q)) ||
      null;
  }

  const hits = [];
  if (targetExt && !matchedId && !matchedCsrName) {
    if (targetExt.instructions && typeof targetExt.instructions === 'object') {
      for (const [mnemonic, details] of Object.entries(targetExt.instructions)) {
        if (!matchedMnemonic && matchesEncodingValue(details, value)) matchedMnemonic = mnemonic;
        const prose = instructionMetadata[mnemonic.toLowerCase()];
        if (
          instructionMatchesQuery(mnemonic, details, q) ||
          prose?.long_name?.toLowerCase().includes(q) ||
          prose?.description?.toLowerCase().includes(q)
        ) {
          hits.push(mnemonic);
        }
      }
    }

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

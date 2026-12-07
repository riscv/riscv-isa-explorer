/**
 * Reconciling a catalogue entry's version, state and ratification date with
 * the version riscv-unified-db currently lists (#734).
 *
 * The UDB sync used to fill these fields only when they were missing, so once
 * an entry had them no later freeze, version bump or ratification reached the
 * explorer. Zibi stayed at 0.7.0 frozen after UDB moved it to 1.0.0 ratified
 * and dropped 0.7.0, and every configuration exported with Zibi failed
 * `udb validate`. Now every run takes UDB's values.
 *
 * The one exception is the ISA manual, which outranks UDB on what is ratified:
 * UDB lagged on Sm 1.13 (riscv-unified-db#2740), and the catalogue was fixed by
 * hand from the manual. A value from UDB that would contradict the manual's
 * ratified list (src/isa-manual-status.json) is not written; the sync reports
 * it instead, and tests/manual-status.test.mjs keeps checking the catalogue.
 *
 * Pure: takes the entry, UDB's chosen version and the manual's version, and
 * touches no disk.
 */

const DATE = /^\d{4}-\d{2}$/;

/**
 * The version entry that best represents an extension's current status. UDB
 * lists versions oldest-first, so this is the newest ratified version if there
 * is one, else the newest version; null when the extension has no versions.
 */
function pickVersion(versions) {
  if (!Array.isArray(versions) || versions.length === 0) return null;
  const ratified = versions.filter((v) => v.state === 'ratified');
  const pool = ratified.length ? ratified : versions;
  return pool[pool.length - 1];
}

/** Whether two version strings name the same version ("1.0" and "1.0.0" do). */
function sameVersion(a, b) {
  const parts = (v) => {
    const p = String(v)
      .split('.')
      .map((n) => Number(n));
    while (p.length < 3) p.push(0);
    return p.join('.');
  };
  return parts(a) === parts(b);
}

/** major.minor of a version string ("1.13.0" -> "1.13", "2" -> "2.0"). */
function majorMinor(version) {
  const [major, minor] = String(version).split('.');
  return `${major}.${minor ?? '0'}`;
}

/**
 * The version the manual lists each catalogue id as ratified at, as a Map of
 * lower-case id -> version. A family row (zvl*) stands for every catalogue id
 * with that prefix, as in scripts/manual-status.mjs compareWithCatalogue().
 */
function manualVersions(manualStatus, catalogueIds) {
  const ids = catalogueIds.map((id) => id.toLowerCase());
  const out = new Map();
  for (const volume of Object.values(manualStatus?.volumes ?? {})) {
    for (const row of volume.ratified ?? []) {
      if (!row.id) continue;
      const id = row.id.toLowerCase();
      const members = id.endsWith('*') ? ids.filter((c) => c.startsWith(id.slice(0, -1))) : [id];
      for (const m of members) out.set(m, row.version);
    }
  }
  return out;
}

/**
 * Bring `entry` in line with UDB's version `ver` ({ version, state,
 * ratification_date }), unless that would contradict `manualVersion` (the
 * version the manual lists the extension as ratified at, or undefined).
 * Mutates `entry`. Returns { changes, held }: what changed, as
 * "field: old -> new" strings, and why nothing was written when the manual
 * outranks UDB (null otherwise).
 */
function reconcileStatus(entry, ver, manualVersion) {
  const changes = [];
  if (!ver) return { changes, held: null };
  const state = ver.state || undefined;
  // An unquoted `version: 2.1` parses as a number; the catalogue keeps strings.
  const version = ver.version ? String(ver.version) : undefined;
  const date = DATE.test(String(ver.ratification_date ?? ''))
    ? String(ver.ratification_date)
    : undefined;

  if (manualVersion) {
    const agrees =
      state === 'ratified' && version && majorMinor(version) === majorMinor(manualVersion);
    if (!agrees) {
      return {
        changes,
        held: `the manual lists it ratified at ${manualVersion}; UDB has ${version ?? 'no version'} ${state ?? 'with no state'}`,
      };
    }
  }

  const set = (field, value) => {
    if (value === undefined || entry[field] === value) return;
    changes.push(`${field}: ${entry[field] ?? '(none)'} -> ${value}`);
    entry[field] = value;
  };
  // Only a replaced version makes the old date wrong: an entry gaining its
  // first version keeps the date it already had.
  const versionChanged =
    Boolean(entry.version) && version !== undefined && !sameVersion(entry.version, version);
  set('version', version);
  set('state', state);
  if (entry.state === 'ratified' && date) {
    set('ratification_date', date);
  } else if (entry.state === 'ratified' && versionChanged && entry.ratification_date) {
    // UDB has no usable date for the new version ("unknown", null): the one
    // on the entry belongs to the version it replaced.
    changes.push(`ratification_date: ${entry.ratification_date} -> (none)`);
    delete entry.ratification_date;
  } else if (
    entry.state !== 'ratified' &&
    entry.ratification_date !== undefined &&
    state !== undefined
  ) {
    // A date belongs to a ratified version; one left over from before a
    // version change would label a draft as ratified on that date.
    changes.push(`ratification_date: ${entry.ratification_date} -> (none)`);
    delete entry.ratification_date;
  }
  return { changes, held: null };
}

module.exports = { majorMinor, manualVersions, pickVersion, reconcileStatus, sameVersion };

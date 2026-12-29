/*
 * The upstream-history dialog's logic (#649), kept out of the .jsx so the
 * tests can import it: which extensions it opens for, what Previous and Next
 * walk, the timeline's order, and the Progression chart's axis and labels.
 * The data is src/upstream-history-index.json (in the bundle) and
 * src/upstream-history.json (loaded when a dialog opens), both written by
 * scripts/sync_upstream_history.mjs.
 */

/** An extension has a history to open: collected, or a bundle whose parts were. */
export const hasHistory = (index, id) => Boolean(index[id]) && !index[id].listed;

/**
 * The set Previous and Next walk: a bundle's parts after its own overview, or
 * the extensions that landed in one commit. Null for an extension on its own.
 */
export function groupFor(index, root, current) {
  const parts = index[root]?.parts;
  if (parts) return { label: `${root} parts`, items: [root, ...parts] };
  const together = index[current]?.landedWith ?? [];
  if (!together.length) return null;
  return { label: 'Landed together', items: [current, ...together].sort() };
}

const DAY = 864e5;
export const day = (s) => Date.parse(`${s}T00:00:00Z`);
export const month = (s) => s.slice(0, 7);

/** "2y 03m", "5m" or "18 days" between two ISO dates. */
export function span(from, to) {
  const days = Math.round((day(to) - day(from)) / DAY);
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30.42);
  if (!years && !months) return `${days} days`;
  return years ? `${years}y ${String(months).padStart(2, '0')}m` : `${months}m`;
}

/**
 * The release that completes a bundle: its last part's. Null while any part's
 * release is unknown, since the bundle is only available once all of them are.
 */
export function bundleRelease(index, parts) {
  const releases = parts.map((p) => index[p]?.release);
  if (!releases.length || releases.some((r) => !r)) return null;
  return releases.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
}

/**
 * Earlier attempts, each version, applied and released, oldest first.
 * `project` names the releases (Linux, QEMU); `experimental` is a QEMU
 * extension's x- period (#700): when it became a plain switch, and in which
 * release.
 */
export function timelineItems(series, { project = 'Linux', experimental = null } = {}) {
  const qemu = project === 'QEMU';
  const until = experimental?.until ?? null;
  const items = [
    ...series.earlier.map((e) => ({
      kind: 'earlier',
      date: e.date,
      text: e.title,
      sub: `${e.authors.join(', ')}${e.postings > 1 ? `, ${e.postings} postings` : ''}`,
    })),
    ...series.versions.map((v) => ({
      kind: 'landed',
      date: v.date,
      text: v.version,
      sub: `${v.author}${v.resends ? `, resent ${v.resends}×` : ''}`,
      href: v.href,
    })),
    // A series still in review has neither row yet.
    ...(series.commit
      ? [
          {
            kind: 'applied',
            date: series.commit.applied,
            text: series.commit.committer ? `Applied by ${series.commit.committer}` : 'Applied',
            sub: experimental
              ? `${series.commit.sha}, ${qemu ? 'as an experimental x- switch' : 'experimental'}`
              : series.commit.sha,
          },
        ]
      : series.merged
        ? [
            {
              kind: 'applied',
              date: series.merged.applied,
              text: `Merged, not in ${project === 'LLVM' ? 'an' : 'a'} ${project} release yet`,
              sub: series.merged.commit,
            },
          ]
        : []),
    ...(series.release
      ? [
          {
            kind: 'release',
            date: series.release.date,
            text: `Released in ${project} ${series.release.version}`,
          },
        ]
      : []),
    ...(until
      ? [
          {
            kind: 'promoted',
            date: until.applied,
            text: qemu ? 'Became a plain switch' : 'Graduated from experimental',
            sub: `${until.commit} ${until.subject}`,
          },
          ...(until.release
            ? [
                {
                  kind: 'release',
                  date: until.release.date,
                  text: qemu
                    ? `Released as a plain switch in ${project} ${until.release.version}`
                    : `Released as non-experimental in ${project} ${until.release.version}`,
                },
              ]
            : []),
        ]
      : []),
  ];
  // Stable: on one day, an attempt before a version before applied before released.
  const rank = { earlier: 0, landed: 1, applied: 2, promoted: 3, release: 4 };
  return items
    .map((it, i) => ({ it, i }))
    .sort(
      (a, b) =>
        a.it.date.localeCompare(b.it.date) || rank[a.it.kind] - rank[b.it.kind] || a.i - b.i,
    )
    .map(({ it }) => it);
}

/**
 * The Progression chart's time axis: it fits the data with a little room
 * either side, draws year lines, quarter lines under four years and quarter
 * names under eighteen months, and the first label always names its year.
 * Returns the ticks and the x() mapping onto [left, width - right].
 */
export function progressionAxis(
  firstDates,
  lastDates,
  { width = 1000, left = 96, right = 72 } = {},
) {
  const tFirst = Math.min(...firstDates.map(day));
  const tLast = Math.max(...lastDates.map(day));
  const pad = Math.max(30 * DAY, (tLast - tFirst) * 0.04);
  const t0 = tFirst - pad;
  const t1 = tLast + pad;
  const years = (t1 - t0) / (365.25 * DAY);
  const xt = (t) => left + ((t - t0) / (t1 - t0)) * (width - left - right);
  const ticks = [];
  const yearStep = years > 8 ? 2 : 1;
  for (let y = new Date(t0).getUTCFullYear(); y <= new Date(t1).getUTCFullYear(); y += 1)
    for (const m of [0, 3, 6, 9]) {
      const t = Date.UTC(y, m, 1);
      if (t < t0 || t > t1 || (m && years >= 4)) continue;
      let label = null;
      if (m === 0) label = y % yearStep === 0 ? String(y) : null;
      else if (years < 1.5) label = ['', 'Apr', 'Jul', 'Oct'][m / 3];
      ticks.push({ t, major: m === 0, label });
    }
  const firstLabel = ticks.find((k) => k.label);
  if (firstLabel && !firstLabel.major)
    firstLabel.label = `${new Date(firstLabel.t).getUTCFullYear()} ${firstLabel.label}`;
  else if (ticks.length && firstLabel && xt(firstLabel.t) - xt(ticks[0].t) > 80)
    ticks[0].label = String(new Date(ticks[0].t).getUTCFullYear());
  return { t0, t1, ticks, xt, x: (s) => xt(day(s)) };
}

/**
 * The dates printed under a lane, most important first: a date that would
 * land within `gap` of one already placed is left out.
 */
export function placeDates(points, gap = 52) {
  const placed = [];
  for (const p of points) if (placed.every((q) => Math.abs(q.at - p.at) > gap)) placed.push(p);
  return placed;
}

const list = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0];

/**
 * The Ask AI question while the history dialog shows `id`: about the
 * extension, its specification and its family, never the kernel thread or
 * the people in it, which the specifications kapa answers from do not cover.
 * Named by id and with "RISC-V", as the panel's own question is (askAi.js).
 */
export function historyQuestion(index, id) {
  const entry = index[id] ?? {};
  if (entry.parts?.length)
    return `Explain the RISC-V ${id} extension and its parts ${list(entry.parts)}.`;
  if (entry.landedWith?.length)
    return `Explain the RISC-V ${id} extension and how it relates to ${list(entry.landedWith)}.`;
  return `Explain the RISC-V ${id} extension and the specification that defines it.`;
}

/** Lane names are 13px JetBrains Mono: about this many chart units a character. */
const LABEL_CHAR = 8.2;
/** The longest lane name, in characters, before it is shortened. */
export const LABEL_MAX = 22;

/**
 * A lane's name: its extensions, as many as fit in LABEL_MAX characters,
 * then "+N" for the rest ("Za64rs +2"). The full list goes in the lane's title.
 */
export function laneLabel(members) {
  const all = members.join(', ');
  if (all.length <= LABEL_MAX) return all;
  for (let k = members.length - 1; k >= 1; k -= 1) {
    const label = `${members.slice(0, k).join(', ')} +${members.length - k}`;
    if (label.length <= LABEL_MAX) return label;
  }
  return `${members[0]} +${members.length - 1}`;
}

/** The left column the lane names need, so none runs into its bar: 96 units at least. */
export function labelColumn(labels) {
  const longest = Math.max(0, ...labels.map((l) => l.length));
  return Math.max(96, Math.ceil(12 + longest * LABEL_CHAR + 16));
}

/**
 * Where a series was reviewed: a curated archive name, a mailing list on lore
 * or sourceware, or LLVM's Phabricator / GitHub reviews. Falls back to `fallback`.
 */
export function archiveOf(series, fallback) {
  if (series.archive) return series.archive;
  const sources = new Set(
    series.versions
      .map((v) => {
        const href = v.href ?? '';
        const list = href.match(
          /^https:\/\/(?:lore\.kernel\.org|inbox\.sourceware\.org)\/([\w.-]+)\//,
        )?.[1];
        if (list) return list === 'all' ? null : list;
        if (/^https:\/\/reviews\.llvm\.org\//.test(href)) return 'Phabricator';
        if (/^https:\/\/github\.com\/llvm\/llvm-project\/pull\//.test(href)) return 'GitHub';
        return null;
      })
      .filter(Boolean),
  );
  return sources.size === 1 ? [...sources][0] : fallback;
}

/**
 * The cards at the top of a landed history (#706), most useful first: the
 * release a reader can rely on, with the QEMU option that turns it on; for
 * an extension that arrived as an "x-" switch, that period and its option;
 * how long from first patch to the release that counts; how long the series
 * took; and its versions and review together.
 * Each card is { value, label, code? }; `code` is an option to show as code.
 * `switchNow` is QEMU's switch today (null when it has none: an internal
 * extension, or Linux, which has no switches); `list` is the archive the
 * versions were found on; `today` is YYYY-MM-DD.
 */
export function statCards({ h, project, list, experimental = null, switchNow, today }) {
  const qemu = project === 'QEMU';
  // Sv32 exists only on RV32; every other switch is shown on rv64.
  const option = (sw) => (qemu && sw ? `-cpu ${sw === 'sv32' ? 'rv32' : 'rv64'},${sw}=on` : null);
  const until = experimental?.until ?? null;
  const stillExperimental = Boolean(experimental) && !until;
  // The release that counts: where it stopped being experimental, else the first.
  const counts = experimental ? (until?.release ?? null) : h.release;
  const cards = [];
  if (stillExperimental) {
    const code = option(experimental.switch ?? switchNow);
    cards.push({
      value: 'Experimental',
      label: code
        ? `since ${project} ${h.release.version} (${h.release.date}); enable with`
        : `since ${project} ${h.release.version} (${h.release.date})`,
      code,
    });
  } else if (counts)
    cards.push({
      value: `${project} ${counts.version}`,
      label: !qemu
        ? `first release with it, ${counts.date}`
        : switchNow
          ? `released ${counts.date}; enable with`
          : `released ${counts.date}; always on, no switch`,
      code: qemu ? option(switchNow) : null,
    });
  else
    cards.push({
      value: `${project} ${h.release.version}`,
      label: `experimental from ${h.release.date}; ${qemu ? 'a plain switch' : 'non-experimental'} in the next release`,
      code: null,
    });
  if (experimental && until) {
    const code = option(experimental.switch);
    cards.push({
      value: `Experimental in ${h.release.version}`,
      label: code ? `from ${h.release.date}, as` : `from ${h.release.date}`,
      code,
    });
  }
  const end = counts?.date ?? today;
  cards.push({
    value: span(h.firstPatch, end),
    label: counts ? `first patch to ${project} ${counts.version}` : 'first patch to today',
  });
  cards.push({
    value: span(h.versions[0].date, h.commit.applied),
    label: 'series posted to applied',
  });
  cards.push({
    value: `${h.versions.length} version${h.versions.length === 1 ? '' : 's'}`,
    // What was found, not a claim of completeness.
    label: `found on ${archiveOf(h, list)}; ${h.review.replies} review replies from ${h.review.people} ${h.review.people === 1 ? 'person' : 'people'}${h.partial ? '; the archive lacks some versions' : ''}`,
  });
  return cards;
}

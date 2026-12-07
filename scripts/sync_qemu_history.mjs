#!/usr/bin/env node
/*
 * How each extension got into QEMU (#700), as scripts/sync_upstream_history.mjs
 * collects it for Linux: the commit that first made the extension selectable,
 * the patch series behind it, its versions and review, and the release. QEMU
 * adds one milestone Linux has no tier for: many extensions arrive as an
 * experimental "x-" switch and become plain switches later.
 *
 *   node scripts/sync_qemu_history.mjs <qemu>            # every extension QEMU lists
 *   node scripts/sync_qemu_history.mjs <qemu> Zacas V    # just these (data for others is kept)
 *
 * <qemu> is a clone of QEMU; a blobless one is enough:
 *   git clone --filter=blob:none --no-checkout https://gitlab.com/qemu-project/qemu.git ../qemu
 *
 * Sources, all public:
 *   - The QEMU clone (scripts/qemu-git.mjs): the commits that change which
 *     extensions target/riscv/cpu.c names, their trailers, and the first
 *     release tag containing each. A commit's Message-ID trailer names the
 *     patch it was applied from, so its cover letter names the series.
 *   - lore.kernel.org's qemu-riscv list (the series are copied to qemu-devel),
 *     searched and grouped as for Linux (scripts/upstream-history-lib.mjs).
 *
 * Writes src/upstream-history-qemu.json and src/upstream-history-qemu-index.json,
 * in the Linux files' shape. AI summaries already there are kept.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  commitAt,
  currentSwitches,
  currentTable,
  firstRelease,
  messageIdOf,
  QEMU_RENAMES,
  tableCommits,
} from './qemu-git.mjs';
import { coverOf, isBulk, title } from './upstream-history-lib.mjs';
import {
  catalogueIds,
  keptSummary,
  LORE_ARCHIVE,
  pendingHistory,
  seriesHistory,
  thread,
  writeData,
} from './sync_upstream_history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const QEMU_DATA = path.join(ROOT, 'src', 'upstream-history-qemu.json');
export const QEMU_INDEX = path.join(ROOT, 'src', 'upstream-history-qemu-index.json');
const LIST = 'qemu-riscv';

/** The cover-letter title of the series the commit's Message-ID trailer points into. */
async function appliedCoverTitle(message) {
  const id = messageIdOf(message);
  if (!id) return null;
  const messages = await thread(`https://lore.kernel.org/all/${encodeURIComponent(id)}/`);
  const cover = coverOf(messages, id);
  // Without "target/riscv:", which some cover letters carry and the series'
  // grouped title may not ("Add support for 'B' extension").
  return cover ? title(cover.subject).replace(PREFIX, '') : null;
}

const PREFIX = /^\s*((target\/)?(riscv|risc-v)(\/[\w./-]+)?\s*:\s*)+/i;

export const qemuProject = (qemu) => ({
  archive: LORE_ARCHIVE,
  list: LIST,
  fallbackList: 'all',
  prefix: PREFIX,
  coverTitle: appliedCoverTitle,
  firstRelease: (sha) => firstRelease(qemu, sha),
});

/**
 * QEMU's RISC-V port (#710): Michael Clark's "RISC-V QEMU Port Submission",
 * v1 to v8 on qemu-devel, merged for 2.12. The base letters, both widths and
 * the paging modes were there from the start (2.12's cpu.c sets the misa
 * letters; its op_helper.c accepts Sv32 on RV32 and Sv39, Sv48 and Sv57 on
 * RV64), long before QEMU 4.1 listed the letters as switches, ten at once.
 */
const PORT = {
  title: 'RISC-V QEMU Port Submission',
  list: 'qemu-devel', // before qemu-riscv existed
  sha: 'dc5bd18fa57254e4b8597747c2100c92a55fc409', // RISC-V CPU Core Definition, QEMU 2.12
  adds: ['A', 'C', 'D', 'F', 'M', 'S', 'U', 'RV32I', 'RV64I', 'Sv32', 'Sv39', 'Sv48', 'Sv57'],
  why: 'In QEMU since its RISC-V port (2.12, 2018); the letters became switches only in 4.1, ten at once',
};

/**
 * Histories the table cannot give, as scripts/upstream-curated.mjs names them
 * for Linux: the port, and B. QEMU's "x-b" of 2020 was the draft
 * bit-manipulation extension, dropped in 2021 for Zba/Zbb/Zbc/Zbs; today's B
 * came with its own series. An entry with a `title` names its series; without
 * one, the commit's own trailer and subject find it.
 */
export const QEMU_CURATED = {
  ...Object.fromEntries(PORT.adds.map((id) => [id, PORT])),
  B: {
    sha: '2317ba9fa7f39402fec17847afe11b99e361d9a0', // target/riscv: Add infrastructure for 'B' MISA extension
    adds: ['B'],
    promoted: '73ef14b1277d4c9d79bfe7cb080c09ddba18044f', // Remove experimental prefix from "B" extension
    why: 'The 2020 x-b was the draft B, removed for Zba/Zbb/Zbc/Zbs; ratified B arrived as x-b in 9.0',
  },
};

/**
 * Extensions QEMU supports without a table entry, so they are neither
 * collected nor "not in QEMU yet": privileged-spec versions are the
 * priv_spec setting, and Zjpm is its parts (Ssnpm, Smnpm, Smmpm, Sspm,
 * Supm), which are collected. The paging modes the port brought are curated.
 */
export const QEMU_PROVIDED = {
  Sm1p11: 'priv_spec',
  Sm1p12: 'priv_spec',
  Sm1p13: 'priv_spec',
  Ss1p11: 'priv_spec',
  Ss1p12: 'priv_spec',
  Ss1p13: 'priv_spec',
  Zjpm: 'its parts',
};

/**
 * The switches an extension's entry records (#706): the one a user types
 * today (`switch`, null when QEMU has none, as for an internal extension),
 * and for one that arrived as "x-", the switch it arrived as. From the
 * table's history; B's arrival is curated.
 */
export function qemuSwitches(qemu, commits = tableCommits(qemu)) {
  const now = currentSwitches(qemu);
  const arrivedAs = new Map();
  for (const c of commits) for (const a of c.adds) arrivedAs.set(a.id, a.option ?? null);
  arrivedAs.set('b', 'x-b');
  return (token) => ({ now: now.get(token) ?? null, arrivedAs: arrivedAs.get(token) ?? null });
}

/** Writes the switches into data already collected, leaving everything else as it is. */
export function addSwitches(data, switches) {
  for (const [id, e] of Object.entries(data.extensions)) {
    const s = switches(id.toLowerCase());
    e.switch = s.now;
    if (e.experimental) e.experimental.switch = s.arrivedAs;
  }
  return data;
}

const emptyData = () => ({ series: {}, extensions: {}, listed: {}, bundles: {}, pending: {} });
const applied = (c) => c.commit.committer.date.slice(0, 10);

export async function main([qemu, ...argv] = process.argv.slice(2)) {
  if (!qemu || !fs.existsSync(path.join(qemu, '.git')))
    throw new Error('usage: sync_qemu_history.mjs <path to a QEMU clone> [extension ...]');
  const ids = catalogueIds();
  const support = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'toolchain-support.json'), 'utf8'),
  );
  const wanted = argv.length ? new Set(argv.map((a) => a.toLowerCase())) : null;
  const previous = fs.existsSync(QEMU_DATA)
    ? JSON.parse(fs.readFileSync(QEMU_DATA, 'utf8'))
    : emptyData();
  const data = wanted ? previous : emptyData();
  for (const key of Object.keys(emptyData())) data[key] ??= {};
  const project = qemuProject(qemu);

  const commits = tableCommits(qemu);
  const firstCommit = new Map();
  const promotedBy = new Map();
  for (const c of commits) {
    for (const a of c.adds) firstCommit.set(a.id, { commit: c, tier: a.tier });
    for (const id of c.promotes) promotedBy.set(id, c);
  }
  const listedNow = currentTable(qemu);
  const report = { collected: [], listed: [], missing: [], pending: [] };
  const failed = new Map();
  const done = new Set();
  const only = (id, form) => {
    for (const key of ['extensions', 'listed', 'bundles', 'pending'])
      if (key !== form) delete data[key][id];
  };

  // What cpu.c names, and what is curated without a name there (RV64I, the
  // paging modes): those are plain parts of QEMU, not switches.
  const tokens = new Map(listedNow);
  for (const id of Object.keys(QEMU_CURATED))
    if (!tokens.has(id.toLowerCase())) tokens.set(id.toLowerCase(), 'supported');
  for (const [token, now] of tokens) {
    const id = ids.get(token);
    if (!id || (wanted && !wanted.has(token))) continue;
    const curated = QEMU_CURATED[id];
    const first = curated
      ? {
          commit: {
            ...commitAt(qemu, curated.sha),
            adds: curated.adds.map((x) => ({ id: x.toLowerCase() })),
          },
          tier: curated.promoted ? 'experimental' : 'supported',
        }
      : firstCommit.get(token);
    if (!first) {
      report.missing.push(`${id} (no commit adds it)`);
      continue;
    }
    const { commit, tier } = first;
    const addIds = commit.adds.map((a) => a.id);
    if (!curated && isBulk(addIds)) {
      only(id, 'listed');
      data.listed[id] = {
        release: project.firstRelease(commit.sha),
        others: addIds.length - 1,
        commit: commit.sha.slice(0, 12),
      };
      report.listed.push(id);
      continue;
    }
    const key = commit.sha.slice(0, 12);
    if (failed.has(key)) {
      report.missing.push(`${id} (${failed.get(key)})`);
      continue;
    }
    // What this commit added first and is in the catalogue: its history is shared.
    const adds = addIds.filter((x) => ids.has(x)).map((x) => ids.get(x));
    if (!done.has(key)) {
      done.add(key);
      const h = await seriesHistory(
        { ...commit, adds: adds.map((x) => x.toLowerCase()) },
        { project, curated: curated?.title ? curated : null },
      );
      if (h.missing === 'applied, not in a release yet') {
        // Merged for the next QEMU release: shown as Linux shows Zic64b before 7.4.
        const p = await pendingHistory(id, LIST);
        if (p) {
          only(id, 'pending');
          data.pending[id] = {
            ...p,
            merged: { commit: key, applied: applied(commit) },
            ai: keptSummary(previous.pending?.[id], p),
          };
          report.pending.push(id);
          done.delete(key);
          continue;
        }
      }
      if (h.missing) {
        failed.set(key, h.missing);
        report.missing.push(`${id} (${h.missing})`);
        continue;
      }
      data.series[key] = { ...h, adds, ai: keptSummary(previous.series?.[key], h) };
    }
    const promoted = curated
      ? curated.promoted && commitAt(qemu, curated.promoted)
      : promotedBy.get(token);
    only(id, 'extensions');
    data.extensions[id] = {
      series: key,
      landedWith: adds.filter((x) => x !== id),
      // Arrived as an "x-" switch: when it became a plain one, if it has.
      ...(tier === 'experimental'
        ? {
            experimental: promoted
              ? {
                  until: {
                    commit: promoted.sha.slice(0, 12),
                    subject: promoted.commit.message.split('\n')[0],
                    applied: applied(promoted),
                    release: project.firstRelease(promoted.sha),
                  },
                }
              : { until: null },
          }
        : {}),
      ...(now === 'internal' ? { internal: true } : {}),
    };
    report.collected.push(id);
  }

  // Extensions QEMU has no entry for: the series working towards them. One
  // QEMU provides without naming it (Zvl*b through V, Sv39 as a satp mode,
  // as the toolchain data records) is not "not in QEMU".
  const named = new Set([...tokens.keys()].map((t) => ids.get(t)).filter(Boolean));
  const renamed = new Set(Object.values(QEMU_RENAMES).flat());
  for (const id of [...new Set(ids.values())].sort()) {
    if (named.has(id) || id.length < 2 || renamed.has(id.toLowerCase()) || QEMU_PROVIDED[id])
      continue;
    if (wanted && !wanted.has(id.toLowerCase())) continue;
    if (support.extensions[id.toLowerCase()]?.qemu) continue;
    for (const key of ['extensions', 'listed', 'bundles']) delete data[key][id];
    const before = previous.pending?.[id];
    const p = await pendingHistory(id, LIST);
    if (p) {
      data.pending[id] = { ...p, merged: null, ai: keptSummary(before, p) };
      report.pending.push(id);
    } else delete data.pending[id];
  }

  for (const e of Object.values(data.extensions))
    e.landedWith = e.landedWith.filter(
      (o) => !data.extensions[o] || data.extensions[o].series === e.series,
    );
  for (const [id, e] of Object.entries(data.extensions))
    if (!data.series[e.series]) delete data.extensions[id];
  const used = new Set(Object.values(data.extensions).map((e) => e.series));
  for (const key of Object.keys(data.series)) if (!used.has(key)) delete data.series[key];

  addSwitches(data, qemuSwitches(qemu, commits));
  writeData(data, { file: QEMU_DATA, index: QEMU_INDEX });
  console.log(
    `collected ${report.collected.length}, in review ${report.pending.length}, listed only ${report.listed.length}, not found ${report.missing.length}${report.missing.length ? `: ${report.missing.join(', ')}` : ''}`,
  );
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(2);
  });
}

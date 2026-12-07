#!/usr/bin/env node
/*
 * How each extension got into GCC (#708), as scripts/sync_upstream_history.mjs
 * collects it for Linux and scripts/sync_qemu_history.mjs does for QEMU: the
 * commit that added the extension, the patch series behind it on
 * gcc-patches@gcc.gnu.org, its versions and review, and the first
 * releases/gcc-N.1.0 tag containing it.
 *
 *   node scripts/sync_gcc_history.mjs <gcc>            # every extension GCC lists
 *   node scripts/sync_gcc_history.mjs <gcc> Zacas V    # just these (others kept)
 *
 * <gcc> is a clone of GCC; a blobless one is enough:
 *   git clone --filter=blob:none --no-checkout https://github.com/gcc-mirror/gcc.git ../gcc
 *
 * Sources, all public:
 *   - The GCC clone (scripts/gcc-git.mjs): commits adding extensions to
 *     gcc/common/config/riscv/riscv-common.c{,c} and
 *     gcc/config/riscv/riscv-ext.def, and the first releases/gcc-N.1.0 tag
 *     containing each.
 *   - inbox.sourceware.org's gcc-patches public-inbox archive, queried via
 *     scripts/sync_upstream_history.mjs with project.archive set to
 *     https://inbox.sourceware.org.
 *
 * Writes src/upstream-history-gcc.json and src/upstream-history-gcc-index.json,
 * in the same shape as Linux's and QEMU's files. AI summaries already there are kept.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commitAt, currentTable, firstRelease, tableCommits } from './gcc-git.mjs';
import { isBulk, isConsumer } from './upstream-history-lib.mjs';
import {
  catalogueIds,
  keptSummary,
  pendingHistory,
  seriesHistory,
  writeData,
} from './sync_upstream_history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GCC_DATA = path.join(ROOT, 'src', 'upstream-history-gcc.json');
export const GCC_INDEX = path.join(ROOT, 'src', 'upstream-history-gcc-index.json');
export const GCC_ARCHIVE = 'https://inbox.sourceware.org';
const LIST = 'gcc-patches';
const PREFIX = /^\s*(?:riscv|risc-v)\s*:\s*/i;

export const gccProject = (gcc) => ({
  archive: GCC_ARCHIVE,
  list: LIST,
  fallbackList: null,
  prefix: PREFIX,
  searchSlackMs: 5 * 60_000,
  coverTitle: () => null,
  firstRelease: (sha) => firstRelease(gcc, sha),
});

/**
 * GCC's initial RISC-V port (09cae7507d9, GCC 7.1.0, Feb 2017): supported the
 * base integer ISAs and M, A, F, D, C in riscv_parse_arch_string() almost four
 * years before riscv_ext_version_table[] (4b81528241c, Nov 2020) gave them
 * table entries all at once alongside Zicsr/Zifencei.
 */
const PORT = {
  title: 'RISC-V Port: gcc',
  sha: '09cae7507d9e88f2b05cf3a9404bf181e65ccbac',
  adds: ['A', 'C', 'D', 'F', 'M', 'RV32I', 'RV64I'],
  why: 'In GCC since its initial RISC-V port (GCC 7.1, 2017); riscv_ext_version_table[] backfilled them in Nov 2020',
};

const RV32E = {
  sha: '09baee1ab152afb0466c00ce87f0d681f2a50e21',
  adds: ['RV32E'],
  why: 'RV32E was added to riscv_parse_arch_string() before riscv_ext_version_table[] existed',
};

const RV64E = {
  sha: '006e90e13441c3716b40616282b200a0ef689376',
  adds: ['RV64E'],
  why: 'riscv-ext.def lists only "e"; RV64E support landed later for GCC 14',
};

const ZICSR_ZIFENCEI = {
  sha: 'b03be74bad08c382da47e048007a78fa3fb4ef49',
  adds: ['Zicsr', 'Zifencei'],
  why: 'Added to riscv_ext_flag_table a week before riscv_ext_version_table[] was created',
};

const ZK = {
  title: 'RISC-V: add gcc support for Scalar Cryptography',
  sha: '0962bff477a3d5134cb1ac23852da694529725e0',
  adds: ['Zk', 'Zkn', 'Zks'],
  why: 'Added to riscv_implied_info in Dec 2021 in the Scalar Cryptography series (v1.0.0-rc5/rc6); riscv_ext_version_table[] added them three months later',
};

const ZVFOFP8MIN = {
  title: 'RISC-V: Add Zvfofp8min intrinsic support',
  sha: '8bef821de3b31cda42c3b8a37008a7ea598c6c6c',
  adds: ['Zvfofp8min'],
  why: "Patch 1/8 of Lino Hsing-Yu Peng's Zvfofp8min series merged on trunk ahead of GCC 17; curated to separate it from an unrelated 2025 zvfbfa/zvfofp8min intrinsic posting",
};

/**
 * Histories the extension version/def tables alone cannot date accurately:
 * the initial port (A, C, D, F, M, RV32I, RV64I), RV32E, RV64E,
 * Zicsr/Zifencei (before riscv_ext_version_table[]), Zk/Zkn/Zks (before
 * their version-table backfill), and Zvfofp8min (merged ahead of GCC 17 in
 * a series whose title contains "intrinsic").
 */
export const GCC_CURATED = {
  ...Object.fromEntries(PORT.adds.map((id) => [id, PORT])),
  RV32E,
  RV64E,
  ...Object.fromEntries(ZICSR_ZIFENCEI.adds.map((id) => [id, ZICSR_ZIFENCEI])),
  ...Object.fromEntries(ZK.adds.map((id) => [id, ZK])),
  Zvfofp8min: ZVFOFP8MIN,
};

/**
 * Extensions GCC implies/knows structurally without a table entry, or
 * privilege-spec versions / mode names rather than -march extension tokens.
 */
export const GCC_PROVIDED = {
  Sm: 'privilege mode',
  Sm1p11: 'priv_spec',
  Sm1p12: 'priv_spec',
  Sm1p13: 'priv_spec',
  Ss1p11: 'priv_spec',
  Ss1p12: 'priv_spec',
  Ss1p13: 'priv_spec',
};

const emptyData = () => ({ series: {}, extensions: {}, listed: {}, bundles: {}, pending: {} });
const applied = (c) => c.commit.committer.date.slice(0, 10);

export async function main([gcc, ...argv] = process.argv.slice(2)) {
  if (!gcc || !fs.existsSync(path.join(gcc, '.git')))
    throw new Error('usage: sync_gcc_history.mjs <path to a GCC clone> [extension ...]');
  const ids = catalogueIds();
  const support = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'toolchain-support.json'), 'utf8'),
  );
  const wanted = argv.length ? new Set(argv.map((a) => a.toLowerCase())) : null;
  const previous = fs.existsSync(GCC_DATA)
    ? JSON.parse(fs.readFileSync(GCC_DATA, 'utf8'))
    : emptyData();
  const data = wanted ? previous : emptyData();
  for (const key of Object.keys(emptyData())) data[key] ??= {};
  const project = gccProject(gcc);

  const commits = tableCommits(gcc);
  const firstCommit = new Map();
  for (const c of commits) for (const name of c.adds) firstCommit.set(name, c);

  const listedNow = currentTable(gcc);
  const report = { collected: [], listed: [], missing: [], pending: [] };
  const failed = new Map();
  const done = new Set();
  const only = (id, form) => {
    for (const key of ['extensions', 'listed', 'bundles', 'pending'])
      if (key !== form) delete data[key][id];
  };

  const tokens = new Set(listedNow);
  for (const id of Object.keys(GCC_CURATED)) tokens.add(id.toLowerCase());
  for (const token of tokens) {
    const id = ids.get(token);
    if (!id || (wanted && !wanted.has(token))) continue;
    const curated = GCC_CURATED[id];
    const commit = curated
      ? {
          ...commitAt(gcc, curated.sha),
          adds: curated.adds.map((x) => x.toLowerCase()),
        }
      : firstCommit.get(token);
    if (!commit) {
      report.missing.push(`${id} (no commit adds it)`);
      continue;
    }
    if (!curated && isBulk(commit.adds)) {
      only(id, 'listed');
      data.listed[id] = {
        release: project.firstRelease(commit.sha),
        others: commit.adds.length - 1,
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
    const adds = commit.adds.filter((x) => ids.has(x)).map((x) => ids.get(x));
    if (!done.has(key)) {
      done.add(key);
      const h = await seriesHistory(
        { ...commit, adds: adds.map((x) => x.toLowerCase()) },
        { project, curated: curated?.title ? curated : null },
      );
      if (h.missing === 'applied, not in a release yet') {
        const p =
          h.pending && (curated || !isConsumer(h.pending.title))
            ? h.pending
            : await pendingHistory(id, LIST, GCC_ARCHIVE, []);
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
    only(id, 'extensions');
    data.extensions[id] = {
      series: key,
      landedWith: adds.filter((x) => x !== id),
    };
    report.collected.push(id);
  }

  // Extensions GCC does not list: look for patch series posted on gcc-patches.
  const named = new Set([...tokens].map((t) => ids.get(t)).filter(Boolean));
  for (const id of [...new Set(ids.values())].sort()) {
    if (named.has(id) || id.length < 2 || GCC_PROVIDED[id]) continue;
    if (wanted && !wanted.has(id.toLowerCase())) continue;
    if (support.extensions[id.toLowerCase()]?.gcc) continue;
    for (const key of ['extensions', 'listed', 'bundles']) delete data[key][id];
    const before = previous.pending?.[id];
    const p = await pendingHistory(id, LIST, GCC_ARCHIVE, []);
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

  writeData(data, { file: GCC_DATA, index: GCC_INDEX });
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

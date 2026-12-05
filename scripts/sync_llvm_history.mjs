#!/usr/bin/env node
/*
 * How each extension got into LLVM/Clang, following the same structure as
 * scripts/sync_qemu_history.mjs and scripts/sync_upstream_history.mjs: the
 * commit that first added the extension to RISCVFeatures.td, any promotion from
 * experimental to supported, the GitHub PR or Phabricator review reference,
 * and the first llvmorg-X.Y.Z release tag containing it.
 *
 *   node scripts/sync_llvm_history.mjs <llvm-project>            # every extension
 *   node scripts/sync_llvm_history.mjs <llvm-project> Zacas V    # subset (others kept)
 *
 * <llvm-project> is a clone of llvm/llvm-project; a blobless one is enough:
 *   git clone --filter=blob:none --no-checkout https://github.com/llvm/llvm-project.git ../llvm-project
 *
 * Writes src/upstream-history-llvm.json and src/upstream-history-llvm-index.json
 * in the same shape as the Linux and QEMU files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { differentialOf, firstRelease, prNumberOf, tableCommits } from './llvm-git.mjs';
import { isBulk } from './upstream-history-lib.mjs';
import { catalogueIds, keptSummary, writeData } from './sync_upstream_history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LLVM_DATA = path.join(ROOT, 'src', 'upstream-history-llvm.json');
export const LLVM_INDEX = path.join(ROOT, 'src', 'upstream-history-llvm-index.json');

const emptyData = () => ({ series: {}, extensions: {}, listed: {}, bundles: {}, pending: {} });
const appliedDate = (c) => c.commit.committer.date.slice(0, 10);
const subjectOf = (c) => (c.commit.message.split('\n', 1)[0] ?? '').trim();

export const llvmProject = (llvm) => ({
  firstRelease: (sha) => firstRelease(llvm, sha),
});

/** Build series metadata from a single LLVM commit (PR or Phabricator link + release). */
export function buildLlvmSeries(commit, adds, release) {
  const pr = prNumberOf(commit.commit.message);
  const diff = differentialOf(commit.commit.message);
  const url = pr
    ? `https://github.com/llvm/llvm-project/pull/${pr}`
    : diff
      ? `https://reviews.llvm.org/${diff}`
      : `https://github.com/llvm/llvm-project/commit/${commit.sha}`;
  const applied = appliedDate(commit);
  return {
    title: subjectOf(commit),
    url,
    pr,
    differential: diff,
    firstPatch: applied,
    earlier: [],
    versions: [],
    review: { replies: 0, people: 0 },
    people: {
      author: commit.commit.author.name,
      coDevelopedBy: [],
      seriesAuthors: [],
      reviewedBy: [],
      ackedBy: [],
      testedBy: [],
    },
    commit: {
      sha: commit.sha.slice(0, 12),
      applied,
      committer: commit.commit.committer.name,
    },
    author: commit.commit.author.name,
    release,
    adds,
  };
}

export async function main([llvm, ...argv] = process.argv.slice(2)) {
  if (!llvm || !fs.existsSync(path.join(llvm, '.git'))) {
    throw new Error('usage: sync_llvm_history.mjs <path to an llvm-project clone> [extension ...]');
  }
  const ids = catalogueIds();
  const wanted = argv.length ? new Set(argv.map((a) => a.toLowerCase())) : null;
  const previous = fs.existsSync(LLVM_DATA)
    ? JSON.parse(fs.readFileSync(LLVM_DATA, 'utf8'))
    : emptyData();
  const data = wanted ? previous : emptyData();
  for (const key of Object.keys(emptyData())) data[key] ??= {};

  const project = llvmProject(llvm);
  const commits = tableCommits(llvm);
  const firstCommit = new Map();
  const promotedBy = new Map();
  for (const c of commits) {
    for (const a of c.adds) firstCommit.set(a.id, { commit: c, tier: a.tier });
    for (const id of c.promotes) promotedBy.set(id, c);
  }

  const only = (id, form) => {
    for (const key of ['extensions', 'listed', 'bundles', 'pending']) {
      if (key !== form) delete data[key][id];
    }
  };

  for (const [token, first] of firstCommit) {
    const id = ids.get(token);
    if (!id || (wanted && !wanted.has(token))) continue;
    const { commit, tier } = first;
    const addIds = commit.adds.map((a) => a.id);
    const release = project.firstRelease(commit.sha);
    if (!release) continue; // merged on main, not in an llvmorg-X.Y.Z release yet
    const key = commit.sha.slice(0, 12);

    if (isBulk(addIds)) {
      only(id, 'listed');
      data.listed[id] = { release, others: addIds.length - 1, commit: key };
      continue;
    }

    const adds = addIds.filter((x) => ids.has(x)).map((x) => ids.get(x));
    if (!data.series[key]) {
      const h = buildLlvmSeries(commit, adds, release);
      data.series[key] = { ...h, ai: keptSummary(previous.series?.[key], h) };
    }

    const promoted = promotedBy.get(token);
    const promotedRelease = promoted ? project.firstRelease(promoted.sha) : null;
    only(id, 'extensions');
    data.extensions[id] = {
      series: key,
      status: promoted ? 'supported' : tier,
      ...(tier === 'experimental' && {
        experimental: {
          commit: key,
          applied: appliedDate(commit),
          release,
          ...(promoted && {
            until: {
              commit: promoted.sha.slice(0, 12),
              applied: appliedDate(promoted),
              subject: subjectOf(promoted),
              release: promotedRelease,
            },
          }),
        },
      }),
    };
  }

  writeData(data, { file: LLVM_DATA, index: LLVM_INDEX });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

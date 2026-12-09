#!/usr/bin/env node
/*
 * How each extension got into LLVM/Clang (#709), parallel to Linux (#649),
 * QEMU (#700), and GCC (#708): the commit that added it to
 * llvm/lib/Target/RISCV/RISCV.td or RISCVFeatures.td, when an experimental
 * extension graduated from `-menable-experimental-extensions`, the review on
 * Phabricator (pre-Sept 2023) or GitHub PRs (post-Sept 2023), and the first
 * llvmorg-N.(0|1).0 release (including release-branch backports).
 *
 *   node scripts/sync_llvm_history.mjs <llvm>            # full collection
 *   node scripts/sync_llvm_history.mjs <llvm> --weekly   # skip re-scraping committed Phabricator series
 *   node scripts/sync_llvm_history.mjs <llvm> Zacas V    # targeted refresh
 *
 * <llvm> is a clone of llvm-project; a blobless one is enough:
 *   git clone --filter=blob:none --no-checkout https://github.com/llvm/llvm-project.git ../llvm-project
 *
 * Writes src/upstream-history-llvm.json and src/upstream-history-llvm-index.json,
 * in the same shape as Linux, QEMU, and GCC. AI summaries already there are kept.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  commitAt,
  currentTable,
  firstRelease,
  releaseStanding,
  releaseTableHistory,
  reviewRefOf,
  tableCommits,
} from './llvm-git.mjs';
import {
  fetchGithubPr,
  fetchGithubUsers,
  fetchOpenRiscvPrs,
  fetchPhabricator,
  parseGithubPr,
  parsePhabricatorHtml,
} from './llvm-review.mjs';
import { isConsumer, personName, trailers } from './upstream-history-lib.mjs';
import { catalogueIds, keptSummary, writeData } from './sync_upstream_history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LLVM_DATA = path.join(ROOT, 'src', 'upstream-history-llvm.json');
export const LLVM_INDEX = path.join(ROOT, 'src', 'upstream-history-llvm-index.json');

/**
 * Curated commits for base ISAs whose Feature names don't follow
 * FeatureStdExt* (RV32I, RV64I, RV32E, RV64E).
 */
export const LLVM_CURATED = {
  RV32I: {
    sha: '24d9b13b36bdd14a4bc7ad29f6715bd9ebbdfed8',
    adds: ['RV32I'],
    why: 'Initial RISC-V MC layer bringup (D23561) adding RV32I',
  },
  RV64I: {
    sha: 'a6e6248307f716acde5239ff81d7ac053024936f',
    adds: ['RV64I'],
    why: 'Initial RV64I MC layer support landed directly without a Phabricator revision',
  },
  RV32E: {
    sha: 'dab1f6fc4e025a0d6ceeaae48a5e569bb85e6696',
    adds: ['RV32E'],
    why: 'Basic RV32E definitions and MC layer support (D59470)',
  },
  RV64E: {
    sha: 'c39dd7c1db97fa367cb6282067b74cd8e55ef09a',
    adds: ['RV64E'],
    why: 'MC support for RV64E (D143570); TableGen shares FeatureRV32E/"e"',
  },
  Zvl65536b: {
    sha: '26bb1b1dab8bc0646073e762a9f75f2dbcd18857',
    adds: ['Zvl65536b'],
    why: 'Added in RISCVISAInfo.cpp for LLVM 14 alongside Zvl32b..Zvl32768b before TableGen expanded {6-15} to {6-16}',
  },
  B: {
    sha: '1bebb99324a1cd85e18e1907c7afdde5d2bc4593',
    adds: ['B'],
    why: 'LLVM 11 carried the 2020 draft experimental-b before it was removed; ratified B arrived in 19 (#76893)',
  },
  Zvkb: {
    sha: '29f11e4fb704ffe24c01204b035b2fe117bda7c1',
    adds: ['Zvkb'],
    why: 'Zvkb 0.3 was removed in Zvk 0.5.1 before LLVM 17 and re-added in Zvk v1.0 RC2 (D158067) for LLVM 18',
  },
};

/** Early 2017 direct commits with no Phabricator revision or GitHub PR. */
export const LLVM_DIRECT_NOTES = {
  M: 'Landed directly during initial RISC-V MC bringup (2017) with no Phabricator revision',
  A: 'Landed directly during initial RISC-V MC bringup (2017) with no Phabricator revision',
  RV64I: 'Landed directly during initial RISC-V MC bringup (2017) with no Phabricator revision',
};

/** Privilege mode / spec versions not modeled as -march extension tokens. */
export const LLVM_PROVIDED = {
  Sm: 'privilege mode',
  Sm1p11: 'priv_spec',
  Sm1p12: 'priv_spec',
  Sm1p13: 'priv_spec',
  Ss1p11: 'priv_spec',
  Ss1p12: 'priv_spec',
  Ss1p13: 'priv_spec',
};

const emptyData = () => ({ series: {}, extensions: {}, listed: {}, bundles: {}, pending: {} });
const appliedIso = (c) => new Date(c.commit.committer.date).toISOString().slice(0, 10);

async function collectReview(commit, { weekly = false, existing = null, handleMap = null } = {}) {
  const ref = reviewRefOf(commit.commit.message);
  if (!ref) return null;
  if (weekly && ref.type === 'phab' && existing && existing.versions?.length) {
    return {
      title: existing.title,
      versions: existing.versions,
      authors: existing.people?.seriesAuthors ?? [],
      reviewedBy: existing.people?.reviewedBy ?? [],
      review: existing.review,
    };
  }
  const author = personName(commit.commit.author.name);
  if (ref.type === 'pr') {
    const bundle = await fetchGithubPr(ref.number);
    if (!bundle) return null;
    return parseGithubPr({ ...bundle, fallbackAuthor: author });
  }
  const html = await fetchPhabricator(ref.id);
  if (!html) return null;
  const parsed = parsePhabricatorHtml(html, ref.id, author);
  if (
    handleMap &&
    parsed.creatorHandle &&
    !/\s/.test(parsed.creatorHandle) &&
    author &&
    /\s/.test(author) &&
    !handleMap.has(parsed.creatorHandle)
  ) {
    handleMap.set(parsed.creatorHandle, author);
  }
  return parsed;
}

export async function main([llvm, ...args] = process.argv.slice(2)) {
  if (!llvm || !fs.existsSync(path.join(llvm, '.git')))
    throw new Error(
      'usage: sync_llvm_history.mjs <path to an llvm-project clone> [--weekly] [ext ...]',
    );
  const weekly = args.includes('--weekly');
  const argv = args.filter((a) => !a.startsWith('--'));

  const ids = catalogueIds();
  const support = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src', 'toolchain-support.json'), 'utf8'),
  );
  const wanted = argv.length ? new Set(argv.map((a) => a.toLowerCase())) : null;
  const previous = fs.existsSync(LLVM_DATA)
    ? JSON.parse(fs.readFileSync(LLVM_DATA, 'utf8'))
    : emptyData();
  const data = wanted ? previous : emptyData();
  for (const key of Object.keys(emptyData())) data[key] ??= {};

  const commits = tableCommits(llvm);
  if (commits.length < 50) {
    throw new Error(`Parsed only ${commits.length} LLVM table commits; upstream format changed?`);
  }
  const releases = releaseTableHistory(llvm);
  const listedNow = currentTable(llvm);

  const firstCommit = new Map();
  const arrivedTier = new Map();
  const promotedBy = new Map();
  for (const c of commits) {
    for (const a of c.adds) {
      firstCommit.set(a.id, c);
      arrivedTier.set(a.id, a.tier);
    }
    for (const id of c.promotes) promotedBy.set(id, c);
    for (const id of c.demotes) {
      if (!c.adds.some((a) => a.id === id)) promotedBy.delete(id);
    }
  }

  const report = { collected: [], listed: [], missing: [], pending: [] };
  const seriesCache = new Map();
  const handleMap = new Map();
  const only = (id, form) => {
    for (const key of ['extensions', 'listed', 'bundles', 'pending'])
      if (key !== form) delete data[key][id];
  };

  const tokens = new Set(listedNow.keys());
  for (const id of Object.keys(LLVM_CURATED)) tokens.add(id.toLowerCase());

  for (const token of tokens) {
    const id = ids.get(token);
    if (!id || (wanted && !wanted.has(token))) continue;
    const curated = LLVM_CURATED[id];
    const commit = curated
      ? {
          ...commitAt(llvm, curated.sha),
          adds: curated.adds.map((x) => ({ id: x.toLowerCase(), tier: 'supported' })),
        }
      : firstCommit.get(token);
    if (!commit) {
      report.missing.push(`${id} (no commit adds it)`);
      continue;
    }

    const key = commit.sha.slice(0, 12);
    const standing = curated
      ? {
          first: firstRelease(llvm, curated.sha),
          experimental: null,
          supported: firstRelease(llvm, curated.sha),
        }
      : releaseStanding(releases, token);
    const release = standing.first;
    const message = commit.commit.message;
    const subject = message.split('\n')[0];
    const applied = appliedIso(commit);
    const adds = curated
      ? curated.adds
      : commit.adds
          .map((a) => a.id)
          .filter((x) => ids.has(x))
          .map((x) => ids.get(x));

    // Direct commits without a review thread (e.g. M, A, RV64I in 2017):
    const ref = reviewRefOf(message);
    if (!ref && LLVM_DIRECT_NOTES[id]) {
      only(id, 'listed');
      data.listed[id] = {
        release,
        others: 0,
        commit: key,
        note: LLVM_DIRECT_NOTES[id],
      };
      report.listed.push(id);
      continue;
    }

    let review = seriesCache.get(key);
    if (review === undefined) {
      review = await collectReview(commit, {
        weekly,
        existing: previous.series?.[key],
        handleMap,
      });
      seriesCache.set(key, review);
    }
    if (!review || !review.versions?.length) {
      if (!release) {
        only(id, 'pending');
        data.pending[id] = {
          title: subject,
          authors: [personName(commit.commit.author.name)],
          versions: ref
            ? [
                {
                  version: 'v1',
                  date: applied,
                  author: personName(commit.commit.author.name),
                  resends: 0,
                  href: ref.url,
                },
              ]
            : [],
          firstPatch: applied,
          lastPosted: applied,
          review: { replies: 0, people: 0 },
          earlier: [],
          merged: { commit: key, applied },
          ai: null,
        };
        report.pending.push(id);
        continue;
      }
      report.missing.push(`${id} (no review found for ${key})`);
      continue;
    }

    const firstPatch = review.versions[0].date <= applied ? review.versions[0].date : applied;
    if (!release) {
      only(id, 'pending');
      const p = {
        title: review.title || subject,
        authors: review.authors,
        versions: review.versions,
        firstPatch,
        lastPosted: review.versions.at(-1).date,
        review: review.review,
        earlier: [],
        merged: { commit: key, applied },
      };
      data.pending[id] = { ...p, ai: keptSummary(previous.pending?.[id], p) };
      report.pending.push(id);
      continue;
    }

    if (!data.series[key]) {
      const revBy = trailers(message, 'Reviewed-by');
      const mergedReviewedBy = [...new Set([...revBy, ...(review.reviewedBy ?? [])])];
      const seriesObj = {
        commit: {
          sha: key,
          subject,
          applied,
          committer: personName(commit.commit.committer.name),
        },
        release,
        title: review.title || subject,
        partial: false,
        curated: Boolean(curated),
        people: {
          author: personName(commit.commit.author.name),
          coDevelopedBy: trailers(message, 'Co-authored-by'),
          reviewedBy: mergedReviewedBy,
          ackedBy: trailers(message, 'Acked-by'),
          testedBy: trailers(message, 'Tested-by'),
          seriesAuthors: review.authors,
        },
        versions: review.versions,
        review: review.review,
        earlier: [],
        firstPatch,
        adds,
      };
      data.series[key] = { ...seriesObj, ai: keptSummary(previous.series?.[key], seriesObj) };
    }

    const wasExperimental =
      Boolean(standing.experimental) ||
      (arrivedTier.get(token) === 'experimental' && !standing.supported);
    const promoted = promotedBy.get(token);
    const experimentalBlock = wasExperimental
      ? {
          experimental: promoted
            ? {
                until: {
                  commit: promoted.sha.slice(0, 12),
                  subject: promoted.commit.message.split('\n')[0],
                  applied: appliedIso(promoted),
                  release: standing.supported ?? null,
                },
              }
            : { until: null },
        }
      : {};

    only(id, 'extensions');
    data.extensions[id] = {
      series: key,
      landedWith: adds.filter((x) => x !== id),
      ...experimentalBlock,
    };
    report.collected.push(id);
  }

  // Open PRs on llvm/llvm-project working towards extensions LLVM does not support yet.
  const named = new Set([...tokens].map((t) => ids.get(t)).filter(Boolean));
  const openPrs = await fetchOpenRiscvPrs();
  for (const id of [...new Set(ids.values())].sort()) {
    if (named.has(id) || id.length < 2 || LLVM_PROVIDED[id]) continue;
    if (wanted && !wanted.has(id.toLowerCase())) continue;
    if (support.extensions[id.toLowerCase()]?.llvm) continue;
    for (const key of ['extensions', 'listed', 'bundles']) delete data[key][id];
    const re = new RegExp(`\\b${id.replace(/[^\w]/g, '')}\\b`, 'i');
    const matching = openPrs.filter((p) => re.test(p.title) && !isConsumer(p.title));
    if (!matching.length) {
      delete data.pending[id];
      continue;
    }
    const latest = [...matching].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const bundle = await fetchGithubPr(latest.number);
    if (!bundle) continue;
    const parsed = parseGithubPr(bundle);
    const before = previous.pending?.[id];
    const p = {
      title: parsed.title,
      authors: parsed.authors,
      versions: parsed.versions,
      firstPatch: parsed.versions[0]?.date ?? latest.created_at.slice(0, 10),
      lastPosted: parsed.versions.at(-1)?.date ?? latest.created_at.slice(0, 10),
      review: parsed.review,
      earlier: [],
      merged: null,
    };
    data.pending[id] = { ...p, ai: keptSummary(before, p) };
    report.pending.push(id);
  }

  for (const [id, e] of Object.entries(data.extensions))
    if (!data.series[e.series]) delete data.extensions[id];
  const used = new Set(Object.values(data.extensions).map((e) => e.series));
  for (const key of Object.keys(data.series)) if (!used.has(key)) delete data.series[key];

  // Keep each series's `adds` and every extension's `landedWith` consistent with
  // the final mapping (e.g. Zvl65536b joins 26bb1b1dab8b, curated B leaves fae40bd5a1d4).
  for (const [key, s] of Object.entries(data.series)) {
    s.adds = Object.entries(data.extensions)
      .filter(([, e]) => e.series === key)
      .map(([id]) => id)
      .sort();
  }
  for (const [id, e] of Object.entries(data.extensions)) {
    e.landedWith = (data.series[e.series]?.adds ?? []).filter((x) => x !== id);
  }

  // Resolve handles (Phabricator/GitHub usernames) to commit author names or GitHub profile names.
  for (const s of Object.values(data.series)) {
    const commitAuthor = s.people?.author ?? '';
    const firstSeriesAuthor = s.people?.seriesAuthors?.[0] ?? '';
    if (
      firstSeriesAuthor &&
      !/\s/.test(firstSeriesAuthor) &&
      commitAuthor &&
      /\s/.test(commitAuthor) &&
      !handleMap.has(firstSeriesAuthor)
    ) {
      handleMap.set(firstSeriesAuthor, commitAuthor);
    }
  }
  const singleHandles = new Set();
  const collectHandle = (name) => {
    if (name && !/\s/.test(name)) singleHandles.add(name);
  };
  for (const s of Object.values(data.series)) {
    collectHandle(s.commit?.committer);
    collectHandle(s.people?.author);
    for (const a of s.people?.seriesAuthors ?? []) collectHandle(a);
    for (const r of s.people?.reviewedBy ?? []) collectHandle(r);
    for (const v of s.versions ?? []) collectHandle(v.author);
  }
  for (const p of Object.values(data.pending ?? {})) {
    for (const a of p.authors ?? []) collectHandle(a);
    for (const v of p.versions ?? []) collectHandle(v.author);
  }
  const ghUsers = await fetchGithubUsers([...singleHandles].filter((h) => !handleMap.has(h)));
  for (const [login, display] of Object.entries(ghUsers)) {
    if (display) handleMap.set(login, display);
  }
  const resolveName = (n) => handleMap.get(n) ?? n;
  const dedupResolved = (arr) => [...new Set((arr ?? []).map(resolveName).filter(Boolean))];
  for (const [key, s] of Object.entries(data.series)) {
    if (s.commit?.committer) s.commit.committer = resolveName(s.commit.committer);
    s.people.author = resolveName(s.people.author);
    s.people.seriesAuthors = dedupResolved(s.people.seriesAuthors);
    s.people.reviewedBy = dedupResolved(s.people.reviewedBy);
    for (const v of s.versions ?? []) v.author = resolveName(v.author);
    s.ai = keptSummary(previous.series?.[key], s);
  }
  for (const [id, p] of Object.entries(data.pending ?? {})) {
    p.authors = dedupResolved(p.authors);
    for (const v of p.versions ?? []) v.author = resolveName(v.author);
    p.ai = keptSummary(previous.pending?.[id], p);
  }

  if (!wanted && report.collected.length < 100) {
    throw new Error(
      `Suspiciously low LLVM extension count (${report.collected.length}); upstream format changed?`,
    );
  }

  writeData(data, { file: LLVM_DATA, index: LLVM_INDEX });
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

/*
 * Git history reader for LLVM's RISC-V extension table (#709). Parallel to
 * scripts/kernel-git.mjs, scripts/qemu-git.mjs, and scripts/gcc-git.mjs.
 *
 * LLVM defined RISC-V extensions across two TableGen files over time:
 *   - llvm/lib/Target/RISCV/RISCV.td (2017–2022, until split a15b0e86cbfd):
 *     `def FeatureStdExtM : SubtargetFeature<"m", ...>` and pre-2021
 *     experimental forms like `SubtargetFeature<"experimental-v", ...>`.
 *   - llvm/lib/Target/RISCV/RISCVFeatures.td (2022–present):
 *     `SubtargetFeature<"(?:experimental-)?zfoo", ...>`,
 *     `RISCV[Experimental]Extension<"zfoo", ...>` (LLVM 19–20),
 *     `def FeatureStdExtZfoo : RISCV[Experimental]Extension<...>` (LLVM 21+),
 *     and the Zvl*b `foreach` loop (`zvl64b`..`zvl65536b`).
 *
 * tableCommits() reads the entire history in a single `git log -p` pass, tracking
 * live tier counts per extension so file splits, macro refactors (D105168,
 * #120040), typo renames (FeaturesStdExt* -> FeatureStdExt*), and reverted
 * promotions (Zacas #83195 -> reverted #99898 -> re-promoted #109651) are
 * handled accurately.
 *
 * releaseTableHistory() scans the canonical `llvmorg-N.(0|1).0` release tags
 * directly so cherry-picked backports onto `release/N.x` branches (Zfinx in 14,
 * Zicond in 18, Zalasr in 22) resolve to their true release instead of the
 * later branch-point tag `git tag --contains` alone would report (#727).
 */
import { execFileSync } from 'node:child_process';
import { git } from './kernel-git.mjs';
import { FAMILIES, familiesOf } from './upstream-curated.mjs';

export const TABLE_FILES = [
  'llvm/lib/Target/RISCV/RISCVFeatures.td',
  'llvm/lib/Target/RISCV/RISCV.td',
];

const ISA_INFO_FILES = [
  'llvm/lib/TargetParser/RISCVISAInfo.cpp',
  'llvm/lib/Support/RISCVISAInfo.cpp',
];

const DEF_MODERN =
  /def\s+Feature(?:s?StdExt|Ext|s)([A-Za-z0-9_]+)\s*:\s*RISCV(Experimental)?Extension<\s*(?:"([a-z0-9_]+)"\s*,)?/gi;
const DEF_LEGACY =
  /def\s+Feature(?:s?StdExt|Ext|s)([A-Za-z0-9_]+)\s*:[\s\S]*?SubtargetFeature<\s*"(?:(experimental)-)?([a-z0-9_]+)"/gi;
const RV32E_LEGACY = /def\s+FeatureRV32E\s*:[\s\S]*?SubtargetFeature<\s*"([a-z0-9_]+)"/gi;
const ZVL_LOOP =
  /foreach\s+i\s*=\s*\{\s*(\d+)\s*-\s*(\d+)\s*\}\s*in\s*\{\s*defvar\s+I\s*=\s*!shl\(1,\s*i\);\s*def\s+FeatureStdExtZvl#I#b([\s\S]*?)\}/;

/** A family's tier from its members': none while one is missing. */
const familyTier = (tiers) =>
  tiers.every(Boolean) ? (tiers.includes('experimental') ? 'experimental' : 'supported') : null;

/** Parses extension entries (`id -> 'supported' | 'experimental'`) from TableGen source. */
export function parseTdExtensions(text) {
  const map = new Map();
  for (const m of text.matchAll(DEF_MODERN)) {
    map.set((m[3] || m[1]).toLowerCase(), m[2] ? 'experimental' : 'supported');
  }
  for (const m of text.matchAll(DEF_LEGACY)) {
    map.set((m[3] || m[1]).toLowerCase(), m[2] ? 'experimental' : 'supported');
  }
  for (const m of text.matchAll(RV32E_LEGACY)) {
    map.set(m[1].toLowerCase(), 'supported');
  }
  const loop = text.match(ZVL_LOOP);
  if (loop) {
    const tier = /experimental-zvl|RISCVExperimentalExtension/.test(loop[3])
      ? 'experimental'
      : 'supported';
    for (let i = Number(loop[1]); i <= Number(loop[2]); i += 1) {
      map.set(`zvl${2 ** i}b`, tier);
    }
  }
  for (const [family, members] of Object.entries(FAMILIES)) {
    const tier = familyTier(members.map((m) => map.get(m)));
    if (tier) map.set(family, tier);
  }
  return map;
}

/** Parses `SupportedExtensions[]` / `SupportedExperimentalExtensions[]` from LLVM 14–18 RISCVISAInfo.cpp. */
export function parseIsaInfoExtensions(text) {
  const map = new Map();
  for (const [array, status] of [
    ['SupportedExtensions', 'supported'],
    ['SupportedExperimentalExtensions', 'experimental'],
  ]) {
    const start = text.search(new RegExp(`\\b${array}\\[\\]\\s*=\\s*\\{`));
    if (start < 0) continue;
    const end = text.indexOf('};', start);
    if (end < 0) continue;
    for (const m of text.slice(start, end).matchAll(/\{\s*"([a-z0-9]+)"\s*,/gi)) {
      map.set(m[1].toLowerCase(), status);
    }
  }
  return map;
}

function parseTdList(text) {
  const out = [];
  for (const m of text.matchAll(DEF_MODERN)) {
    out.push({ id: (m[3] || m[1]).toLowerCase(), tier: m[2] ? 'experimental' : 'supported' });
  }
  for (const m of text.matchAll(DEF_LEGACY)) {
    out.push({ id: (m[3] || m[1]).toLowerCase(), tier: m[2] ? 'experimental' : 'supported' });
  }
  for (const m of text.matchAll(RV32E_LEGACY)) {
    out.push({ id: m[1].toLowerCase(), tier: 'supported' });
  }
  const loop = text.match(ZVL_LOOP);
  if (loop) {
    const tier = /experimental-zvl|RISCVExperimentalExtension/.test(loop[3])
      ? 'experimental'
      : 'supported';
    for (let i = Number(loop[1]); i <= Number(loop[2]); i += 1) {
      out.push({ id: `zvl${2 ** i}b`, tier });
    }
  }
  return out;
}

const blob = (repo, rev, file) => {
  try {
    return execFileSync('git', ['-C', repo, 'show', `${rev}:${file}`], {
      encoding: 'utf8',
      maxBuffer: 20 << 20,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
};

const SEP = '\u001f';
const START = '\u001e';

/** One commit's metadata in the shape sync_llvm_history reads. */
export function commitAt(repo, sha) {
  const head = git(repo, [
    'show',
    '-s',
    `--format=%H${SEP}%an${SEP}%ae${SEP}%cn${SEP}%cI${SEP}%B`,
    sha,
  ]);
  const [full, author, authorEmail, committer, date, ...message] = head.split(SEP);
  return {
    sha: full.trim(),
    commit: {
      message: message.join(SEP).replace(/\n+$/, ''),
      author: { name: author, email: authorEmail },
      committer: { name: committer, date },
    },
  };
}

/** Extracts review reference from an LLVM commit message (GitHub PR or Phabricator D-rev). */
export function reviewRefOf(message) {
  const subject = String(message ?? '').split('\n')[0];
  const bodyPr = String(message ?? '').match(
    /^Pull Request:\s*https:\/\/github\.com\/llvm\/llvm-project\/pull\/(\d+)/im,
  )?.[1];
  const subjPr = subject.match(/\(#(\d+)\)/)?.[1];
  const pr = bodyPr ?? subjPr;
  if (pr) {
    return {
      type: 'pr',
      number: Number(pr),
      url: `https://github.com/llvm/llvm-project/pull/${pr}`,
    };
  }
  const phab = String(message ?? '').match(
    /^Differential Revision:\s*https:\/\/reviews\.llvm\.org\/(D\d+)/im,
  )?.[1];
  if (phab) {
    return {
      type: 'phab',
      id: phab.toUpperCase(),
      url: `https://reviews.llvm.org/${phab.toUpperCase()}`,
    };
  }
  return null;
}

function hunkDelta(lines) {
  const before = [];
  const after = [];
  for (const line of lines) {
    if (line.startsWith('+')) after.push(line.slice(1));
    else if (line.startsWith('-')) before.push(line.slice(1));
    else if (line.startsWith(' ')) {
      before.push(line.slice(1));
      after.push(line.slice(1));
    }
  }
  const count = (entries) => {
    const map = new Map();
    for (const { id, tier } of entries) {
      const k = `${tier}:${id}`;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  };
  const mb = count(parseTdList(before.join('\n')));
  const ma = count(parseTdList(after.join('\n')));
  const delta = new Map();
  for (const k of new Set([...mb.keys(), ...ma.keys()])) {
    const d = (ma.get(k) ?? 0) - (mb.get(k) ?? 0);
    if (d) delta.set(k, d);
  }
  return delta;
}

const TIERS = ['supported', 'experimental'];
const REVERT_SUBJ = /^Revert\b/i;

/**
 * Walks `RISCVFeatures.td` and `RISCV.td` in one `git log -p` pass.
 * Tracks per-tier live counts so file splits, refactors, promotion reverts
 * (Zacas #83195/#99898/#109651), and full reverts + recommits (Zfinx, Zfa)
 * record the real landing and graduation commits.
 */
export function tableCommits(repo) {
  const log = git(repo, [
    'log',
    '--reverse',
    '--no-merges',
    '--no-renames',
    '--unified=4',
    `--format=${START}%H${SEP}%an${SEP}%ae${SEP}%cn${SEP}%cI${SEP}%B${SEP}`,
    '-p',
    '--',
    ...TABLE_FILES,
  ]);
  const present = new Map();
  const arrived = new Set();
  const total = (id) =>
    FAMILIES[id]
      ? Math.min(...FAMILIES[id].map(total))
      : TIERS.reduce((n, t) => n + Math.max(0, present.get(`${t}:${id}`) ?? 0), 0);
  const tierOf = (id) =>
    FAMILIES[id]
      ? familyTier(FAMILIES[id].map(tierOf))
      : (present.get(`supported:${id}`) ?? 0) > 0
        ? 'supported'
        : (present.get(`experimental:${id}`) ?? 0) > 0
          ? 'experimental'
          : null;

  const out = [];
  for (const chunk of log.split(START).slice(1)) {
    const [sha, author, authorEmail, committer, date, ...rest] = chunk.split(SEP);
    const diff = rest.pop();
    const message = rest.join(SEP).replace(/\n+$/, '');
    const subject = message.split('\n')[0];

    const delta = new Map();
    let hunkLines = [];
    const flush = () => {
      if (!hunkLines.length) return;
      for (const [k, d] of hunkDelta(hunkLines)) delta.set(k, (delta.get(k) ?? 0) + d);
      hunkLines = [];
    };
    for (const line of diff.split('\n')) {
      if (line.startsWith('diff --git ') || line.startsWith('@@')) flush();
      else if (
        (line.startsWith('+') || line.startsWith('-') || line.startsWith(' ')) &&
        !line.startsWith('+++') &&
        !line.startsWith('---')
      ) {
        hunkLines.push(line);
      }
    }
    flush();

    const named = [...delta.keys()].map((k) => k.split(':')[1]);
    const touched = new Set([...named, ...familiesOf(named)]);
    const beforeTotal = new Map([...touched].map((id) => [id, total(id)]));
    const beforeTier = new Map([...touched].map((id) => [id, tierOf(id)]));
    for (const [k, d] of delta) present.set(k, (present.get(k) ?? 0) + d);

    const adds = [];
    const promotes = [];
    const demotes = [];
    for (const id of [...touched].sort()) {
      const nowTotal = total(id);
      const nowTier = tierOf(id);
      if (!nowTotal) {
        if (beforeTotal.get(id) && REVERT_SUBJ.test(subject)) {
          arrived.delete(id);
          demotes.push(id);
        }
        continue;
      }
      if (!beforeTotal.get(id) && !arrived.has(id)) {
        arrived.add(id);
        adds.push({ id, tier: nowTier });
      } else if (beforeTier.get(id) === 'experimental' && nowTier === 'supported') {
        promotes.push(id);
      } else if (beforeTier.get(id) === 'supported' && nowTier === 'experimental') {
        demotes.push(id);
      }
    }

    if (adds.length || promotes.length || demotes.length) {
      out.push({
        sha,
        commit: {
          message,
          author: { name: author, email: authorEmail },
          committer: { name: committer, date },
        },
        adds,
        promotes,
        demotes,
      });
    }
  }
  return out;
}

/** Extension map (`id -> 'supported' | 'experimental'`) listed at `rev` (HEAD by default). */
export function currentTable(repo, rev = 'HEAD') {
  const td = blob(repo, rev, TABLE_FILES[0]) || blob(repo, rev, TABLE_FILES[1]);
  if (!td) {
    throw new Error(
      `No RISC-V TableGen table found in ${repo} at ${rev}; upstream layout changed?`,
    );
  }
  const map = parseTdExtensions(td);
  if (rev === 'HEAD' && map.size < 10) {
    throw new Error(`Parsed only ${map.size} extensions from ${rev}; LLVM table format changed?`);
  }
  return map;
}

const RELEASE_TAG = /^llvmorg-(\d+)\.(0|1)\.0$/;

/** Canonical base release tags (`llvmorg-4.0.0` .. `llvmorg-17.0.0`, `18.1.0`+), oldest first. */
export function releaseTags(repo) {
  const tags = git(repo, ['tag', '-l', 'llvmorg-*'])
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => RELEASE_TAG.test(t))
    .map((tag) => {
      const [, maj, min] = tag.match(RELEASE_TAG);
      return { tag, major: Number(maj), minor: Number(min) };
    })
    .filter((t) => t.major >= 4)
    .sort((a, b) => a.major - b.major || a.minor - b.minor);

  const canonical = [];
  const seenMajor = new Set();
  for (const t of tags) {
    if (seenMajor.has(t.major)) continue;
    seenMajor.add(t.major);
    const seconds = Number(
      git(repo, ['for-each-ref', '--format=%(creatordate:unix)', `refs/tags/${t.tag}`]).trim(),
    );
    canonical.push({
      version: String(t.major),
      tag: t.tag,
      date: new Date(seconds * 1000).toISOString().slice(0, 10),
    });
  }
  return canonical;
}

/**
 * Reads each canonical release tag's extension map so arrival and graduation
 * releases reflect cherry-picked backports onto `release/N.x` branches.
 */
export function releaseTableHistory(repo) {
  const tags = releaseTags(repo);
  return tags.map((rel) => {
    const td = blob(repo, rel.tag, TABLE_FILES[0]) || blob(repo, rel.tag, TABLE_FILES[1]);
    const map = parseTdExtensions(td);
    const major = Number(rel.version);
    if (major >= 14 && major <= 18) {
      const isa = blob(repo, rel.tag, ISA_INFO_FILES[1]) || blob(repo, rel.tag, ISA_INFO_FILES[0]);
      if (isa) for (const [k, v] of parseIsaInfoExtensions(isa)) map.set(k, v);
    }
    return { ...rel, extensions: map };
  });
}

/** Resolves first release and first supported release from `releaseTableHistory()`. */
export function releaseStanding(releases, token) {
  let i = releases.length - 1;
  const status = (r) => r.extensions.get(token);
  let supported = null;
  let experimental = null;
  if (i >= 0 && status(releases[i]) === 'supported') {
    while (i >= 0 && status(releases[i]) === 'supported') i -= 1;
    const rel = releases[i + 1];
    supported = { version: rel.version, date: rel.date };
  }
  if (i >= 0 && status(releases[i]) === 'experimental') {
    while (i >= 0 && status(releases[i]) === 'experimental') i -= 1;
    const rel = releases[i + 1];
    experimental = { version: rel.version, date: rel.date };
  }
  const first = experimental ?? supported;
  return { first, experimental, supported };
}

/** Fallback `firstRelease()` by commit reachability (for commits missing from release tables, e.g. RV64I). */
export function firstRelease(repo, sha) {
  const containing = new Set(
    git(repo, ['tag', '--contains', sha, '--list', 'llvmorg-*'])
      .split('\n')
      .map((t) => t.trim())
      .filter((t) => RELEASE_TAG.test(t)),
  );
  for (const rel of releaseTags(repo)) {
    if (containing.has(rel.tag)) return { version: rel.version, date: rel.date };
  }
  return null;
}

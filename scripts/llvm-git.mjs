/*
 * What the upstream-history sync needs from LLVM's history, read from a local
 * clone as scripts/qemu-git.mjs reads QEMU's: the commit that first added each
 * RISC-V extension to RISCVFeatures.td, the commit that promoted an
 * experimental one (RISCVExperimentalExtension) to supported (RISCVExtension),
 * and the first llvmorg-X.Y.Z release tag containing a commit.
 * A blobless clone (git clone --filter=blob:none) is enough; reading the
 * table's history fetches the old versions of one file.
 *
 * tests/llvm-history.test.mjs runs these against a small repository it builds.
 */
import { git } from './kernel-git.mjs';
import { parseLlvmFeatures } from './toolchain-support.mjs';

export const TABLE_FILE = 'llvm/lib/Target/RISCV/RISCVFeatures.td';
export const TABLE_FILES = [
  'llvm/lib/Target/RISCV/RISCVFeatures.td',
  'llvm/lib/Target/RISCV/RISCV.td',
  'llvm/lib/TargetParser/RISCVISAInfo.cpp',
  'llvm/lib/Support/RISCVISAInfo.cpp',
];

/**
 * Parse extensions from a RISCVFeatures.td / RISCV.td / RISCVISAInfo.cpp
 * snapshot, returning a Map of lower-case extension name -> 'supported' | 'experimental'.
 * Covers:
 * - LLVM 19+ RISCVExtension / RISCVExperimentalExtension
 * - Pre-LLVM 19 SubtargetFeature<"zba", ...> for FeatureStdExt*
 * - RISCVISAInfo.cpp SupportedExtensions / SupportedExperimentalExtensions
 */
export function tableFeatures(text, file = TABLE_FILE) {
  if (file.endsWith('RISCVISAInfo.cpp')) {
    const result = new Map();
    const expSection = text.match(/SupportedExperimentalExtensions\[\]\s*=\s*\{([\s\S]*?)\};/);
    if (expSection) {
      for (const m of expSection[1].matchAll(/\{\s*"([a-z0-9]+)"\s*,/g)) {
        result.set(m[1], 'experimental');
      }
    }
    const supSection = text.match(/SupportedExtensions\[\]\s*=\s*\{([\s\S]*?)\};/);
    if (supSection) {
      for (const m of supSection[1].matchAll(/\{\s*"([a-z0-9]+)"\s*,/g)) {
        result.set(m[1], 'supported');
      }
    }
    return result;
  }

  const result = parseLlvmFeatures(text);
  // Pre-LLVM 19: def FeatureStdExtZba : SubtargetFeature<"zba", ...>
  const legacy = /def\s+FeatureStdExt(\w+)\s*:\s*SubtargetFeature<\s*"([a-z0-9]+)"/g;
  for (const m of text.matchAll(legacy)) {
    const name = m[2] ?? m[1].toLowerCase();
    if (!result.has(name)) result.set(name, 'supported');
  }
  return result;
}

/** Extract GitHub PR number from subject `(#12345)` or `Pull Request:` trailer. */
export function prNumberOf(message) {
  const trailer = message.match(/^Pull Request:\s*https:\/\/github\.com\/llvm\/llvm-project\/pull\/(\d+)/m);
  if (trailer) return Number(trailer[1]);
  const subject = message.split('\n', 1)[0] ?? '';
  const subjMatch = subject.match(/\(#(\d+)\)\s*$/);
  return subjMatch ? Number(subjMatch[1]) : null;
}

/** Extract legacy Phabricator review ID (`D12345`) from `Differential Revision:` trailer. */
export function differentialOf(message) {
  const m = message.match(/^Differential Revision:\s*https:\/\/reviews\.llvm\.org\/(D\d+)/m);
  return m ? m[1] : null;
}

const SEP = '\u001f';
const START = '\u001e';

/**
 * Every non-merge commit that changed which extensions RISCVFeatures.td names,
 * oldest first: { sha, commit: { message, author, committer }, adds, promotes }.
 * `adds` are `{ id, tier }` for names no earlier version of the file named;
 * `promotes` are names that were only experimental since arrival and now
 * appear as `supported`.
 */
export function tableCommits(repo) {
  const log = git(repo, [
    'log',
    '--reverse',
    '--no-merges',
    '--name-only',
    `--format=${START}%H${SEP}%an${SEP}%cn${SEP}%cI${SEP}%B${SEP}`,
    '--',
    ...TABLE_FILES,
  ]);
  const seen = new Set();
  const experimental = new Set();
  const out = [];

  for (const chunk of log.split(START).slice(1)) {
    const parts = chunk.split(SEP);
    if (parts.length < 6) continue;
    const [sha, author, committer, date, message, filesRaw] = parts;
    const full = sha.trim();
    const changed = filesRaw
      .split('\n')
      .map((f) => f.trim())
      .filter((f) => TABLE_FILES.includes(f));
    const commitFeatures = new Map();
    for (const file of changed) {
      let text = '';
      try {
        text = git(repo, ['show', `${full}:${file}`]);
      } catch {
        continue;
      }
      for (const [id, tier] of tableFeatures(text, file)) {
        if (tier === 'supported' || !commitFeatures.has(id)) {
          commitFeatures.set(id, tier);
        }
      }
    }

    const adds = [];
    const promotes = [];
    for (const [id, tier] of commitFeatures) {
      if (!seen.has(id)) {
        seen.add(id);
        if (tier === 'experimental') experimental.add(id);
        adds.push({ id, tier });
      } else if (tier === 'supported' && experimental.has(id)) {
        experimental.delete(id);
        promotes.push(id);
      }
    }

    if (!adds.length && !promotes.length) continue;
    out.push({
      sha: full,
      commit: {
        message: message.replace(/\n+$/, ''),
        author: { name: author },
        committer: { name: committer, date: date.trim() },
      },
      adds,
      promotes,
    });
  }
  return out;
}

/** One commit, in the shape the sync uses: { sha, commit: { message, author, committer } }. */
export function commitAt(repo, sha) {
  const head = git(repo, ['show', '-s', `--format=%H${SEP}%an${SEP}%cn${SEP}%cI${SEP}%B`, sha]);
  const [full, author, committer, date, ...message] = head.split(SEP);
  return {
    sha: full.trim(),
    commit: {
      message: message.join(SEP).replace(/\n+$/, ''),
      author: { name: author },
      committer: { name: committer, date: date.trim() },
    },
  };
}

/**
 * Earliest `llvmorg-X.Y.Z` release tag containing `sha` (ignoring `-rc` tags),
 * returning `{ version, date }` (UTC `YYYY-MM-DD`) or `null` if unreleased.
 */
export function firstRelease(repo, sha) {
  const tags = git(repo, ['tag', '--contains', sha, '--list', 'llvmorg-*'])
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => /^llvmorg-\d+\.\d+\.\d+$/.test(t));
  if (!tags.length) return null;

  tags.sort((a, b) => {
    const pa = a.replace('llvmorg-', '').split('.').map(Number);
    const pb = b.replace('llvmorg-', '').split('.').map(Number);
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
  });
  const tag = tags[0];
  const date = git(repo, ['for-each-ref', '--format=%(creatordate:short)', `refs/tags/${tag}`]).trim();
  return { version: tag.replace('llvmorg-', ''), date };
}

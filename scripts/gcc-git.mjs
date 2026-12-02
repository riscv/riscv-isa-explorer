/*
 * Git history reader for GCC's RISC-V extension table (#708). Parallel to
 * scripts/qemu-git.mjs and scripts/kernel-git.mjs.
 *
 * GCC kept its extension list in two places over time:
 *   - gcc/common/config/riscv/riscv-common.c (2017–2022) and .cc (2022–2025):
 *     `riscv_ext_version_table[]` (introduced in 4b81528241c, Nov 2020; dropped
 *     in 897bb6d4347 after moving to riscv-ext.def).
 *   - gcc/config/riscv/riscv-ext.def (GCC 16+, commit 48180266da1, May 2025):
 *     `DEFINE_RISCV_EXT(name, ...)`.
 *
 * Walking commits across all three files with a single `present` set makes
 * the 2022 `.c -> .cc` rename and the 2025 `riscv-common.cc -> riscv-ext.def`
 * move no-ops that never date an extension.
 */
import { execFileSync } from 'node:child_process';
import { git } from './kernel-git.mjs';

export const TABLE_FILES = [
  'gcc/config/riscv/riscv-ext.def',
  'gcc/common/config/riscv/riscv-common.cc',
  'gcc/common/config/riscv/riscv-common.c',
];

const VERSION_TABLE = /riscv_ext_version_table\s*\[\s*\]\s*=\s*\{([\s\S]*?)\};/;
const TABLE_ENTRY = /\{\s*"([a-z0-9_]+)"/gi;
const DEF_MACRO = /\bDEFINE_RISCV_EXT\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?([a-z0-9_]+)\s*,/gi;

/** Extension names (lower case) listed in one version of a GCC table file. */
export function tableNames(text) {
  const out = new Set();
  const table = text.match(VERSION_TABLE);
  if (table) {
    for (const [, name] of table[1].matchAll(TABLE_ENTRY)) out.add(name.toLowerCase());
  }
  for (const [, name] of text.matchAll(DEF_MACRO)) out.add(name.toLowerCase());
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

/** One commit's metadata in the shape seriesHistory() reads. */
export function commitAt(repo, sha) {
  const head = git(repo, ['show', '-s', `--format=%H${SEP}%an${SEP}%cn${SEP}%cI${SEP}%B`, sha]);
  const [full, author, committer, date, ...message] = head.split(SEP);
  return {
    sha: full.trim(),
    commit: {
      message: message.join(SEP).replace(/\n+$/, ''),
      author: { name: author },
      committer: { name: committer, date },
    },
  };
}

/**
 * Every commit that added a new extension name to GCC's RISC-V table, oldest
 * first: `{ ...commitAt, adds }` where `adds` are lower-case extension names
 * not seen in any earlier revision of the table files.
 */
export function tableCommits(repo) {
  const shas = git(repo, ['log', '--no-merges', '--reverse', '--format=%H', '--', ...TABLE_FILES])
    .split('\n')
    .filter(Boolean);
  const present = new Set();
  const out = [];
  for (const sha of shas) {
    const names = new Set();
    for (const file of TABLE_FILES) {
      for (const name of tableNames(blob(repo, sha, file))) names.add(name);
    }
    const adds = [...names].filter((n) => !present.has(n)).sort();
    for (const n of names) present.add(n);
    if (adds.length) out.push({ ...commitAt(repo, sha), adds });
  }
  return out;
}

/** Extension names (lower case) listed in HEAD's RISC-V table files. */
export function currentTable(repo, rev = 'HEAD') {
  const names = new Set();
  const def = blob(repo, rev, TABLE_FILES[0]);
  if (def) {
    for (const name of tableNames(def)) names.add(name);
    return names;
  }
  for (const file of TABLE_FILES.slice(1)) {
    for (const name of tableNames(blob(repo, rev, file))) names.add(name);
  }
  return names;
}

const RELEASE = /^releases\/gcc-(\d+)\.1\.0$/;
const byVersion = (a, b) => Number(a.match(RELEASE)[1]) - Number(b.match(RELEASE)[1]);

/**
 * The first GCC release (`releases/gcc-N.1.0`) containing `sha`, with its
 * UTC tag date; null when `sha` is not in any major `.1.0` release tag yet.
 */
export function firstRelease(repo, sha) {
  const tags = git(repo, ['tag', '--contains', sha, '--list', 'releases/gcc-*.1.0'])
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => RELEASE.test(t))
    .sort(byVersion);
  if (!tags.length) return null;
  const tag = tags[0];
  const seconds = Number(
    git(repo, ['for-each-ref', '--format=%(creatordate:unix)', `refs/tags/${tag}`]).trim(),
  );
  return {
    version: tag.match(RELEASE)[1],
    date: new Date(seconds * 1000).toISOString().slice(0, 10),
  };
}

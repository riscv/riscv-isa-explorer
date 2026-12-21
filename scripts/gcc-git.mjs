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
 * tableCommits() reads the whole history with one `git log -p` across all
 * three files (just like qemu-git.mjs) and tracks live line counts per name so
 * the 2022 `.c -> .cc` rename and the 2025 `riscv-common.cc -> riscv-ext.def`
 * move are net-zero bookkeeping commits that never date an extension.
 */
import { execFileSync } from 'node:child_process';
import { git } from './kernel-git.mjs';
import { FAMILIES, familiesOf } from './upstream-curated.mjs';

export const TABLE_FILES = [
  'gcc/config/riscv/riscv-ext.def',
  'gcc/common/config/riscv/riscv-common.cc',
  'gcc/common/config/riscv/riscv-common.c',
];

const VERSION_TABLE = /riscv_ext_version_table\s*\[\s*\]\s*=\s*\{([\s\S]*?)\};/;
const TABLE_ENTRY = /\{\s*"([a-z0-9_]+)"/gi;
const VERSION_TABLE_LINE = /\{\s*"([a-z0-9_]+)"\s*,\s*ISA_SPEC_CLASS_/gi;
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
const START = '\u001e';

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

function diffDelta(diff) {
  const delta = new Map();
  let curFile = '';
  const plusBuf = [];
  const minusBuf = [];
  const flush = () => {
    const apply = (buf, sign) => {
      if (!buf.length) return;
      const text = buf.join('\n');
      const re = curFile.endsWith('riscv-ext.def') ? DEF_MACRO : VERSION_TABLE_LINE;
      for (const [, name] of text.matchAll(re)) {
        const lower = name.toLowerCase();
        delta.set(lower, (delta.get(lower) ?? 0) + sign);
      }
      buf.length = 0;
    };
    apply(plusBuf, 1);
    apply(minusBuf, -1);
  };
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      flush();
      curFile = (line.match(/ b\/(\S+)$/) ?? [])[1] ?? '';
    } else if (/^\+(?!\+\+)/.test(line)) {
      plusBuf.push(line.slice(1));
    } else if (/^-(?!--)/.test(line)) {
      minusBuf.push(line.slice(1));
    } else if (line.startsWith('@@')) {
      flush();
    }
  }
  flush();
  return delta;
}

/**
 * Every non-merge commit that added a new extension name to GCC's RISC-V table,
 * oldest first: `{ sha, commit: { message, author, committer }, adds }` where
 * `adds` are lower-case extension names not seen in any earlier revision of
 * the table files. Read in a single `git log -p` pass.
 */
export function tableCommits(repo) {
  const log = git(repo, [
    'log',
    '--reverse',
    '--no-merges',
    '--no-renames',
    '--unified=0',
    `--format=${START}%H${SEP}%an${SEP}%cn${SEP}%cI${SEP}%B${SEP}`,
    '-p',
    '--',
    ...TABLE_FILES,
  ]);
  const present = new Map();
  // A family is there as often as its rarest member.
  const count = (name) =>
    Math.min(...(FAMILIES[name] ?? [name]).map((member) => present.get(member) ?? 0));
  const arrived = new Set();
  const out = [];
  for (const chunk of log.split(START).slice(1)) {
    const [sha, author, committer, date, ...rest] = chunk.split(SEP);
    const diff = rest.pop();
    const message = rest.join(SEP).replace(/\n+$/, '');
    const delta = diffDelta(diff);
    const touched = [...delta.keys(), ...familiesOf([...delta.keys()])];
    const before = new Map(touched.map((name) => [name, count(name)]));
    for (const [name, d] of delta) present.set(name, (present.get(name) ?? 0) + d);
    const adds = [];
    for (const name of touched) {
      const now = count(name);
      if (now > 0 && !before.get(name) && !arrived.has(name)) {
        adds.push(name);
        arrived.add(name);
      }
    }
    if (adds.length) {
      adds.sort();
      out.push({
        sha,
        commit: {
          message,
          author: { name: author },
          committer: { name: committer, date },
        },
        adds,
      });
    }
  }
  return out;
}

/** Extension names (lower case) listed in HEAD's RISC-V table files. */
export function currentTable(repo, rev = 'HEAD') {
  const names = new Set();
  const def = blob(repo, rev, TABLE_FILES[0]);
  if (def) {
    for (const name of tableNames(def)) names.add(name);
    for (const [family, members] of Object.entries(FAMILIES))
      if (members.every((m) => names.has(m))) names.add(family);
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

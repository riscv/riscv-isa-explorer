/*
 * What the upstream-history sync needs from QEMU's history (#700), read from a
 * local clone as scripts/kernel-git.mjs reads the kernel's: the commit that
 * first made each extension selectable, the commit that made an experimental
 * one ("x-zfoo") a plain one, and the first release containing a commit.
 * A blobless clone (git clone --filter=blob:none) is enough; reading the
 * table's history fetches the old versions of one file.
 *
 * QEMU has listed extensions in target/riscv/cpu.c in several forms:
 *
 *   2019-     DEFINE_PROP_BOOL("Zifencei", RISCVCPU, cfg.ext_ifencei, true)
 *             DEFINE_PROP_BOOL("x-zba", ...)            experimental
 *   2023-10-  MULTI_EXT_CFG_BOOL("zba", ext_zba, true)  and "x-" kin
 *   2022-04-  ISA_EXT_DATA_ENTRY(zba, PRIV_VERSION_1_12_0, ext_zba)
 *             ISA_EXPERIMENTAL_EXT_DATA_ENTRY(zvabd, ...)   experimental
 *             ISA_INTERNAL_EXT_DATA_ENTRY(ziccif, ...)      no switch, in riscv,isa
 *   2023-07-  MISA_EXT_INFO(RVV, "v", "Vector operations")  single letters
 *
 * A name counts as added when no line of the file names it just before, in
 * any form: moving entries between arrays, renaming a macro or reordering
 * (148499b343, "fix zama16b order in isa_edata_arr[]") adds nothing, and nor
 * does a name coming back after a gap: the single letters left the file's
 * table forms for a while and returned with misa_ext_info_arr[] (2023). The
 * one real comeback, B, is curated (scripts/sync_qemu_history.mjs).
 * tests/qemu-history.test.mjs runs these against a small repository it builds.
 */
import { git } from './kernel-git.mjs';

export const TABLE_FILE = 'target/riscv/cpu.c';

/**
 * QEMU's own names for an extension: the earlier ones the toolchain sync also
 * reads (x-aia, x-epmp), and "debug", the switch for the Sdtrig trigger
 * module since 7.1.
 */
export const QEMU_RENAMES = { aia: ['smaia', 'ssaia'], epmp: ['smepmp'], debug: ['sdtrig'] };

const FORMS = [
  [/ISA_EXPERIMENTAL_EXT_DATA_ENTRY\(\s*(\w+)/g, 'experimental'],
  [/ISA_INTERNAL_EXT_DATA_ENTRY\(\s*(\w+)/g, 'internal'],
  [/ISA_EXT_DATA_ENTRY\(\s*(\w+)/g, 'listed'],
  [/MISA_EXT_INFO\(\s*RV\w+\s*,\s*"([a-z])"/g, 'supported'],
  [/(?:DEFINE_PROP_BOOL|MULTI_EXT_CFG_BOOL)\(\s*"x-([A-Za-z]\w*)"/g, 'experimental'],
  [/(?:DEFINE_PROP_BOOL|MULTI_EXT_CFG_BOOL)\(\s*"([A-Za-z]\w*)"/g, 'supported'],
];
const TIERS = ['supported', 'experimental', 'internal', 'listed'];

/**
 * The tier an extension is in, from the tiers its lines carry. The switch
 * decides: until 2026 isa_edata_arr[] only fed the device tree, and an entry
 * there sat beside an "x-" switch for years (Zvfh, the vector crypto set,
 * the Zc* set). Since QEMU builds its switches from that array (e499a42786c4,
 * 2026-05), a plain entry there is a plain switch.
 */
export function tierOf(tiers) {
  if (tiers.includes('supported')) return 'supported';
  if (tiers.includes('experimental')) return 'experimental';
  if (tiers.includes('internal')) return 'internal';
  return tiers.includes('listed') ? 'supported' : null;
}

/** The extensions one line of cpu.c names, as `tier:name` (name lower case). */
export function tableNames(line) {
  const out = [];
  let rest = line;
  for (const [re, tier] of FORMS)
    rest = rest.replace(re, (_, name) => {
      const lower = name.toLowerCase();
      for (const n of QEMU_RENAMES[lower] ?? [lower]) out.push(`${tier}:${n}`);
      return '';
    });
  return out;
}

/*
 * The switch each form gives a user, as typed after -cpu (rv64,zba=on): a
 * property's own name, an experimental array entry's "x-" name, a letter's
 * name. Internal entries have none, and before 2026 an ISA_EXT_DATA_ENTRY
 * sat beside a property of the same name, so its name is that switch too.
 */
const SWITCH_FORMS = [
  [/ISA_EXPERIMENTAL_EXT_DATA_ENTRY\(\s*(\w+)/g, (n) => `x-${n}`],
  [/ISA_INTERNAL_EXT_DATA_ENTRY\(\s*(\w+)/g, null],
  [/ISA_EXT_DATA_ENTRY\(\s*(\w+)/g, (n) => n],
  [/MISA_EXT_INFO\(\s*RV\w+\s*,\s*"([a-z])"/g, (n) => n],
  // The paging modes: riscv_add_satp_mode_properties() (sv32 on RV32 only).
  [/object_property_add\(\s*obj\s*,\s*"(sv\d+)"/g, (n) => n],
  [/(?:DEFINE_PROP_BOOL|MULTI_EXT_CFG_BOOL)\(\s*"(x-[A-Za-z]\w*)"/g, (n) => n],
  [/(?:DEFINE_PROP_BOOL|MULTI_EXT_CFG_BOOL)\(\s*"([A-Za-z]\w*)"/g, (n) => n],
];

/** The switches one line of cpu.c gives: [{ name (the extension, lower case), option }]. */
export function tableSwitches(line) {
  const out = [];
  let rest = line;
  for (const [re, option] of SWITCH_FORMS)
    rest = rest.replace(re, (_, raw) => {
      const lower = raw.replace(/^x-/, '').toLowerCase();
      if (option)
        for (const name of QEMU_RENAMES[lower] ?? [lower]) out.push({ name, option: option(raw) });
      return '';
    });
  return out;
}

const SEP = '\u001f';
const START = '\u001e';

/**
 * Every non-merge commit that changed which extensions cpu.c names, oldest
 * first: { sha, commit: { message, author, committer }, adds, promotes }.
 * `adds` are names (lower case) no earlier version of the file named, with the
 * tier they arrived in and the switch the commit gave them (`option`, null for
 * an internal one); `promotes` are names that were only experimental since
 * they arrived and now appear in another tier.
 */
export function tableCommits(repo) {
  const log = git(repo, [
    'log',
    '--reverse',
    '--no-merges',
    '--unified=0',
    `--format=${START}%H${SEP}%an${SEP}%cn${SEP}%cI${SEP}%B${SEP}`,
    '-p',
    '--',
    TABLE_FILE,
  ]);
  const present = new Map(); // tier:name -> lines naming it
  const arrived = new Map(); // name -> tier it first arrived in
  const plain = new Set(); // names that have appeared outside the experimental tier
  const total = (name) =>
    TIERS.reduce((n, tier) => n + Math.max(0, present.get(`${tier}:${name}`) ?? 0), 0);
  const out = [];
  for (const chunk of log.split(START).slice(1)) {
    const [sha, author, committer, date, ...rest] = chunk.split(SEP);
    const diff = rest.pop();
    const message = rest.join(SEP).replace(/\n+$/, '');
    const delta = new Map();
    const given = new Map(); // name -> switches the commit's added lines give it
    for (const line of diff.split('\n')) {
      const sign = /^\+(?!\+\+)/.test(line) ? 1 : /^-(?!--)/.test(line) ? -1 : 0;
      if (sign) for (const k of tableNames(line)) delta.set(k, (delta.get(k) ?? 0) + sign);
      if (sign > 0)
        for (const { name, option } of tableSwitches(line))
          given.set(name, [...(given.get(name) ?? []), option]);
    }
    // The switch a user types: an "x-" one while experimental, else a plain one.
    const optionFor = (name, tier) =>
      tier === 'internal'
        ? null
        : ((given.get(name) ?? []).find((o) => o.startsWith('x-') === (tier === 'experimental')) ??
          null);
    const adds = [];
    const promotes = [];
    const promotedTo = new Map();
    const touched = new Set([...delta.keys()].map((k) => k.split(':')[1]));
    const before = new Map([...touched].map((name) => [name, total(name)]));
    for (const [key, d] of delta) present.set(key, (present.get(key) ?? 0) + d);
    for (const name of touched) {
      const now = total(name);
      const tier = tierOf(TIERS.filter((t) => (present.get(`${t}:${name}`) ?? 0) > 0));
      if (!now) continue;
      if (!before.get(name) && !arrived.has(name)) {
        adds.push({ id: name, tier, option: optionFor(name, tier) });
        arrived.set(name, tier);
        if (tier !== 'experimental') plain.add(name);
        continue;
      }
      if (tier !== 'experimental' && !plain.has(name)) {
        plain.add(name);
        if (arrived.get(name) === 'experimental') promotes.push(name);
      }
      if (promotes.includes(name)) promotedTo.set(name, optionFor(name, tier));
    }
    if (adds.length || promotes.length)
      out.push({
        sha: sha.trim(),
        commit: { message, author: { name: author }, committer: { name: committer, date } },
        adds,
        promotes: [...new Set(promotes)],
        promotedTo: Object.fromEntries(promotedTo),
      });
  }
  return out;
}

/** One commit, in the shape tableCommits() gives (without adds). */
export function commitAt(repo, sha) {
  const [full, author, committer, date, ...message] = git(repo, [
    'show',
    '-s',
    `--format=%H${SEP}%an${SEP}%cn${SEP}%cI${SEP}%B`,
    sha,
  ]).split(SEP);
  return {
    sha: full.trim(),
    commit: {
      message: message.join(SEP).replace(/\n+$/, ''),
      author: { name: author },
      committer: { name: committer, date },
    },
    adds: [],
    promotes: [],
  };
}

/** What cpu.c names at `ref`: name (lower case) -> its tier. */
export function currentTable(repo, ref = 'HEAD') {
  const tiers = new Map();
  for (const line of git(repo, ['show', `${ref}:${TABLE_FILE}`]).split('\n'))
    for (const key of tableNames(line)) {
      const [tier, name] = key.split(':');
      tiers.set(name, [...(tiers.get(name) ?? []), tier]);
    }
  return new Map([...tiers].map(([name, t]) => [name, tierOf(t)]));
}

/**
 * The switch each extension has at `ref`: its plain one, else its "x-" one;
 * none for an internal extension (name lower case -> option).
 */
export function currentSwitches(repo, ref = 'HEAD') {
  const all = new Map();
  for (const line of git(repo, ['show', `${ref}:${TABLE_FILE}`]).split('\n'))
    for (const { name, option } of tableSwitches(line))
      all.set(name, [...(all.get(name) ?? []), option]);
  return new Map(
    [...all].map(([name, options]) => [
      name,
      options.find((o) => !o.startsWith('x-')) ?? options[0],
    ]),
  );
}

/** The patch a commit was applied from: its Message-ID trailer, without the brackets. */
export function messageIdOf(message) {
  const all = [...message.matchAll(/^Message-I[Dd]:\s*<([^>\s]+)>/gm)].map((m) => m[1]);
  return all.at(-1) ?? null;
}

const RELEASE = /^v(\d+)\.(\d+)\.0$/;
const byVersion = (a, b) => {
  const [, am, an] = a.match(RELEASE);
  const [, bm, bn] = b.match(RELEASE);
  return Number(am) - Number(bm) || Number(an) - Number(bn);
};

/** The first release (vX.Y.0, no -rc) containing the commit, with its date in UTC; null if none. */
export function firstRelease(repo, sha) {
  const tags = git(repo, ['tag', '--contains', sha, '--list', 'v*'])
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => RELEASE.test(t))
    .sort(byVersion);
  if (!tags.length) return null;
  const seconds = Number(
    git(repo, ['for-each-ref', '--format=%(creatordate:unix)', `refs/tags/${tags[0]}`]).trim(),
  );
  return {
    version: tags[0].slice(1).replace(/\.0$/, ''),
    date: new Date(seconds * 1000).toISOString().slice(0, 10),
  };
}

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  TABLE_FILES,
  commitAt,
  currentTable,
  firstRelease,
  tableCommits,
  tableNames,
} from '../scripts/gcc-git.mjs';
import { gitEnv } from '../scripts/kernel-git.mjs';
import { FAMILIES } from '../scripts/upstream-curated.mjs';
import {
  GCC_ARCHIVE,
  GCC_CURATED,
  GCC_DATA,
  GCC_INDEX,
  GCC_PROVIDED,
  gccProject,
} from '../scripts/sync_gcc_history.mjs';
import { buildIndex } from '../scripts/sync_upstream_history.mjs';
import {
  archiveParts,
  checkCitations,
  isConsumer,
  seriesFor,
} from '../scripts/upstream-history-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = JSON.parse(fs.readFileSync(GCC_DATA, 'utf8'));
const INDEX = JSON.parse(fs.readFileSync(GCC_INDEX, 'utf8'));
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'riscv_extensions.json'), 'utf8'),
);
const CATALOG_IDS = new Set(
  Object.values(CATALOG)
    .filter(Array.isArray)
    .flat()
    .map((e) => e.id),
);

function fakeGcc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isa-gcc-'));
  const g = (args, date = '2025-05-01T12:00:00Z') =>
    execFileSync('git', ['-C', dir, ...args], {
      env: {
        ...gitEnv(),
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
      encoding: 'utf8',
    });
  g(['init', '-q', '-b', 'main']);
  g(['config', 'user.name', 'Test']);
  g(['config', 'user.email', 'test@example.com']);
  g(['config', 'core.autocrlf', 'false']);
  g(['config', 'commit.gpgsign', 'false']);
  g(['config', 'tag.gpgsign', 'false']);

  const write = (rel, content) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const commit = (msg, date) => {
    g(['add', '.'], date);
    g(['commit', '-q', '-m', msg], date);
    return g(['rev-parse', 'HEAD']).trim();
  };

  // Initial table in riscv-common.c (GCC 9 style, exercising <10 numeric tag sort vs >=10).
  const commonC = 'gcc/common/config/riscv/riscv-common.c';
  const commonCc = 'gcc/common/config/riscv/riscv-common.cc';
  const extDef = 'gcc/config/riscv/riscv-ext.def';

  write(
    commonC,
    `static const struct riscv_ext_version riscv_ext_version_table[] =\n{\n  {"i", ISA_SPEC_CLASS_NONE, 2, 1},\n  {"zba", ISA_SPEC_CLASS_NONE, 1, 0},\n  {NULL, ISA_SPEC_CLASS_NONE, 0, 0}\n};\n`,
  );
  const c1 = commit('RISC-V: Initial table', '2019-01-10T10:00:00Z');
  g(['tag', '-a', 'releases/gcc-9.1.0', '-m', 'GCC 9.1.0'], '2019-05-03T12:00:00Z');

  // Bookkeeping rename .c -> .cc: must not re-date any extension.
  fs.mkdirSync(path.join(dir, path.dirname(commonCc)), { recursive: true });
  fs.renameSync(path.join(dir, commonC), path.join(dir, commonCc));
  const c2 = commit('Rename .c files to .cc files.', '2022-01-17T10:00:00Z');
  g(['tag', '-a', 'releases/gcc-10.1.0', '-m', 'GCC 10.1.0'], '2020-05-07T12:00:00Z');
  g(['tag', '-a', 'releases/gcc-12.1.0', '-m', 'GCC 12.1.0'], '2022-05-06T12:00:00Z');
  // Point release must be ignored in favor of N.1.0.
  g(['tag', '-a', 'releases/gcc-12.2.0', '-m', 'GCC 12.2.0'], '2022-08-19T12:00:00Z');

  // Bookkeeping table move to riscv-ext.def + later drop of riscv_ext_version_table:
  // neither commit adds extensions.
  write(
    extDef,
    `DEFINE_RISCV_EXT(\n  /* NAME */ i,\n  /* UPPERCASE_NAME */ RVI,\n  /* EXTRA_EXTENSION_FLAGS */ 0)\n\nDEFINE_RISCV_EXT (\n  /* NAME */ zba,\n  /* UPPERCASE_NAME */ ZBA,\n  /* EXTRA_EXTENSION_FLAGS */ 0)\n`,
  );
  const c3 = commit(
    'RISC-V: Introduce riscv-ext*.def to define extensions',
    '2025-05-07T10:00:00Z',
  );

  write(commonCc, `/* riscv_ext_version_table removed */\n`);
  const c4 = commit('RISC-V: Drop riscv_ext_version_table', '2025-05-08T10:00:00Z');

  // Genuine new extension added to riscv-ext.def for GCC 16.
  write(
    extDef,
    `${fs.readFileSync(path.join(dir, extDef), 'utf8')}\nDEFINE_RISCV_EXT(\n  /* NAME */ zacas,\n  /* UPPERCASE_NAME */ ZACAS,\n  /* EXTRA_EXTENSION_FLAGS */ 0)\n`,
  );
  const c5 = commit('RISC-V: Add basic support for the Zacas extension', '2025-06-01T10:00:00Z');
  g(['tag', '-a', 'releases/gcc-16.1.0', '-m', 'GCC 16.1.0'], '2026-04-30T12:00:00Z');

  // Merged on trunk after 16.1.0, not in any release yet.
  write(
    extDef,
    `${fs.readFileSync(path.join(dir, extDef), 'utf8')}\nDEFINE_RISCV_EXT(\n  /* NAME */ zalasr,\n  /* UPPERCASE_NAME */ ZALASR,\n  /* EXTRA_EXTENSION_FLAGS */ 0)\n`,
  );
  const c6 = commit('RISC-V: Support Zalasr extension.', '2026-05-20T10:00:00Z');

  return { dir, c1, c2, c3, c4, c5, c6 };
}

test('tableNames parses both riscv_ext_version_table and DEFINE_RISCV_EXT', () => {
  const c = `
    static const struct riscv_ext_version riscv_ext_version_table[] = {
      {"i", ISA_SPEC_CLASS_20191213, 2, 1},
      {"zba", ISA_SPEC_CLASS_NONE, 1, 0},
      {NULL, ISA_SPEC_CLASS_NONE, 0, 0}
    };
  `;
  assert.deepEqual([...tableNames(c)], ['i', 'zba']);

  const def = `
    /* Format of DEFINE_RISCV_EXT: */
    DEFINE_RISCV_EXT(
      /* NAME */ e,
      /* UPPERCASE_NAME */ RVE)
    DEFINE_RISCV_EXT (
      /* NAME */ zvfofp8min,
      /* UPPERCASE_NAME */ ZVFOFP8MIN)
  `;
  assert.deepEqual([...tableNames(def)], ['e', 'zvfofp8min']);
});

test('archiveParts recognizes both lore.kernel.org and inbox.sourceware.org URLs', () => {
  assert.deepEqual(archiveParts('https://lore.kernel.org/linux-riscv/abc@x/'), {
    origin: 'https://lore.kernel.org',
    list: 'linux-riscv',
    id: 'abc@x',
  });
  assert.deepEqual(archiveParts('https://inbox.sourceware.org/gcc-patches/20260101.1@gnu.org/'), {
    origin: 'https://inbox.sourceware.org',
    list: 'gcc-patches',
    id: '20260101.1@gnu.org',
  });
  assert.equal(archiveParts('https://github.com/riscv/riscv-isa-manual'), null);
});

test('gccProject configures sourceware gcc-patches and strips GCC subject prefixes', () => {
  const p = gccProject('/tmp/gcc');
  assert.equal(p.archive, GCC_ARCHIVE);
  assert.equal(p.list, 'gcc-patches');
  assert.equal(p.fallbackList, null);
  assert.equal('RISC-V: Add Zba extension'.replace(p.prefix, ''), 'Add Zba extension');
  assert.equal(p.coverTitle('anything'), null);
});

test('gcc-git reads table history, ignores renames/moves, and resolves N.1.0 releases', () => {
  const { dir, c1, c2, c3, c4, c5, c6 } = fakeGcc();
  try {
    assert.ok(TABLE_FILES.includes('gcc/config/riscv/riscv-ext.def'));
    assert.ok(TABLE_FILES.includes('gcc/common/config/riscv/riscv-common.cc'));
    assert.ok(TABLE_FILES.includes('gcc/common/config/riscv/riscv-common.c'));

    const commits = tableCommits(dir);
    assert.deepEqual(
      commits.map((c) => [c.sha, c.adds]),
      [
        [c1, ['i', 'zba']],
        [c5, ['zacas']],
        [c6, ['zalasr']],
      ],
    );
    // Bookkeeping commits never appear as extension additions.
    for (const noop of [c2, c3, c4]) assert.ok(!commits.some((c) => c.sha === noop));

    assert.equal(commitAt(dir, c5).commit.author.name, 'Test');
    assert.deepEqual([...currentTable(dir)], ['i', 'zba', 'zacas', 'zalasr']);

    // Numeric release sort chooses 9 over 10/12, ignores 12.2.0 point tag, null when unreleased.
    assert.deepEqual(firstRelease(dir, c1), { version: '9', date: '2019-05-03' });
    assert.deepEqual(firstRelease(dir, c5), { version: '16', date: '2026-04-30' });
    assert.equal(firstRelease(dir, c6), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a family is in GCC once every member is, dated by the last one', () => {
  const { dir } = fakeGcc();
  const g = (...args) =>
    execFileSync('git', ['-C', dir, ...args], { env: gitEnv(), encoding: 'utf8' }).trim();
  const add = (names) => {
    fs.appendFileSync(
      path.join(dir, 'gcc/config/riscv/riscv-ext.def'),
      names.map((n) => `\nDEFINE_RISCV_EXT(\n  /* NAME.  */ ${n},\n  0)\n`).join(''),
    );
    g('commit', '-q', '-am', `RISC-V: Add ${names.join(', ')}`);
    return g('rev-parse', 'HEAD');
  };
  try {
    const [last, ...others] = FAMILIES.zvdota;
    add(others);
    assert.ok(!currentTable(dir).has('zvdota'), 'one member is still missing');
    assert.ok(!tableCommits(dir).some((c) => c.adds.includes('zvdota')));
    const sha = add([last]);
    assert.ok(currentTable(dir).has('zvdota'));
    assert.ok(!currentTable(dir).has('zvbdota'), 'the other family has no member here');
    assert.deepEqual(
      tableCommits(dir)
        .filter((c) => c.adds.includes('zvdota'))
        .map((c) => c.sha),
      [sha],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('committed GCC data names catalogue extensions, keeps dates in order, and matches its index', () => {
  assert.deepEqual(buildIndex(DATA), INDEX);
  assert.ok(Object.keys(DATA.extensions).length >= 140);

  for (const [id, e] of Object.entries(DATA.extensions)) {
    assert.ok(CATALOG_IDS.has(id), `${id} not in catalogue`);
    const s = DATA.series[e.series];
    assert.ok(s, `${id} references missing series ${e.series}`);
    assert.ok(s.commit, `${id} missing commit`);
    assert.ok(s.release?.version && s.release?.date, `${id} missing release`);
    assert.ok(s.versions.length > 0, `${id} missing versions`);
    assert.ok(s.firstPatch <= s.versions[0].date, `${id} firstPatch > first version`);
    assert.ok(
      s.versions.at(-1).date <= s.commit.applied,
      `${id} last version ${s.versions.at(-1).date} > applied ${s.commit.applied}`,
    );
    assert.ok(
      s.commit.applied <= s.release.date,
      `${id} applied ${s.commit.applied} > release ${s.release.date}`,
    );
    for (const v of s.versions) {
      assert.ok(
        v.href.startsWith('https://inbox.sourceware.org/gcc-patches/'),
        `${id} unexpected version href ${v.href}`,
      );
    }
    if (s.ai) {
      assert.equal(s.ai.model, 'Claude Haiku 5.5');
      assert.ok(s.ai.summary && !/arn:aws|inference-profile|bedrock:/.test(s.ai.summary));
      const check = checkCitations(s.ai.summary, Math.max(...s.ai.sources.map((x) => x.n)));
      assert.ok(check.ok, `${id} failed citation gate`);
    }
  }

  for (const [id, p] of Object.entries(DATA.pending ?? {})) {
    assert.ok(CATALOG_IDS.has(id), `pending ${id} not in catalogue`);
    assert.ok(!DATA.extensions[id], `${id} in both extensions and pending`);
    assert.ok(p.versions.length > 0, `pending ${id} has no versions`);
  }

  for (const id of Object.keys(GCC_CURATED)) {
    assert.ok(
      DATA.extensions[id] || DATA.pending[id]?.merged,
      `curated ${id} missing from GCC extensions or pending merged`,
    );
  }
  for (const id of Object.keys(GCC_PROVIDED)) {
    assert.ok(!DATA.pending[id], `provided ${id} should not appear in pending`);
  }

  // Zk/Zkn/Zks curates its real Scalar Cryptography series and cover letters.
  const zkSeries = DATA.series[DATA.extensions.Zk.series];
  assert.equal(zkSeries.title, 'RISC-V: add gcc support for Scalar Cryptography');
  assert.equal(zkSeries.curated, true);
  assert.equal(zkSeries.versions.length, 2);

  // Intrinsic-only series are filtered by seriesFor/isConsumer (e.g. Zvfbfa),
  // while Zvfofp8min keeps Lino Hsing-Yu Peng's 2026 series without the 2025 posting.
  assert.equal(DATA.pending.Zvfbfa, undefined);
  assert.equal(isConsumer('RISC-V: Add zvfbfa and zvfofp8min intrinsic.'), true);
  assert.equal(DATA.pending.Zvfofp8min.title, 'RISC-V: Add Zvfofp8min intrinsic support');
  assert.ok(DATA.pending.Zvfofp8min.firstPatch >= '2026-01-01');
  assert.deepEqual(DATA.pending.Zvfofp8min.merged, {
    commit: '8bef821de3b3',
    applied: '2026-06-02',
  });
  // GCC's table lists only the members of these two families.
  for (const id of ['Zvdota', 'Zvbdota'])
    assert.equal(
      DATA.pending[id]?.merged?.commit ?? DATA.extensions[id]?.series,
      '3eaabb026f6c',
      `${id} landed with its members`,
    );
  assert.deepEqual(
    seriesFor(
      [
        {
          title: 'RISC-V: Add zvfbfa and zvfofp8min intrinsic.',
          postings: [
            {
              date: new Date('2025-04-14'),
              titles: new Set(['add zvfbfa and zvfofp8min intrinsic']),
            },
          ],
        },
      ],
      'Zvfbfa',
    ),
    [],
  );
});

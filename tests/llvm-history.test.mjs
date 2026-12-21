import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitEnv } from '../scripts/kernel-git.mjs';
import { FAMILIES } from '../scripts/upstream-curated.mjs';
import {
  TABLE_FILES,
  commitAt,
  currentTable,
  firstRelease,
  parseIsaInfoExtensions,
  parseTdExtensions,
  releaseStanding,
  releaseTableHistory,
  reviewRefOf,
  tableCommits,
} from '../scripts/llvm-git.mjs';
import {
  LLVM_BOT,
  canonicalName,
  confirmedCommitName,
  fetchGithubPr,
  fetchOpenRiscvPrs,
  llvmReviewMessages,
  parseGithubPr,
  parsePhabDate,
  parsePhabricatorHtml,
} from '../scripts/llvm-review.mjs';
import {
  LLVM_CURATED,
  LLVM_DATA,
  LLVM_DIRECT_NOTES,
  LLVM_INDEX,
  LLVM_PROVIDED,
} from '../scripts/sync_llvm_history.mjs';
import {
  inputHash,
  render as renderSummaryPrompt,
  summarize,
} from '../scripts/summarize_upstream_history.mjs';
import { buildIndex } from '../scripts/sync_upstream_history.mjs';
import { checkCitations } from '../scripts/upstream-history-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = JSON.parse(fs.readFileSync(LLVM_DATA, 'utf8'));
const INDEX = JSON.parse(fs.readFileSync(LLVM_INDEX, 'utf8'));
const TOOLCHAIN = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'toolchain-support.json'), 'utf8'),
);
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'riscv_extensions.json'), 'utf8'),
);
const CATALOG_IDS = new Set(
  Object.values(CATALOG)
    .filter(Array.isArray)
    .flat()
    .map((e) => e.id),
);

function fakeLlvm() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isa-llvm-'));
  const g = (args, date = '2024-01-10T12:00:00Z') =>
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
  const commit = (msg, date, branch) => {
    g(['add', '.'], date);
    g(['commit', '-q', '-m', msg], date);
    const sha = g(['rev-parse', 'HEAD']).trim();
    if (branch) return sha;
    return sha;
  };

  const tdOld = 'llvm/lib/Target/RISCV/RISCV.td';
  const tdNew = 'llvm/lib/Target/RISCV/RISCVFeatures.td';
  const isaInfo = 'llvm/lib/Support/RISCVISAInfo.cpp';

  // Legacy RISCV.td with pre-2021 experimental-v / experimental-zba and supported m.
  write(
    tdOld,
    [
      'def FeatureStdExtM : SubtargetFeature<"m", "HasStdExtM", "true", "\'M\'">;',
      'def FeatureExtZba : SubtargetFeature<"experimental-zba", "HasStdExtZba", "true", "\'Zba\'">;',
    ].join('\n') + '\n',
  );
  const cInit = commit('[RISCV] Add M and experimental Zba', '2021-01-22T12:00:00Z');
  g(['tag', '-a', 'llvmorg-12.0.0', '-m', 'LLVM 12.0.0'], '2021-04-14T12:00:00Z');

  // Zba graduates to supported + refactor move RISCV.td -> RISCVFeatures.td.
  write(tdOld, '/* moved to RISCVFeatures.td */\n');
  write(
    tdNew,
    [
      'def FeatureStdExtM : SubtargetFeature<"m", "HasStdExtM", "true", "\'M\'">;',
      'def FeatureStdExtZba : SubtargetFeature<"zba", "HasStdExtZba", "true", "\'Zba\'">;',
      'def FeatureStdExtZicond : SubtargetFeature<"experimental-zicond", "HasStdExtZicond", "true", "\'Zicond\'">;',
      'def FeatureStdExtZacas : SubtargetFeature<"experimental-zacas", "HasStdExtZacas", "true", "\'Zacas\'">;',
      'foreach i = { 6-16 } in { defvar I = !shl(1, i); def FeatureStdExtZvl#I#b : RISCVExtension<1, 0, "Zvl">; }',
    ].join('\n') + '\n',
  );
  write(
    isaInfo,
    'static const RISCVSupportedExtension SupportedExtensions[] = { {"m", {2, 0}}, {"zba", {1, 0}}, };\n' +
      'static const RISCVSupportedExtension SupportedExperimentalExtensions[] = { {"zicond", {1, 0}}, {"zacas", {1, 0}}, };\n',
  );
  const cSplit = commit(
    '[RISCV] Graduate Zba and add Zicond/Zacas (#70001)',
    '2023-07-01T12:00:00Z',
  );
  g(['tag', '-a', 'llvmorg-17.0.0', '-m', 'LLVM 17.0.0'], '2023-09-19T12:00:00Z');

  // Graduate Zicond and Zacas (temporary promotion #83195 on main).
  write(
    tdNew,
    [
      'def FeatureStdExtM : SubtargetFeature<"m", "HasStdExtM", "true", "\'M\'">;',
      'def FeatureStdExtZba : RISCVExtension<1, 0, "\'Zba\'">;',
      'def FeatureStdExtZicond : RISCVExtension<"zicond", 1, 0, "\'Zicond\'">;',
      'def FeatureStdExtZacas : RISCVExtension<"zacas", 1, 0, "\'Zacas\'">;',
      'foreach i = { 6 - 16 } in { defvar I = !shl(1, i); def FeatureStdExtZvl#I#b : RISCVExtension<1, 0, "Zvl">; }',
    ].join('\n') + '\n',
  );
  const cZicondZacasTmp = commit(
    '[RISCV] Graduate Zicond and Zacas (#79811)',
    '2024-02-28T12:00:00Z',
  );

  // Revert Zacas back to experimental BEFORE release/19.x (#99898).
  write(
    tdNew,
    [
      'def FeatureStdExtM : SubtargetFeature<"m", "HasStdExtM", "true", "\'M\'">;',
      'def FeatureStdExtZba : RISCVExtension<1, 0, "\'Zba\'">;',
      'def FeatureStdExtZicond : RISCVExtension<"zicond", 1, 0, "\'Zicond\'">;',
      'def FeatureStdExtZacas : RISCVExperimentalExtension<"zacas", 1, 0, "\'Zacas\'">;',
      'foreach i = { 6 - 16 } in { defvar I = !shl(1, i); def FeatureStdExtZvl#I#b : RISCVExtension<1, 0, "Zvl">; }',
    ].join('\n') + '\n',
  );
  commit('[RISCV] Mark zacas as experimental again (#99898)', '2024-07-23T12:00:00Z');

  // Simulate release/18.x cherry-pick backport: Zicond supported on release/18.x even though main commit was tagged later!
  g(['checkout', '-q', '-b', 'release/18.x', cSplit]);
  write(
    isaInfo,
    'static const RISCVSupportedExtension SupportedExtensions[] = { {"m", {2, 0}}, {"zba", {1, 0}}, {"zicond", {1, 0}}, };\n' +
      'static const RISCVSupportedExtension SupportedExperimentalExtensions[] = { {"zacas", {1, 0}}, };\n',
  );
  commit('Backport [RISCV] Graduate Zicond (#80018)', '2024-02-10T12:00:00Z');
  g(['tag', '-a', 'llvmorg-18.1.0', '-m', 'LLVM 18.1.0'], '2024-03-06T12:00:00Z');

  g(['checkout', '-q', 'main']);
  g(['tag', '-a', 'llvmorg-19.1.0', '-m', 'LLVM 19.1.0'], '2024-09-17T12:00:00Z');

  // Re-promote Zacas after 19.1.0 (#109651) for LLVM 20.
  write(
    tdNew,
    [
      'def FeatureStdExtM : SubtargetFeature<"m", "HasStdExtM", "true", "\'M\'">;',
      'def FeatureStdExtZba : RISCVExtension<1, 0, "\'Zba\'">;',
      'def FeatureStdExtZicond : RISCVExtension<"zicond", 1, 0, "\'Zicond\'">;',
      'def FeatureStdExtZacas : RISCVExtension<"zacas", 1, 0, "\'Zacas\'">;',
      'foreach i = { 6 - 16 } in { defvar I = !shl(1, i); def FeatureStdExtZvl#I#b : RISCVExtension<1, 0, "Zvl">; }',
    ].join('\n') + '\n',
  );
  const cZacasFinal = commit(
    '[RISCV] Mark Zacas as non-experimental (#109651)',
    '2024-09-25T12:00:00Z',
  );
  g(['tag', '-a', 'llvmorg-20.1.0', '-m', 'LLVM 20.1.0'], '2025-03-04T12:00:00Z');

  // Add remaining dummy Feature defs so currentTable() size check (>=10) succeeds when run on fake repo.
  for (let i = 0; i < 6; i += 1) {
    // already have M, Zba, Zicond, Zacas + 11 Zvl*b entries = 15 entries (>10)!
  }

  return { dir, cInit, cSplit, cZicondZacasTmp, cZacasFinal };
}

test('parseTdExtensions and parseIsaInfoExtensions parse all LLVM TableGen and C++ forms', () => {
  const td = `
    def FeatureRV32E : SubtargetFeature<"e", "IsRV32E", "true", "RV32E">;
    def FeatureExtV : SubtargetFeature<"experimental-v", "HasStdExtV", "true", "V">;
    def FeatureStdExtZba : RISCVExtension<1, 0, "Zba">;
    def FeaturesStdExtSsqosid : RISCVExperimentalExtension<"ssqosid", 1, 0, "Ssqosid">;
    foreach i = { 6 - 8 } in {
      defvar I = !shl(1, i);
      def FeatureStdExtZvl#I#b : RISCVExtension<1, 0, "Zvl">;
    }
  `;
  const map = parseTdExtensions(td);
  assert.equal(map.get('e'), 'supported');
  assert.equal(map.get('v'), 'experimental');
  assert.equal(map.get('zba'), 'supported');
  assert.equal(map.get('ssqosid'), 'experimental');
  assert.equal(map.get('zvl64b'), 'supported');
  assert.equal(map.get('zvl256b'), 'supported');

  const cpp = `
    static const RISCVSupportedExtension SupportedExtensions[] = { {"zba", {1, 0}}, {"zfinx", {1, 0}} };
    static const RISCVSupportedExtension SupportedExperimentalExtensions[] = { {"zacas", {1, 0}} };
  `;
  const isa = parseIsaInfoExtensions(cpp);
  assert.equal(isa.get('zba'), 'supported');
  assert.equal(isa.get('zfinx'), 'supported');
  assert.equal(isa.get('zacas'), 'experimental');
});

test('reviewRefOf extracts GitHub PRs and Phabricator revisions from commit messages', () => {
  assert.deepEqual(reviewRefOf('[RISCV] Add B extension (#76893)\n'), {
    type: 'pr',
    number: 76893,
    url: 'https://github.com/llvm/llvm-project/pull/76893',
  });
  assert.deepEqual(
    reviewRefOf(
      '[RISCV][MC] Add Zaamo\nPull Request: https://github.com/llvm/llvm-project/pull/78970\n',
    ),
    {
      type: 'pr',
      number: 78970,
      url: 'https://github.com/llvm/llvm-project/pull/78970',
    },
  );
  assert.deepEqual(
    reviewRefOf('[RISCV] Assemble v-ext\nDifferential revision: https://reviews.llvm.org/D69987\n'),
    {
      type: 'phab',
      id: 'D69987',
      url: 'https://reviews.llvm.org/D69987',
    },
  );
  assert.equal(reviewRefOf('[RISCV] MC layer support for M\n\nllvm-svn: 317788'), null);
});

test('parsePhabricatorHtml and parseGithubPr normalize review discussions cleanly', () => {
  assert.equal(parsePhabDate('Nov 29 2022, 12:28 PM').toISOString(), '2022-11-29T12:28:00.000Z');
  const phabHtml = `
    <html><head><title>⚙ D69987 [RISCV] Assemble v-ext</title></head><body>
    <div>Summary</div><div class="phabricator-remarkup">Add vector assembly support across instructions.</div></div>
    <div class="phui-timeline-event-view"><a class="phabricator-anchor-view" id="1"></a>
      <div class="phui-timeline-title"><a class="phui-link-person">alice</a> created this revision.<span class="phui-timeline-extra">Nov 18 2019, 10:00 AM</span></div>
    </div>
    <div class="phui-timeline-event-view"><a class="phabricator-anchor-view" id="comment-2"></a>
      <div class="phui-timeline-title"><a class="phui-link-person">bob</a> accepted this revision.<span class="phui-timeline-extra">Nov 20 2019, 3:15 PM</span></div>
      <div class="phabricator-remarkup">Looks good to me after addressing the operand constraints.</div>
    </div>
    <div class="phui-timeline-event-view"><a class="phabricator-anchor-view" id="3"></a>
      <div class="phui-timeline-title"><a class="phui-link-person">llvmbot</a> closed this revision.<span class="phui-timeline-extra">Nov 21 2019, 9:00 AM</span></div>
    </div></body></html>
  `;
  const parsedPhab = parsePhabricatorHtml(phabHtml, 'D69987', 'Alice Example', {
    alice: 'Alice Example',
  });
  assert.equal(parsedPhab.title, '[RISCV] Assemble v-ext');
  assert.equal(parsedPhab.versions.length, 1);
  assert.deepEqual(parsedPhab.authors, ['Alice Example']);
  assert.deepEqual(parsedPhab.reviewedBy, ['bob']);
  assert.deepEqual(parsedPhab.review, { replies: 1, people: 1 });
  assert.ok(parsedPhab.messages.every((m) => m.text && m.text === m.body));
  assert.ok(!LLVM_BOT.test('bob'));
  assert.ok(LLVM_BOT.test('llvmbot'));

  // Without a confirmed mapping, commit author must NOT overwrite the Phabricator creator (D40001).
  const unconfirmedPhab = parsePhabricatorHtml(phabHtml, 'D69987', 'Alex Bradbury');
  assert.deepEqual(unconfirmedPhab.authors, ['alice']);
  assert.equal(
    confirmedCommitName('shiva0217', {
      authorName: 'Alex Bradbury',
      authorEmail: 'asb@lowrisc.org',
      message: 'MC support\n\nPatch by Shiva Chen.',
    }),
    '',
  );
  assert.equal(
    confirmedCommitName('reames', {
      authorName: 'Craig Topper',
      authorEmail: 'craig.topper@sifive.com',
      message: 'Landing on behalf of author',
    }),
    '',
  );
  assert.equal(
    confirmedCommitName('craig.topper', {
      authorName: 'Craig Topper',
      authorEmail: 'craig.topper@sifive.com',
      message: 'Differential Revision: https://reviews.llvm.org/D153742',
    }),
    'Craig Topper',
  );
  assert.equal(canonicalName('Shaoce SUN'), 'Shao-Ce SUN');

  const parsedPr = parseGithubPr({
    pr: {
      number: 109651,
      title: '[RISCV] Mark Zacas as non-experimental',
      html_url: 'https://github.com/llvm/llvm-project/pull/109651',
      created_at: '2024-09-20T09:00:00Z',
      user: { login: 'asb', name: 'Alex Bradbury' },
      body: 'Ratified ABI issue is resolved, so remove experimental.',
    },
    users: { topperc: 'Craig Topper' },
    reviews: [
      {
        id: 11,
        state: 'APPROVED',
        submitted_at: '2024-09-22T10:00:00Z',
        html_url: 'https://github.com/llvm/llvm-project/pull/109651#pullrequestreview-11',
        user: { login: 'topperc' },
        body: 'LGTM, thanks for wrapping up the ABI check.',
      },
    ],
    timeline: [
      {
        event: 'head_ref_force_pushed',
        created_at: '2024-09-21T08:00:00Z',
        actor: { login: 'asb' },
      },
    ],
  });
  assert.equal(parsedPr.versions.length, 2);
  assert.deepEqual(parsedPr.authors, ['Alex Bradbury']);
  assert.deepEqual(parsedPr.reviewedBy, ['Craig Topper']);
  assert.deepEqual(parsedPr.review, { replies: 1, people: 1 });
  assert.ok(parsedPr.messages.every((m) => m.text && m.text === m.body));
  assert.equal(parsedPr.messages[1].from, 'Craig Topper');
});

test('summarize_upstream_history renders LLVM messages with text and cites their URLs', async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'llvm-sum-test-'));
  try {
    fs.writeFileSync(
      path.join(tmpCache, 'llvm-pr-109651.json'),
      JSON.stringify({
        pr: {
          number: 109651,
          title: '[RISCV] Mark Zacas as non-experimental',
          html_url: 'https://github.com/llvm/llvm-project/pull/109651',
          created_at: '2024-09-20T09:00:00Z',
          user: { login: '4vtomat' },
          body: 'Ratified ABI issue is resolved, so Zacas is no longer experimental.',
        },
        users: { '4vtomat': 'Brandon Wu', topperc: 'Craig Topper' },
        reviews: [
          {
            id: 11,
            state: 'APPROVED',
            submitted_at: '2024-09-22T10:00:00Z',
            html_url: 'https://github.com/llvm/llvm-project/pull/109651#pullrequestreview-11',
            user: { login: 'topperc' },
            body: 'LGTM once the release notes mention Zacas graduation.',
          },
        ],
        issueComments: [],
        reviewComments: [],
        timeline: [],
      }),
    );
    const series = {
      commit: { sha: '614aeda93b22', subject: '[RISCV] Mark Zacas as non-experimental (#109651)' },
      release: { version: '20', date: '2025-03-04' },
      firstPatch: '2024-09-20',
      people: { author: 'Brandon Wu', reviewedBy: ['Craig Topper'] },
      versions: [
        {
          version: 'v1',
          date: '2024-09-20',
          href: 'https://github.com/llvm/llvm-project/pull/109651',
        },
      ],
    };
    const msgs = await llvmReviewMessages(series, { cacheDir: tmpCache });
    assert.equal(msgs.length, 2);
    const rendered = msgs.map(renderSummaryPrompt).join('\n');
    assert.ok(!rendered.includes('undefined'), 'prompt must not render undefined message text');
    assert.match(rendered, /Ratified ABI issue is resolved/);
    assert.match(rendered, /LGTM once the release notes/);
    const hash = inputHash(['Zacas'], series, msgs);
    assert.equal(hash.length, 16);

    const fakeResult = await summarize(['Zacas'], series, msgs, () => ({
      text: 'Zacas dropped its experimental flag once the ABI resolved [1, 2].',
      usage: { input: 100, output: 20, calls: 1 },
    }));
    assert.ok(fakeResult);
    assert.equal(
      fakeResult.sources[1].url,
      'https://github.com/llvm/llvm-project/pull/109651#pullrequestreview-11',
    );
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test('GitHub PR and open-PR pagination follow Link headers and fail loudly on truncation', async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'llvm-page-test-'));
  try {
    const pageFetch = async (url) => {
      const jsonRes = (body, link = '') => ({
        status: 200,
        ok: true,
        headers: new Headers(link ? { link } : {}),
        json: async () => body,
      });
      if (url.endsWith('/pulls/42')) {
        return jsonRes({
          number: 42,
          title: '[RISCV] Add TestExt',
          html_url: 'https://github.com/llvm/llvm-project/pull/42',
          created_at: '2025-01-01T00:00:00Z',
          user: { login: 'u1' },
          body: 'Initial support.',
        });
      }
      if (url.includes('/reviews?per_page=100') && !url.includes('page=2')) {
        return jsonRes(
          [
            {
              id: 1,
              state: 'COMMENTED',
              submitted_at: '2025-01-02T00:00:00Z',
              user: { login: 'u2' },
              body: 'First page comment.',
            },
          ],
          '<https://api.github.com/repos/llvm/llvm-project/pulls/42/reviews?per_page=100&page=2>; rel="next"',
        );
      }
      if (url.includes('/reviews?per_page=100&page=2')) {
        return jsonRes([
          {
            id: 2,
            state: 'APPROVED',
            submitted_at: '2025-01-03T00:00:00Z',
            user: { login: 'u2' },
            body: 'Second page approval.',
          },
        ]);
      }
      if (url.includes('/users/u1')) return jsonRes({ name: 'User One' });
      if (url.includes('/users/u2')) return jsonRes({ name: 'User Two' });
      return jsonRes([]);
    };

    const bundle = await fetchGithubPr(42, { cacheDir: tmpCache, fetchImpl: pageFetch });
    assert.equal(bundle.reviews.length, 2);
    assert.deepEqual(bundle.users, { u1: 'User One', u2: 'User Two' });

    const truncatedSearch = async () => ({
      status: 200,
      ok: true,
      headers: new Headers(),
      json: async () => ({
        total_count: 1050,
        items: Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: '[RISCV] X' })),
      }),
    });
    const searchCache = path.join(tmpCache, 'trunc');
    await assert.rejects(
      () => fetchOpenRiscvPrs({ cacheDir: searchCache, fetchImpl: truncatedSearch }),
      /truncated/i,
    );
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test('llvm-git reads pre-2021 experimental names, reverts, backports, and format guards', () => {
  const { dir, cInit, cSplit, cZacasFinal } = fakeLlvm();
  try {
    assert.ok(TABLE_FILES.includes('llvm/lib/Target/RISCV/RISCVFeatures.td'));
    assert.ok(TABLE_FILES.includes('llvm/lib/Target/RISCV/RISCV.td'));

    const commits = tableCommits(dir);
    const byId = new Map();
    const promoted = new Map();
    for (const c of commits) {
      for (const a of c.adds) byId.set(a.id, { sha: c.sha, tier: a.tier });
      for (const p of c.promotes) promoted.set(p, c.sha);
      for (const d of c.demotes) if (!c.adds.some((a) => a.id === d)) promoted.delete(d);
    }

    // Zba arrived as pre-2021 experimental-zba in cInit, NOT the RISCV.td->RISCVFeatures.td split.
    assert.deepEqual(byId.get('zba'), { sha: cInit, tier: 'experimental' });
    assert.equal(promoted.get('zba'), cSplit);

    // Reverted temporary Zacas promotion is ignored in favor of the surviving promotion cZacasFinal.
    assert.deepEqual(byId.get('zacas'), { sha: cSplit, tier: 'experimental' });
    assert.equal(promoted.get('zacas'), cZacasFinal);

    // Release tags detect cherry-picked Zicond backport to 18.1.0 and Zacas's real 20.1.0 graduation.
    const releases = releaseTableHistory(dir);
    assert.deepEqual(releaseStanding(releases, 'zicond'), {
      first: { version: '17', date: '2023-09-19' },
      experimental: { version: '17', date: '2023-09-19' },
      supported: { version: '18', date: '2024-03-06' },
    });
    assert.deepEqual(releaseStanding(releases, 'zacas'), {
      first: { version: '17', date: '2023-09-19' },
      experimental: { version: '17', date: '2023-09-19' },
      supported: { version: '20', date: '2025-03-04' },
    });

    assert.equal(commitAt(dir, cInit).commit.author.name, 'Test');
    assert.equal(firstRelease(dir, cInit).version, '12');
    assert.ok(currentTable(dir).size >= 15);
    assert.throws(() => parseTdExtensions('totally invalid') && currentTable('/nonexistent'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a family is in LLVM once every member is, and experimental until all are not', () => {
  const { dir } = fakeLlvm();
  const file = path.join(dir, 'llvm/lib/Target/RISCV/RISCVFeatures.td');
  const base = fs.readFileSync(file, 'utf8');
  const g = (...args) =>
    execFileSync('git', ['-C', dir, ...args], { env: gitEnv(), encoding: 'utf8' }).trim();
  const def = (tier) => (id) =>
    `def FeatureStdExt${id[0].toUpperCase()}${id.slice(1)}\n    : RISCV${tier}Extension<0, 2, "x">;\n`;
  const write = (subject, supported, experimental) => {
    fs.writeFileSync(
      file,
      base + supported.map(def('')).join('') + experimental.map(def('Experimental')).join(''),
    );
    g('commit', '-q', '-am', subject);
    return g('rev-parse', 'HEAD');
  };
  try {
    const all = FAMILIES.zvdota;
    write('[RISCV] Add most of Zvdota (#1)', [], all.slice(1));
    assert.ok(!currentTable(dir).has('zvdota'), 'one member is still missing');
    const added = write('[RISCV] Add the rest (#2)', [], all);
    assert.equal(currentTable(dir).get('zvdota'), 'experimental');
    write('[RISCV] Graduate one (#3)', all.slice(0, 1), all.slice(1));
    assert.equal(currentTable(dir).get('zvdota'), 'experimental', 'the others still are');
    const graduated = write('[RISCV] Graduate all (#4)', all, []);
    assert.equal(currentTable(dir).get('zvdota'), 'supported');

    const commits = tableCommits(dir);
    assert.deepEqual(
      commits.flatMap((c) => c.adds.filter((a) => a.id === 'zvdota').map((a) => [c.sha, a.tier])),
      [[added, 'experimental']],
    );
    assert.deepEqual(
      commits.filter((c) => c.promotes.includes('zvdota')).map((c) => c.sha),
      [graduated],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('committed LLVM data names catalogue extensions, keeps dates in order, agrees with toolchain-support, and matches its index', () => {
  assert.deepEqual(buildIndex(DATA), INDEX);
  assert.ok(Object.keys(DATA.extensions).length >= 160);

  for (const [id, e] of Object.entries(DATA.extensions)) {
    assert.ok(CATALOG_IDS.has(id), `${id} not in catalogue`);
    const s = DATA.series[e.series];
    assert.ok(s, `${id} references missing series ${e.series}`);
    assert.ok(s.commit?.sha && s.commit?.applied, `${id} missing commit`);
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

    // P has no entry in toolchain-support.json because NON_MARCH_IDS (src/marchUtils.js) excludes it from -march on purpose; LLVM data is right (experimental since 21).
    const ts = TOOLCHAIN.extensions[id.toLowerCase()]?.llvm;
    if (ts && !id.startsWith('RV')) {
      const expVer = e.experimental ? s.release.version : null;
      const supVer = e.experimental
        ? (e.experimental.until?.release?.version ?? null)
        : s.release.version;
      const clamp = (v) => (v && Number(v) < 14 ? '14' : v);
      assert.equal(clamp(supVer), ts.supported ?? null, `${id} supported release mismatch`);
      if (expVer && Number(expVer) >= 14) {
        assert.equal(expVer, ts.experimental ?? null, `${id} experimental release mismatch`);
      }
    }

    assert.ok(s.adds.includes(id), `${id} missing from ${e.series}.adds`);
    assert.deepEqual(
      [id, ...(e.landedWith ?? [])].sort(),
      [...s.adds].sort(),
      `${id} landedWith disagrees with ${e.series}.adds`,
    );

    if (s.ai) {
      assert.equal(s.ai.model, 'Claude Haiku 5.5');
      const check = checkCitations(s.ai.summary, Math.max(...s.ai.sources.map((x) => x.n)));
      assert.ok(check.ok, `${id} failed citation gate`);
    }
  }

  for (const [id, l] of Object.entries(DATA.listed ?? {})) {
    assert.ok(CATALOG_IDS.has(id), `listed ${id} not in catalogue`);
    assert.ok(l.release?.version, `listed ${id} missing release`);
  }
  for (const [id, p] of Object.entries(DATA.pending ?? {})) {
    assert.ok(CATALOG_IDS.has(id), `pending ${id} not in catalogue`);
    assert.ok(!DATA.extensions[id], `${id} in both extensions and pending`);
    assert.ok(p.versions.length > 0, `pending ${id} missing versions`);
  }

  for (const id of Object.keys(LLVM_CURATED)) {
    assert.ok(
      DATA.extensions[id] || DATA.listed[id] || DATA.pending[id]?.merged,
      `curated ${id} missing from LLVM data`,
    );
  }
  for (const id of Object.keys(LLVM_DIRECT_NOTES)) {
    assert.ok(DATA.listed[id], `direct commit ${id} expected in listed`);
  }
  for (const id of Object.keys(LLVM_PROVIDED)) {
    assert.ok(!DATA.pending[id], `provided ${id} should not appear in pending`);
  }

  for (const [key, s] of Object.entries(DATA.series)) {
    const members = Object.entries(DATA.extensions)
      .filter(([, e]) => e.series === key)
      .map(([id]) => id)
      .sort();
    assert.deepEqual([...s.adds].sort(), members, `series ${key} adds mismatch`);
    assert.notEqual(s.commit.committer, 'GitHub', `series ${key} left GitHub web-merge committer`);
  }

  // Review attribution & canonicalization checks (#740):
  assert.deepEqual(DATA.series['9f6aec4b7aab'].people.seriesAuthors, ['shiva0217']);
  assert.ok(
    DATA.series['9f6aec4b7aab'].versions.every((v) => v.author === 'shiva0217'),
    'D40001 version authors must stay shiva0217, not Alex Bradbury',
  );
  const rawJson = JSON.stringify(DATA);
  assert.ok(!rawJson.includes('Shaoce SUN'), 'Shaoce SUN must be merged into Shao-Ce SUN');
  assert.ok(!rawJson.includes('Shao-Ce Sun'), 'Shao-Ce Sun must be merged into Shao-Ce SUN');

  // Specific traps from #727 verified:
  assert.equal(DATA.series[DATA.extensions.Zicond.series].release.version, '17');
  assert.equal(DATA.extensions.Zicond.experimental.until.release.version, '18');
  assert.equal(DATA.series[DATA.extensions.Zalasr.series].release.version, '19');
  assert.equal(DATA.extensions.Zalasr.experimental.until.release.version, '22');
  assert.equal(DATA.series[DATA.extensions.Zfinx.series].release.version, '14');
  assert.equal(DATA.series[DATA.extensions.Zacas.series].release.version, '17');
  assert.equal(DATA.extensions.Zacas.experimental.until.release.version, '20');
  assert.equal(DATA.series[DATA.extensions.B.series].release.version, '19');
  // LLVM's table lists only the members of these two families.
  for (const id of ['Zvdota', 'Zvbdota'])
    assert.equal(DATA.series[DATA.extensions[id]?.series]?.release.version, '23', id);
  assert.ok(!DATA.series.fae40bd5a1d4.adds.includes('B'));
  assert.ok(DATA.series['26bb1b1dab8b'].adds.includes('Zvl65536b'));
  assert.equal(DATA.series[DATA.extensions.V.series].release.version, '11');
  assert.equal(DATA.series[DATA.extensions.Zba.series].release.version, '12');
});

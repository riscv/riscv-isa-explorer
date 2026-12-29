// The upstream history (#649): the sync's parsing and grouping
// (scripts/upstream-history-lib.mjs), the summarizer's citation gate
// (scripts/summarize_upstream_history.mjs) with a fake model, the dialog's
// logic (src/upstreamHistory.js), and the committed data
// (src/upstream-history.json and its index). All offline; the weekly workflow
// does the fetching.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  addedIds,
  checkCitations,
  reviewReplies,
  versionLabel,
  aboutInput,
  decodeBody,
  decodeMime,
  dropDisguisedReplies,
  earlierAttempts,
  groupSeries,
  isBulk,
  isPosting,
  isRfc,
  ownWords,
  parseAtom,
  parseMbox,
  senderDay,
  part,
  personName,
  coverOf,
  joinRenamed,
  selectLanded,
  seriesFor,
  similarTitles,
  span,
  title,
  trailers,
  version,
} from '../scripts/upstream-history-lib.mjs';
import { CURATED, UNCOLLECTED } from '../scripts/upstream-curated.mjs';
import { keptSummary, buildIndex } from '../scripts/sync_upstream_history.mjs';
import {
  tableIds,
  commitAt,
  firstRelease,
  git,
  gitEnv,
  splitDiff,
  tableCommits,
} from '../scripts/kernel-git.mjs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  MODEL_NAME,
  inputHash,
  instructions,
  markAuthors,
  messagesFor,
  render,
  summarize,
  TRANSCRIPTS,
  whyRejected,
  worthSummarising,
} from '../scripts/summarize_upstream_history.mjs';
import {
  bundleRelease,
  groupFor,
  hasHistory,
  historyQuestion,
  statCards,
  archiveOf,
  labelColumn,
  laneLabel,
  LABEL_MAX,
  placeDates,
  progressionAxis,
  span as uiSpan,
  timelineItems,
} from '../src/upstreamHistory.js';

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const data = read('../src/upstream-history.json');
const index = read('../src/upstream-history-index.json');
const catalogue = new Set(
  Object.values(read('../src/riscv_extensions.json'))
    .flat()
    .filter(Boolean)
    .map((e) => e.id),
);

/* ---------- reading lore ---------- */

test('subjects: postings, versions, parts, RFC and titles', () => {
  assert.equal(isPosting('[PATCH v3 2/7] riscv: Add Zawrs support'), true);
  assert.equal(isPosting('Re: [PATCH v3 2/7] riscv: Add Zawrs support'), false);
  assert.equal(isPosting('AW: [PATCH] x'), false, 'a German client reply');
  assert.equal(isPosting('riscv: no patch tag'), false);
  assert.equal(isPosting('[v6 0/9] Improve RISC-V Perf support'), true, 'a bare version tag');
  assert.equal(isPosting('[RFC 1/3] riscv: x'), true);
  assert.equal(isPosting('Re: [v6 0/9] Improve RISC-V Perf support'), false);
  assert.equal(isPosting('[GIT PULL] RISC-V fixes for 6.1'), false);
  assert.equal(isPosting('[GIT PULL v2] riscv: Zfoo support'), false, 'a versioned pull request');
  assert.equal(isPosting('[ANNOUNCE v3] something'), false);
  assert.equal(isPosting('[GIT PULL 0/2] x'), false);
  assert.equal(isPosting('[RESEND v2 1/3] riscv: x'), true);
  assert.equal(isPosting('[v2, 4/7] riscv: cpufeature: add zve32[xf]'), true, 'patchwork style');
  assert.equal(version('[v2, 4/7] riscv: x'), 2);
  assert.equal(version('[v6 0/9] Improve RISC-V Perf support'), 6);
  assert.equal(version('[PATCH 0/9] x [v2]'), 1, 'only the posting tag counts');
  assert.equal(version('[PATCH -next v18 00/20] riscv: Add vector ISA support'), 18);
  assert.equal(version('[RFC PATCH V3 00/11] riscv: Add vector ISA support'), 3);
  assert.equal(version('[PATCH] riscv: one patch'), 1);
  assert.deepEqual(part('[PATCH v2 03/16] x'), [3, 16]);
  assert.deepEqual(part('[PATCH] x'), []);
  assert.equal(isRfc('[RFC PATCH v2] x'), true);
  assert.equal(isRfc('[PATCH v2] RFC compliance'), false, 'only the tag counts');
  assert.equal(title('[PATCH v2 1/3] [RESEND] riscv: x'), 'riscv: x');
});

test('names from addresses and trailers', () => {
  assert.equal(personName('"Andy Chiu" <andy.chiu@sifive.com>'), 'Andy Chiu');
  assert.equal(personName('Andreas Korb <a@b> # QEMU, custom CVA6'), 'Andreas Korb');
  const msg =
    'x\n\nReviewed-by: A B <a@b>\nReviewed-by: C D <c@d>\nReviewed-by: A B <a@b>\nTested-by: E F <e@f> # QEMU\n';
  assert.deepEqual(trailers(msg, 'Reviewed-by'), ['A B', 'C D']);
  assert.deepEqual(trailers(msg, 'Tested-by'), ['E F']);
});

test('MIME words and quoted-printable bodies are decoded', () => {
  assert.equal(decodeMime('=?UTF-8?q?Cl=C3=A9ment_L=C3=A9ger?= <c@x>'), 'Clément Léger <c@x>');
  assert.equal(decodeMime('=?utf-8?b?QmrDtnJu?= =?utf-8?b?IFTDtnBlbA==?='), 'Björn Töpel');
  assert.equal(
    decodeBody('caf=C3=A9 and a soft=\nbreak', 'quoted-printable'),
    'café and a softbreak',
  );
  assert.equal(decodeBody('aGVsbG8=', 'base64'), 'hello');
  assert.equal(decodeBody('plain', '8bit'), 'plain');
});

test('an mbox splits into messages with their headers and decoded bodies', () => {
  const mbox = [
    'From mboxrd@z Thu Jan  1 00:00:00 1970',
    'From: =?UTF-8?q?J=C3=B6rg?= <j@x>',
    'Subject: [PATCH v2 0/3] riscv: Add',
    ' the thing',
    'Date: Wed, 20 Dec 2023 16:57:16 +0100',
    'Message-ID: <cover@x>',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'A cover =C3=A9',
    '>From the archive',
    'From mboxrd@z Thu Jan  1 00:00:00 1970',
    'From: Reviewer <r@x>',
    'Subject: Re: [PATCH v2 0/3] riscv: Add the thing',
    'Date: Thu, 21 Dec 2023 10:00:00 +0000',
    'Message-ID: <reply@x>',
    'In-Reply-To: <cover@x>',
    '',
    'Looks good.',
  ].join('\n');
  const [cover, reply] = parseMbox(mbox);
  assert.equal(cover.from, 'Jörg <j@x>');
  assert.equal(cover.subject, '[PATCH v2 0/3] riscv: Add the thing', 'folded header unfolded');
  assert.equal(cover.messageId, 'cover@x');
  assert.match(cover.body, /A cover é/);
  assert.match(cover.body, /^From the archive$/m, 'mboxrd escaping undone');
  assert.equal(reply.inReplyTo, 'cover@x');
  assert.equal(reply.date.toISOString().slice(0, 10), '2023-12-21');
});

test('a multipart message is read as its plain text, decoded', () => {
  const [signed, alternative, flat, bare] = parseMbox(`From mboxrd@z Thu Jan  1 00:00:00 1970
From: Conor Dooley <conor@example.org>
Message-ID: <1@x>
Content-Type: multipart/signed; micalg=pgp-sha256;
\tprotocol="application/pgp-signature"; boundary="Zd9+b/c"

--Zd9+b/c
Content-Type: text/plain; charset=iso-8859-1
Content-Transfer-Encoding: quoted-printable

> a quoted line that was wrapped by the mai=
ler
Is this ratif=
ied?

--Zd9+b/c
Content-Type: application/pgp-signature; name="signature.asc"

-----BEGIN PGP SIGNATURE-----
iHUEABYI
--Zd9+b/c--

From mboxrd@z Thu Jan  1 00:00:00 1970
From: Jiawei <j@example.org>
Message-ID: <2@x>
Content-Type: multipart/mixed; boundary=outer

--outer
Content-Type: multipart/alternative; boundary=inner

--inner
Content-Type: text/plain; charset="UTF-8"
Content-Transfer-Encoding: base64

VGhhbmtzLCBwdXNoZWQu
--inner
Content-Type: text/html; charset="UTF-8"

<blockquote>someone else's words</blockquote>
--inner--
--outer--

From mboxrd@z Thu Jan  1 00:00:00 1970
From: a <a@example.org>
Message-ID: <3@x>
Content-Type: text/plain

--- a line of dashes stays
From mboxrd@z Thu Jan  1 00:00:00 1970
From: b <b@example.org>
Message-ID: <4@x>
Content-Type: multipart/mixed; boundary=b

--b

A part without headers is plain text.
--b--
`);
  assert.equal(ownWords(signed.body), 'Is this ratified?');
  assert.equal(alternative.body.trim(), 'Thanks, pushed.');
  assert.equal(flat.body.trim(), '--- a line of dashes stays');
  assert.equal(bare.body.trim(), 'A part without headers is plain text.');
  assert.equal(bare.from, 'b <b@example.org>');
});

test("a message is dated by its sender's calendar, not UTC's", () => {
  const evening = parseMbox(
    'From mboxrd@z Thu Jan  1 00:00:00 1970\nDate: Tue, 15 Aug 2023 19:26:38 -0600\n\nToday we met.',
  )[0];
  assert.equal(evening.date.toISOString().slice(0, 10), '2023-08-16');
  assert.equal(evening.day, '2023-08-15');
  assert.equal(senderDay('Wed, 02 Jul 2025 00:10:00 +0800'), '2025-07-02');
  assert.equal(senderDay('5 June 2024 10:00 GMT'), '2024-06-05', 'no weekday, long month');
  assert.equal(senderDay(''), null);
  const line = render({ ...messages(1)[0], day: '2024-04-25' });
  assert.match(line, /^\[1\] 2024-04-25 \| /, 'the model sees the local date');
});

test('the model is told which messages the series author wrote', () => {
  const [reviewer, author] = markAuthors(series, [
    messages(1)[0],
    { ...messages(2)[1], from: 'Andrew Jones <a@x>' },
  ]);
  assert.match(render(author), /\| Andrew Jones \(series author\) \| v3 \|/);
  assert.doesNotMatch(render(reviewer), /series author/);
  // Phabricator: the series has the name, the messages the handle.
  const phab = markAuthors({ versions: [{ author: 'Alex Bradbury' }] }, [
    { from: 'asb', messageId: 'D1#summary' },
    { from: 'reames', messageId: 'D1#1' },
    { from: 'asb', messageId: 'D1#2' },
  ]);
  assert.deepEqual(
    phab.map((m) => m.byAuthor),
    [true, false, true],
  );
  assert.deepEqual(
    markAuthors({ authors: ['Jiawei'], versions: [] }, [{ from: 'Jiawei <j@x>' }])[0].byAuthor,
    true,
    'a series in review lists its authors directly',
  );
});

test('a merged series is not described as waiting for a Linux release in every project', () => {
  const text = instructions(['Zibi'], { ...series, merged: { commit: 'x' } });
  assert.match(text, /merged, not in a release yet/);
  assert.doesNotMatch(text, /Linux/);
});

const entry = ({ id, subject, author, date, parent = null }) =>
  `<entry><author><name>${author}</name></author><title>${subject}</title><updated>${date}T10:00:00Z</updated><link href="https://lore.kernel.org/linux-riscv/${id}/"/>${
    parent ? `<thr:in-reply-to ref="x" href="https://lore.kernel.org/linux-riscv/${parent}/"/>` : ''
  }</entry>`;

test('Atom search results become entries, with the message each answers', () => {
  const xml = `<feed>${entry({ id: 'a%40x', subject: '[PATCH] Bj&#246;rn &amp; co', author: 'Deepak Gupta via B4 Relay', date: '2025-01-02' })}${entry({ id: 'b@x', subject: 'Re: [PATCH] x', author: 'R', date: '2025-01-03', parent: 'a@x' })}</feed>`;
  const [a, b] = parseAtom(xml);
  assert.equal(a.id, 'a@x', 'percent-encoding decoded');
  assert.equal(a.subject, '[PATCH] Björn & co');
  assert.equal(a.author, 'Deepak Gupta', 'b4 relay is the author');
  assert.equal(a.inReplyTo, null);
  assert.equal(b.inReplyTo, 'a@x');
  assert.deepEqual(parseAtom(''), []);
  // Lore marks a subject with an entity as HTML, over two lines (#700).
  const [typed] = parseAtom(
    `<feed><entry><author><name>Rob</name></author><title\ntype="html">[PATCH v2 0/2] target/riscv: Add support for &#39;B&#39; extension</title><updated>2024-01-11T10:00:00Z</updated><link\nhref="https://lore.kernel.org/qemu-riscv/c@x/"/></entry></feed>`,
  );
  assert.equal(typed.subject, "[PATCH v2 0/2] target/riscv: Add support for 'B' extension");
  assert.equal(typed.id, 'c@x');
});

/* ---------- the kernel's extension table ---------- */

test('addedIds reads both forms of the table, in both files, and nothing else', () => {
  const files = [
    {
      filename: 'arch/riscv/kernel/cpufeature.c',
      patch:
        '@@\n+\t__RISCV_ISA_EXT_DATA(zicfiss, RISCV_ISA_EXT_ZICFISS),\n+\t__RISCV_ISA_EXT_SUPERSET(zicfilp, RISCV_ISA_EXT_ZICFILP, x),\n-\t__RISCV_ISA_EXT_DATA(old, RISCV_ISA_EXT_OLD),\n \t__RISCV_ISA_EXT_DATA(ctx, RISCV_ISA_EXT_CTX),',
    },
    {
      filename: 'arch/riscv/kernel/cpu.c',
      patch: '+\t\tSET_ISA_EXT_MAP("zbb", RISCV_ISA_EXT_ZBB);',
    },
    { filename: 'Documentation/x.rst', patch: '+__RISCV_ISA_EXT_DATA(nope, X),' },
  ];
  assert.deepEqual(addedIds(files), ['zbb', 'zicfilp', 'zicfiss']);
  assert.deepEqual(addedIds(undefined), []);
});

test('a commit is bookkeeping only when it catches up on single letters', () => {
  assert.equal(isBulk(['zba', 'zbs']), false);
  assert.equal(isBulk(['a', 'c', 'd', 'f']), true, 'the 6.6 letters commit');
  assert.equal(isBulk(['a', 'c', 'd', 'f'], true), false, 'unless named by hand');
  assert.equal(
    isBulk(['zbkb', 'zbkc', 'zbkx', 'zknd', 'zkne', 'zknh', 'zkr', 'zksed', 'zksh', 'zkt']),
    false,
    'a family landing together is a history',
  );
  assert.equal(isBulk(['a', 'zaamo', 'zalrsc', 'zabha']), false, 'not all letters');
});

/* ---------- series ---------- */

const post = (id, subject, author, date, parent = null) => ({
  id,
  href: `https://lore.kernel.org/all/${id}/`,
  subject,
  author,
  date: new Date(`${date}T10:00:00Z`),
  inReplyTo: parent,
});

test('a reply that kept the patch subject is not a posting', () => {
  const cover = post(
    'c18',
    '[PATCH -next v18 00/20] riscv: Add vector ISA support',
    'Andy Chiu',
    '2023-04-14',
  );
  const review = post(
    'r1',
    'Re: [PATCH -next v18 00/20] riscv: Add vector ISA support',
    'Palmer Dabbelt',
    '2023-04-19',
    'c18',
  );
  // Listed twice by lore, once with "Re:": a reply, whatever the other copy says.
  const disguised = post(
    'b1',
    '[PATCH -next v18 00/20] riscv: Add vector ISA support',
    'Björn Töpel',
    '2023-04-19',
    'c18',
  );
  const disguisedRe = { ...disguised, subject: `Re: ${disguised.subject}` };
  // Answering their own reply: still review.
  const ownReply = post(
    'b0',
    'Re: [PATCH -next v18 00/20] riscv: Add vector ISA support',
    'Björn Töpel',
    '2023-04-19',
    'c18',
  );
  const chained = post(
    'b2',
    '[PATCH -next v18 00/20] riscv: Add vector ISA support',
    'Björn Töpel',
    '2023-04-20',
    'b0',
  );
  const patch = post(
    'p1',
    '[PATCH -next v18 01/20] riscv: Rename',
    'Andy Chiu',
    '2023-04-14',
    'c18',
  );
  const v19 = post(
    'c19',
    '[PATCH -next v19 00/20] riscv: Add vector ISA support',
    'Andy Chiu',
    '2023-05-09',
    'c18',
  );
  const orphan = post('o1', '[PATCH v2] x', 'Someone', '2023-05-01', 'not-in-results');
  // A cover letter without a [PATCH] tag, as the 2017 port's were: its patches stay.
  const untagged = post('port8', 'RISC-V Linux Port v8', 'Palmer Dabbelt', '2017-09-12');
  const portPatch = post(
    'port8-10',
    '[PATCH v8 10/18] RISC-V: Init and Halt Code',
    'Palmer Dabbelt',
    '2017-09-12',
    'port8',
  );
  const all = [
    cover,
    review,
    disguised,
    disguisedRe,
    ownReply,
    chained,
    patch,
    v19,
    orphan,
    untagged,
    portPatch,
  ];
  const kept = dropDisguisedReplies(
    all.filter((p) => isPosting(p.subject)),
    all,
  ).map((p) => p.id);
  assert.deepEqual(kept, ['c18', 'p1', 'c19', 'o1', 'port8-10']);
});

test('postings group into series across versions, resends, respins and a changed title', () => {
  const posts = [
    post(
      'z1',
      '[RFC PATCH] riscv: Add Zawrs support for spinlocks',
      'Christoph Muellner',
      '2022-06-02',
    ),
    post(
      'z2',
      '[RFC PATCH v2] riscv: Add Zawrs support for spinlocks',
      'Christoph Muellner',
      '2022-06-23',
    ),
    post(
      'h3',
      '[PATCH v3 0/2] Add Zawrs support and use it for spinlocks',
      'Heiko Stuebner',
      '2023-05-21',
    ),
    post(
      'h3b',
      '[PATCH v3 2/2] riscv: Add Zawrs support for spinlocks',
      'Heiko Stuebner',
      '2023-05-21',
      'h3',
    ),
    post('a1', '[PATCH 0/5] riscv: Apply Zawrs when available', 'Andrew Jones', '2024-03-15'),
    post(
      'a1p',
      '[PATCH 1/5] riscv: Add Zawrs support for spinlocks',
      'Andrew Jones',
      '2024-03-15',
      'a1',
    ),
    post('a3', '[PATCH v3 0/6] riscv: Apply Zawrs when available', 'Andrew Jones', '2024-04-26'),
    post('a3r', '[PATCH v3 0/6] riscv: Apply Zawrs when available', 'Andrew Jones', '2024-04-27'),
    post('bot', '[PATCH] riscv: Apply Zawrs when available', 'kernel test robot', '2024-04-28'),
    post(
      's1',
      '[PATCH v1] Zbb string optimizations and call support in alternatives',
      'Heiko Stuebner',
      '2022-11-10',
    ),
    post('s5', '[PATCH v5] Zbb string optimizations', 'Heiko Stuebner', '2023-01-13'),
  ];
  const groups = groupSeries(posts);
  const byTitle = Object.fromEntries(groups.map((g) => [g.title, g]));
  const apply = byTitle['riscv: Apply Zawrs when available'];
  assert.ok(apply, 'the 2024 series');
  assert.deepEqual(
    apply.postings.map((p) => [p.version, p.resends]),
    [
      [1, 0],
      [3, 1],
    ],
    'v3 sent twice counts once, with a resend',
  );
  assert.ok(
    apply.postings[0].titles.has('riscv add zawrs support for spinlocks'),
    'patch titles kept',
  );
  assert.equal(
    groups.filter((g) => /Zbb string/.test(g.title)).length,
    1,
    'a shortened title is one series',
  );
  assert.ok(
    !groups.some((g) => g.postings.some((p) => p.author === 'kernel test robot')),
    'bots dropped',
  );
});

test('two titles are one series when the shorter one is mostly in the longer', () => {
  assert.equal(
    similarTitles(
      'Zbb string optimizations and call support in alternatives',
      'Zbb string optimizations',
    ),
    true,
  );
  assert.equal(
    similarTitles('riscv: Apply Zawrs when available', 'riscv: Add Zawrs support for spinlocks'),
    false,
  );
  assert.equal(
    similarTitles('RISC-V: Add Zba', 'RISC-V: Add Zbb'),
    false,
    'one significant word each: exact match only',
  );
  assert.equal(similarTitles('riscv: Add Zicbop', 'RISC-V: add zicbop'), true);
});

test('earlier attempts: before the landed series, and not another subsystem using it', () => {
  const groups = groupSeries([
    post('old', '[PATCH] riscv: Add Zbc support', 'First Try', '2022-01-10'),
    post(
      'crypto',
      '[PATCH] crypto: riscv - Implement GCM ghash using Zbc',
      'Crypto Dev',
      '2022-06-01',
    ),
    // The real titles the search returned, without a subsystem prefix:
    post(
      'ghash',
      '[PATCH v6 0/4] Implement GCM ghash using Zbc and Zbkb extensions',
      'Crypto Dev',
      '2022-06-02',
    ),
    post('xchg', '[PATCH] riscv: Use Zbc in arch_xchg when available', 'Other Dev', '2022-06-03'),
    post(
      'dtb',
      '[PATCH] dt-bindings: riscv: Add Zbc extension description',
      'DT Dev',
      '2022-06-04',
    ),
    post('kvm', '[PATCH] RISC-V: KVM: Allow Zbc for Guest/VM', 'KVM Dev', '2022-07-01'),
    post('self', '[PATCH] KVM: riscv: selftests: Add Zbc to get-reg-list', 'KVM Dev', '2022-07-02'),
    post('landed', '[PATCH] riscv: add ISA extension parsing for Zbc', 'Lander', '2023-10-11'),
    post('later', '[PATCH] riscv: Use Zbc for CRC32', 'Later Dev', '2024-02-01'),
  ]);
  const landed = groups.find((g) => /parsing for Zbc/.test(g.title));
  assert.deepEqual(
    earlierAttempts(groups, landed).map((g) => g.title),
    ['riscv: Add Zbc support'],
    'only the genuine prior attempt',
  );
});

test('patches whose cover the search missed stay one series', () => {
  // Both answer a cover titled "riscv: Add counter delegation support", which
  // the extension-name search did not return.
  const groups = groupSeries([
    post(
      'p1',
      '[PATCH v9 03/22] RISC-V: Add Sxcsrind ISA extension CSR definitions',
      'Atish Patra',
      '2026-08-07',
      'cover9',
    ),
    post(
      'p2',
      '[PATCH v9 04/22] RISC-V: Add Smcsrind and Sscsrind ISA extension definition and parsing',
      'Atish Patra',
      '2026-08-07',
      'cover9',
    ),
  ]);
  assert.equal(groups.length, 1, 'one series, not two');
  const landed = selectLanded(
    groups,
    'RISC-V: Add Smcsrind and Sscsrind ISA extension definition and parsing',
  );
  assert.equal(
    earlierAttempts(groups, landed.group).length,
    0,
    'the companion patch is not an earlier attempt',
  );
  assert.equal(landed.group.postings.length, 1, 'v9 once');

  // Siblings of one unseen cover on either side of midnight UTC: one posting, no resend.
  const midnight = groupSeries([
    {
      ...post('m1', '[PATCH v2 1/2] riscv: Detect Svbar', 'Y', '2025-05-01', 'coverY'),
      date: new Date('2025-05-01T23:59:00Z'),
    },
    {
      ...post('m2', '[PATCH v2 2/2] riscv: Add Svbar CSRs', 'Y', '2025-05-02', 'coverY'),
      date: new Date('2025-05-02T00:01:00Z'),
    },
  ]);
  assert.equal(midnight.length, 1);
  assert.deepEqual(
    midnight[0].postings.map((p) => [p.version, p.resends]),
    [[2, 0]],
  );

  // Across versions, whichever patch comes first: still one series, every version.
  const versions = groupSeries([
    post('a1', '[PATCH v1 1/2] riscv: Add the CSR definitions', 'X', '2025-01-10', 'c1'),
    post('b1', '[PATCH v1 2/2] riscv: Detect Svfoo', 'X', '2025-01-10', 'c1'),
    post('b2', '[PATCH v2 1/2] riscv: Detect Svfoo', 'X', '2025-02-10', 'c2'),
    post('a2', '[PATCH v2 2/2] riscv: Add the CSR definitions', 'X', '2025-02-10', 'c2'),
    post('b3', '[PATCH v3 1/1] riscv: Detect Svfoo', 'X', '2025-03-10', 'c3'),
  ]);
  assert.equal(versions.length, 1, 'one series');
  assert.deepEqual(
    selectLanded(versions, 'riscv: Detect Svfoo').group.postings.map((p) => p.version),
    [1, 2, 3],
    'all three versions',
  );
});

test('the table lists what the kernel names today, not what it once did', () => {
  const ids = tableIds(`
	__RISCV_ISA_EXT_DATA(v, RISCV_ISA_EXT_v),
	__RISCV_ISA_EXT_SUPERSET(zicbom, RISCV_ISA_EXT_ZICBOM, riscv_xlinuxenvcfg_exts),
	__RISCV_ISA_EXT_DATA_VALIDATE(zic64b, RISCV_ISA_EXT_ZIC64B, NULL, v),
`);
  assert.deepEqual([...ids], ['v', 'zicbom', 'zic64b']);
});

test("a Link finds its own version's cover, not the first cover in the thread", () => {
  const msg = (messageId, inReplyTo, subject) => ({ messageId, inReplyTo, subject });
  const thread = [
    msg('v1-0', '', '[PATCH 0/2] Old name for the series'),
    msg('v1-1', 'v1-0', '[PATCH 1/2] riscv: add Zfoo'),
    msg('v2-0', 'v1-0', '[PATCH v2 0/2] New name for the series'),
    msg('v2-1', 'v2-0', '[PATCH v2 1/2] riscv: add Zfoo'),
    msg('r', 'v2-1', 'Re: [PATCH v2 1/2] riscv: add Zfoo'),
  ];
  assert.equal(coverOf(thread, 'v2-1').subject, '[PATCH v2 0/2] New name for the series');
  assert.equal(coverOf(thread, 'v1-1').subject, '[PATCH 0/2] Old name for the series');
  assert.equal(coverOf(thread, 'missing'), null);
  assert.equal(coverOf([msg('s', '', '[PATCH] riscv: one patch')], 's'), null, 'a single patch');
});

test('a summary is kept only while its series has the same postings', () => {
  const s = (...hrefs) => ({ versions: hrefs.map((href) => ({ href })), ai: { text: 'x' } });
  assert.deepEqual(keptSummary(s('a', 'b'), s('a', 'b')), { text: 'x' });
  assert.equal(keptSummary(s('a'), s('a', 'b')), null, 'a new version drops it');
  assert.equal(keptSummary(undefined, s('a')), null);
});

test('a series renamed between versions keeps its early versions', () => {
  const groups = groupSeries([
    post('c1', '[PATCH 0/2] Add support for the Zca extension', 'CL', '2024-04-10'),
    post('p1', '[PATCH 1/2] riscv: add ISA parsing for Zca', 'CL', '2024-04-10', 'c1'),
    post('c5', '[PATCH v5 0/2] Add a few Zc* extensions, Zcmop and Zimop', 'CL', '2024-05-17'),
    post('p5', '[PATCH v5 1/2] riscv: add ISA parsing for Zca', 'CL', '2024-05-17', 'c5'),
    post('o', '[PATCH] riscv: add ISA parsing for Zca', 'Other', '2023-01-01'),
  ]);
  const landed = selectLanded(
    groups,
    'riscv: add ISA parsing for Zca',
    'Add a few Zc* extensions, Zcmop and Zimop',
  ).group;
  const { group, groups: after } = joinRenamed(groups, landed, 'riscv: add ISA parsing for Zca');
  assert.deepEqual(
    group.postings.map((p) => p.version),
    [1, 5],
    'v1 under the old name joins',
  );
  assert.equal(group.title, 'Add a few Zc* extensions, Zcmop and Zimop', 'the landed name stands');
  assert.deepEqual(
    earlierAttempts(after, group).map((g) => g.postings[0].author),
    ['Other'],
    "another author's posting stays an earlier attempt",
  );
});

test('the series in review for an extension: names it, is not a consumer, latest first', () => {
  const groups = groupSeries([
    post('old', '[RFC PATCH] riscv: Introduce Svukte user mode masking', 'First', '2024-01-10'),
    post('new', '[PATCH v3 0/2] riscv: Add Svukte extension support', 'Second', '2025-06-10'),
    post('newp', '[PATCH v3 1/2] riscv: Detect Svukte', 'Second', '2025-06-10', 'new'),
    post('kvm', '[PATCH] RISC-V: KVM: Allow Svukte for Guest/VM', 'KVM Dev', '2025-07-01'),
    post('other', '[PATCH] riscv: Add Svukte2 detection', 'Someone', '2025-08-01'),
  ]);
  assert.deepEqual(
    seriesFor(groups, 'Svukte').map((g) => g.title),
    ['riscv: Add Svukte extension support', 'riscv: Introduce Svukte user mode masking'],
    'latest first; KVM use and a different extension left out',
  );
  assert.deepEqual(seriesFor(groups, 'Smnope'), []);
  const short = groupSeries([
    post('f', '[PATCH] hw/intc/riscv_aplic: constrain sourcecfg[i].SM values', 'A', '2026-12-17'),
    post('s', '[PATCH] riscv: Add ISA extension parsing for Sm and Ss', 'B', '2026-10-01'),
  ]);
  assert.deepEqual(
    seriesFor(short, 'Sm').map((g) => g.title),
    ['riscv: Add ISA extension parsing for Sm and Ss'],
    'a register field called SM is not Sm',
  );
  const ctr = groupSeries([
    post(
      'c',
      '[PATCH v6 0/4] riscv: perf: Add support for Control Transfer Records Ext.',
      'R',
      '2026-11-25',
    ),
  ]);
  assert.equal(seriesFor(ctr, 'Smctr').length, 0, 'a perf title is a consumer by id');
  assert.equal(
    seriesFor(ctr, 'Smctr', ['Control Transfer Records']).length,
    1,
    'an alias names the work itself',
  );
});

test('a patch joins the cover it answers, even beside another of that day', () => {
  const groups = groupSeries([
    post('ca', '[PATCH 0/2] riscv: First series', 'Same Author', '2024-01-10'),
    post('cb', '[PATCH 0/2] riscv: Second series', 'Same Author', '2024-01-10'),
    post('pb', '[PATCH 1/2] riscv: Detect the thing', 'Same Author', '2024-01-10', 'cb'),
  ]);
  const second = groups.find((g) => g.title === 'riscv: Second series');
  assert.ok(
    second.postings[0].titles.has('riscv detect the thing'),
    'the patch belongs to the cover it replies to',
  );
  assert.ok(
    !groups
      .find((g) => g.title === 'riscv: First series')
      .postings[0].titles.has('riscv detect the thing'),
  );
  assert.equal(selectLanded(groups, 'riscv: Detect the thing').group.title, 'riscv: Second series');
});

test('the landed series: by the commit title, the latest, or a named one', () => {
  const groups = groupSeries([
    post(
      'old',
      '[PATCH] riscv: Add Zawrs support for spinlocks',
      'Christoph Muellner',
      '2022-06-02',
    ),
    post('c', '[PATCH v3 0/6] riscv: Apply Zawrs when available', 'Andrew Jones', '2024-04-26'),
    post(
      'p',
      '[PATCH v3 3/6] riscv: Add Zawrs support for spinlocks',
      'Andrew Jones',
      '2024-04-26',
      'c',
    ),
  ]);
  const landed = selectLanded(groups, 'riscv: Add Zawrs support for spinlocks');
  assert.equal(
    landed.group.title,
    'riscv: Apply Zawrs when available',
    'the latest series carrying the patch',
  );
  assert.equal(landed.partial, false);
  const named = selectLanded(
    groups,
    'RISC-V: Init and Halt Code',
    'riscv: Apply Zawrs when available',
  );
  assert.equal(named.group.title, 'riscv: Apply Zawrs when available');
  const partial = selectLanded(
    groups,
    'riscv: Add Zawrs support for spinlocks',
    'RISC-V Linux Port',
  );
  assert.equal(partial.partial, true, 'a named series not found by title is marked partial');
  assert.equal(selectLanded(groups, 'riscv: something else'), null);
});

test('durations read as years and months, or days under a month', () => {
  assert.equal(span('2022-06-02', '2024-09-15'), '2y 03m');
  assert.equal(span('2026-05-11', '2026-07-30'), '2m');
  assert.equal(span('2023-12-13', '2024-01-10'), '28 days');
  assert.equal(
    uiSpan('2022-06-02', '2024-09-15'),
    span('2022-06-02', '2024-09-15'),
    'the dialog agrees with the sync',
  );
});

/* ---------- summaries ---------- */

test('ownWords keeps what the writer added', () => {
  const body = [
    'On Mon, Jan 1, 2024 at 10:00 Someone wrote:',
    '> quoted line',
    'My point about wrs.nto.',
    '',
    'diff --git a/x b/x',
    '+code',
  ].join('\n');
  assert.equal(ownWords(body), 'My point about wrs.nto.');
  assert.equal(ownWords('text\n-- \nsignature'), 'text');
  // Gmail wraps the attribution; its first line named the wrong writer (#838).
  const wrapped = [
    'On Wed, Feb 14, 2024 at 2:35 PM Daniel Henrique Barboza',
    '<dbarboza@example.org> wrote:',
    '>',
    '> It relies on another series.',
    '',
    'Indeed!',
  ].join('\n');
  assert.equal(ownWords(wrapped), 'Indeed!');
  assert.equal(ownWords('在 2026/6/16 3:30, Robin Dapp 写道:\n> x\nYes.'), 'Yes.');
  const prose = 'On RV32 this fails in 3 tests.\nI tried what you wrote.';
  assert.equal(ownWords(prose), prose);
});

test('a patch without a cover letter is described by its own text', async () => {
  const mail = (messageId, from, subject, body) => ({
    messageId,
    from: `${from} <x@example.org>`,
    subject,
    body,
    date: new Date('2026-12-11T10:00:00Z'),
  });
  const about = 'This adds the Sdext extension to the option parser.';
  const lone = [
    mail('p@x', 'Kito Cheng', '[PATCH] RISC-V: Add Sdext', about),
    mail('r@x', 'Kito Cheng', 'Re: [PATCH] RISC-V: Add Sdext', 'Thanks, pushed to trunk'),
    mail('o@x', 'Someone Else', '[PATCH] another patch in the thread', 'It does other things.'),
  ];
  const at = (id) => ({
    versions: [{ version: 'v1', href: `https://inbox.sourceware.org/gcc-patches/${id}/` }],
  });
  const texts = async (id, thread) =>
    (await messagesFor(at(id), async () => thread)).map((m) => m.text);
  assert.deepEqual(await texts('p@x', lone), [about, 'Thanks, pushed to trunk']);
  const covered = [
    mail('c@x', 'Jiawei', '[PATCH 0/1] RISC-V: Add Sdext', 'The cover letter of the series.'),
    mail('d@x', 'Jiawei', '[PATCH 1/1] RISC-V: Add Sdext', about),
  ];
  assert.deepEqual(await texts('c@x', covered), ['The cover letter of the series.']);
  covered[0].subject = '[RFC PATCH 0/1] RISC-V: Add Sdext';
  covered[1].inReplyTo = 'c@x';
  assert.deepEqual(await texts('c@x', covered), ['The cover letter of the series.']);
});

test('a summary that talks about its input, or about what is missing, is rejected', async () => {
  for (const bad of [
    'The messages do not record how this was settled [1].',
    'The thread contains no reply to that question [1].',
    'The only message is a short reply from Kito Cheng [1].',
    'No reviewer comments, objections or replies followed [1].',
    'It was posted as v1, and no further version is recorded [1].',
  ])
    assert.ok(aboutInput(bad), bad);
  for (const good of [
    'Topper asked for the message to state the specific extensions involved [1].',
    'Later in the thread Samuel Holland asked for a backport [1].',
    'It saves the thread pointer and drops the error message [1].',
    'Reviewers agreed that no trap was needed [1].',
    'Version 2 fixed spelling errors in the commit messages [1].',
  ])
    assert.equal(aboutInput(good), '', good);
  const answers = ['The messages do not say more [1].', 'It adds Zawrs to the kernel. [1]'];
  const prompts = [];
  const r = await summarize(['Zawrs'], series, messages(2), (user) => {
    prompts.push(user);
    return { text: answers[prompts.length - 1] };
  });
  assert.match(prompts[1], /talks about its input or what is missing: "The messages"/);
  assert.equal(r.summary, 'It adds Zawrs to the kernel [1].', 'the citation joins its sentence');
});

test('a series nobody described is not sent to the model', () => {
  assert.equal(worthSummarising([{ text: 'Thanks, pushed :)' }]), false);
  assert.equal(worthSummarising([{ text: 'word '.repeat(30).trim() }]), true);
});

test("an initial in a sender's name does not look like the end of a sentence", () => {
  const m = { ...messages(1)[0], from: 'Maciej W. Rozycki <m@x>' };
  assert.match(render(m), /\| Maciej W Rozycki \|/);
});

test('the citation gate: every sentence cites, every citation exists', () => {
  const good =
    'The series adds Zawrs [1, 3]. Reviewers asked about wrs.nto, e.g. its timeout [2]. It landed in v3 [4].';
  assert.deepEqual(checkCitations(good, 4), {
    cited: [1, 2, 3, 4],
    invalid: [],
    uncited: [],
    ok: true,
  });
  assert.deepEqual(
    checkCitations('It adds Zawrs [9].', 4).invalid,
    ['9'],
    'a message that does not exist',
  );
  assert.deepEqual(checkCitations('It adds Zawrs [0].', 4).invalid, ['0']);
  const inside = checkCitations('Kito asked for a change [3], and it landed `x[9]` [1].', 4);
  assert.deepEqual(inside.cited, [1, 3], 'a citation inside a sentence is a source too');
  assert.equal(inside.ok, true, 'an index in code is not a citation');
  assert.deepEqual(
    checkCitations('Kito asked for a change [9], and it landed [1].', 4).invalid,
    ['9'],
    'a citation inside a sentence must exist',
  );
  assert.equal(checkCitations('[1].', 4).ok, false, 'a bare citation says nothing');
  assert.equal(checkCitations('Yes [1].', 4).ok, false);
  const uncited = checkCitations('It adds Zawrs [1]. Everyone agreed.', 4);
  assert.equal(uncited.ok, false);
  assert.deepEqual(uncited.uncited, ['Everyone agreed.']);
  assert.equal(checkCitations('No citations at all', 4).ok, false);
  // Whatever a sentence starts with, it must end with its citations.
  assert.deepEqual(checkCitations('This claim is supported [1]. unsupported claim.', 2).uncited, [
    'unsupported claim.',
  ]);
  assert.deepEqual(
    checkCitations('This claim is supported [1]. 2025 brought another claim.', 2).uncited,
    ['2025 brought another claim.'],
  );
  assert.equal(
    checkCitations('Reviewers agreed [1] and then a claim nobody made.', 2).ok,
    false,
    'text after the citation is uncited',
  );
  assert.deepEqual(
    checkCitations('First claim. Second claim made here [1].', 2).uncited,
    ['First claim.'],
    'a sentence hiding before a cited one',
  );
  assert.equal(
    checkCitations('It landed in Linux 6.5, e.g. for vector [1].', 2).ok,
    true,
    'versions and e.g. are not sentence ends',
  );
  for (const stray of ['Claim. [1].', 'Claim! [1].', 'Claim? [1].', 'Claim.\n[1].'])
    assert.equal(
      checkCitations(stray, 2).ok,
      false,
      `a citation after the full stop: ${JSON.stringify(stray)}`,
    );
});

const messages = (n) =>
  Array.from({ length: n }, (_, i) => ({
    n: i + 1,
    date: new Date('2024-04-26T10:00:00Z'),
    from: `Reviewer ${i + 1} <r${i + 1}@x>`,
    version: 'v3',
    subject: 'Re: [PATCH v3 0/6] riscv: Apply Zawrs when available',
    messageId: `m${i + 1}@x`,
    text: `point ${i + 1} about the series`,
  }));
const series = {
  title: 'riscv: Apply Zawrs when available',
  versions: [{ version: 'v3', date: '2024-04-26', author: 'Andrew Jones' }],
};

test('a summary that passes the gate keeps only the messages it cites', async () => {
  const calls = [];
  const fake = (user) => {
    calls.push(user);
    return {
      text: 'It adds Zawrs here [1]. Reviewers asked about wrs.nto [3].',
      usage: { inputTokens: 10, outputTokens: 5 },
    };
  };
  const r = await summarize(['Zawrs'], series, messages(3), fake);
  assert.equal(calls.length, 1);
  assert.match(
    calls[0],
    /\[2\] 2024-04-26 \| Reviewer 2 \| v3 \|/,
    'messages are numbered for the model',
  );
  assert.doesNotMatch(calls[0], /r2@x/, 'addresses are not sent');
  assert.deepEqual(
    r.sources.map((s) => [s.n, s.from, s.url]),
    [
      [1, 'Reviewer 1', 'https://lore.kernel.org/all/m1%40x/'],
      [3, 'Reviewer 3', 'https://lore.kernel.org/all/m3%40x/'],
    ],
  );
  assert.deepEqual(r.usage, { input: 10, output: 5, calls: 1 });
});

test('a summary failing the gate is retried once, then dropped', async () => {
  const answers = [
    'Uncited sentence. Another real point [1].',
    'It is fixed now [1]. It is cited now [2].',
  ];
  let i = 0;
  const retried = await summarize(['Zawrs'], series, messages(2), () => ({ text: answers[i++] }));
  assert.equal(retried.summary, 'It is fixed now [1]. It is cited now [2].');
  assert.equal(i, 2);
  let n = 0;
  const dropped = await summarize(['Zawrs'], series, messages(2), () => {
    n += 1;
    return { text: 'It cites a ghost [7].' };
  });
  assert.equal(dropped, null);
  assert.equal(n, 2, 'one retry, no more');
  assert.equal(
    await summarize(['Zawrs'], series, [], () => ({ text: 'x [1].' })),
    null,
    'nothing to summarise',
  );
});

test('a retry says what was wrong with the first answer', async () => {
  const prompts = [];
  const answers = ['It adds Zawrs [1-2]. Nobody objected.', 'It adds Zawrs here [1, 2].'];
  const r = await summarize(['Zawrs'], series, messages(2), (user) => {
    prompts.push(user);
    return { text: answers[prompts.length - 1] };
  });
  assert.equal(r.summary, answers[1]);
  assert.doesNotMatch(prompts[0], /previous answer/);
  assert.match(prompts[1], /not a message number: \[1-2\]/);
  assert.match(prompts[1], /without citations at the end: "Nobody objected\."/);
  assert.equal(whyRejected(answers[1], 2), '');
});

test('the weekly workflow keeps what the summaries were written from', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const workflow = fs.readFileSync(
    path.join(root, '.github/workflows/sync-upstream-history.yml'),
    'utf8',
  );
  const workflowPath = path.relative(root, TRANSCRIPTS).split(path.sep).join('/');
  assert.ok(workflow.includes(`path: ${workflowPath}/`));
});

test('a long discussion is summarised in parts, each citing only its own messages', async () => {
  const long = messages(3).map((m) => ({ ...m, text: 'x'.repeat(160_000) }));
  const partOf = (user) => Number((user.match(/messages (\d+) to/) ?? [])[1]);
  const prompts = [];
  const r = await summarize(['V'], series, long, (user) => {
    prompts.push(user);
    const first = partOf(user);
    return {
      text: first ? `The part says this [${first}].` : 'The merged summary says this [1, 2, 3].',
    };
  });
  assert.ok(r, 'parts citing their own messages pass');
  assert.equal(prompts.length, 4, 'three parts and a merge');
  assert.match(prompts.at(-1), /merge these partial summaries/);
  assert.deepEqual(
    r.sources.map((x) => x.n),
    [1, 2, 3],
  );

  // A part citing a message it was never shown is retried, then the summary is dropped.
  let calls = 0;
  const outOfRange = await summarize(['V'], series, long, (user) => {
    calls += 1;
    return { text: partOf(user) ? 'The part says this [1].' : 'The merged summary says this [1].' };
  });
  assert.equal(outOfRange, null, 'part 2 citing [1] must not pass');
  assert.ok(calls <= 2 + 2 * 2, 'bounded retries');

  // Two messages per part; the parts cite 1 and 3, so a merge citing 2 or 4
  // cites what it was never shown, though both messages exist.
  const pairs = messages(4).map((m) => ({ ...m, text: 'x'.repeat(140_000) }));
  const invented = await summarize(['V'], series, pairs, (user) => {
    const first = partOf(user);
    return {
      text: first ? `The part says this [${first}].` : 'The merged summary says this [1, 2, 3].',
    };
  });
  assert.equal(invented, null, 'the merge may cite only what the parts cited');
  const faithful = await summarize(['V'], series, pairs, (user) => {
    const first = partOf(user);
    return {
      text: first ? `The part says this [${first}].` : 'The merged summary says this [1, 3].',
    };
  });
  assert.deepEqual(
    faithful.sources.map((x) => x.n),
    [1, 3],
  );
});

test('the input hash changes with anything the model is shown', () => {
  const a = inputHash(['Zawrs'], series, messages(3));
  assert.equal(a, inputHash(['Zawrs'], series, messages(3)), 'stable');
  const changed = messages(3);
  changed[1].text = 'a new point';
  assert.notEqual(a, inputHash(['Zawrs'], series, changed), 'a message');
  assert.notEqual(a, inputHash(['Zawrs', 'Zbs'], series, messages(3)), 'the extensions');
  assert.notEqual(
    a,
    inputHash(
      ['Zawrs'],
      {
        ...series,
        versions: [...series.versions, { version: 'v4', date: '2024-05-01', author: 'X' }],
      },
      messages(3),
    ),
    'the versions',
  );
});

test('review replies are counted once across overlapping version threads', () => {
  const m = (id, subject, from) => ({ messageId: id, subject, from, date: new Date('2024-01-01') });
  const v1 = [
    m('c1', '[PATCH 0/2] riscv: x', 'Author <a@x>'),
    m('r1', 'Re: [PATCH 0/2] riscv: x', 'Reviewer <r@x>'),
    m('own', 'Re: [PATCH 0/2] riscv: x', 'Author <a@x>'),
    m('bot', 'Re: [PATCH 0/2] riscv: x', 'kernel test robot <lkp@intel.com>'),
  ];
  // v2 was sent in reply to v1, so its thread brings v1's messages along.
  const v2 = [
    ...v1,
    m('c2', '[PATCH v2 0/2] riscv: x', 'Author <a@x>'),
    m('r2', 'Re: [PATCH v2 0/2] riscv: x', 'Reviewer <r@x>'),
  ];
  assert.deepEqual(
    reviewReplies([v1, v2], new Set(['Author'])).map((x) => x.messageId),
    ['r1', 'r2'],
  );
});

test('each summary message is labelled with the version its subject names', async () => {
  const msg = (id, subject, day, body = 'a real point about the patch') => ({
    messageId: id,
    subject,
    from: 'Reviewer <r@x>',
    date: new Date(`2024-01-0${day}T10:00:00Z`),
    body,
  });
  const v1 = [msg('c1', '[PATCH 0/2] riscv: x', 1), msg('r1', 'Re: [PATCH 0/2] riscv: x', 2)];
  const v2 = [
    ...v1,
    msg('r2', 'Re: [RFC PATCH v2 1/2] riscv: x', 4),
    msg('p2', '[PATCH v2 1/2] riscv: x', 3),
    msg('ack', 'Re: [PATCH v2 1/2] riscv: x', 5, 'Acked-by: X'),
    msg('aw', 'AW: [PATCH v2 2/2] riscv: x', 6, 'a review from a German mail client'),
  ];
  const threads = { h1: v1, h2: v2 };
  const out = await messagesFor(
    {
      versions: [
        { version: 'v1', href: 'h1' },
        { version: 'v2', href: 'h2' },
      ],
    },
    async (href) => threads[href],
  );
  assert.deepEqual(
    out.map((x) => [x.n, x.messageId, x.version]),
    [
      [1, 'c1', 'v1'],
      [2, 'r1', 'v1'],
      [3, 'r2', 'RFC v2'],
      [4, 'aw', 'v2'],
    ],
    'each once, oldest first, numbered; the patch itself and a bare ack left out',
  );
  assert.equal(versionLabel('Re: [PATCH v3 2/7] x'), 'v3');
  assert.equal(versionLabel('Re: a reply that lost its tag'), null);
});

/* ---------- the dialog's logic ---------- */

const ui = {
  B: { parts: ['Zba', 'Zbb', 'Zbs'] },
  Zba: { release: '6.5', firstPatch: '2022-12-20', versions: 2, replies: 28, landedWith: ['Zbs'] },
  Zbs: { release: '6.5', firstPatch: '2022-12-20', versions: 2, replies: 28, landedWith: ['Zba'] },
  Zbb: { release: '6.3', firstPatch: '2022-11-04', versions: 5, replies: 173, landedWith: [] },
  Q: { listed: { release: '6.6', others: 12 } },
};

test('which extensions open a dialog, and what Previous and Next walk', () => {
  assert.equal(hasHistory(ui, 'Zba'), true);
  assert.equal(hasHistory(ui, 'B'), true);
  assert.equal(hasHistory(ui, 'Q'), false, 'listed only: nothing to open');
  assert.equal(hasHistory(ui, 'Nope'), false);
  assert.deepEqual(groupFor(ui, 'B', 'Zbb'), {
    label: 'B parts',
    items: ['B', 'Zba', 'Zbb', 'Zbs'],
  });
  assert.deepEqual(groupFor(ui, 'Zbs', 'Zbs'), { label: 'Landed together', items: ['Zba', 'Zbs'] });
  assert.equal(groupFor(ui, 'Zbb', 'Zbb'), null);
});

test('a bundle is complete with its last part, compared as versions', () => {
  assert.equal(bundleRelease(ui, ['Zba', 'Zbb', 'Zbs']), '6.5');
  assert.equal(
    bundleRelease({ X: { release: '6.9' }, Y: { release: '6.10' } }, ['X', 'Y']),
    '6.10',
  );
  assert.equal(bundleRelease(ui, ['Q']), null);
  assert.equal(bundleRelease(ui, ['Zba', 'Unknown']), null, 'not complete while a part is unknown');
});

test('Ask AI asks about the extension and its family, never the thread', () => {
  assert.equal(
    historyQuestion(ui, 'B'),
    'Explain the RISC-V B extension and its parts Zba, Zbb and Zbs.',
  );
  assert.equal(
    historyQuestion(ui, 'Zba'),
    'Explain the RISC-V Zba extension and how it relates to Zbs.',
  );
  assert.equal(
    historyQuestion(ui, 'Zbb'),
    'Explain the RISC-V Zbb extension and the specification that defines it.',
  );
  for (const id of Object.keys(data.extensions)) {
    const q = historyQuestion(index, id);
    assert.match(q, /^Explain the RISC-V /);
    const people = Object.values(data.series[data.extensions[id].series].people).flat();
    for (const name of people) assert.ok(!q.includes(name), `${id}: the question names ${name}`);
  }
});

test('the timeline orders attempts, versions, applied and released', () => {
  const items = timelineItems({
    earlier: [{ date: '2022-06-02', title: 'old', authors: ['A'], postings: 2 }],
    versions: [
      { version: 'v1', date: '2024-03-15', author: 'B', resends: 0, href: 'h1' },
      { version: 'v3', date: '2024-07-12', author: 'B', resends: 1, href: 'h3' },
    ],
    commit: { applied: '2024-07-12', committer: 'C', sha: 'abc' },
    release: { version: '6.11', date: '2024-09-15' },
  });
  assert.deepEqual(
    items.map((i) => i.kind),
    ['earlier', 'landed', 'landed', 'applied', 'release'],
    'on the same day, the version comes before applied',
  );
  assert.equal(items[2].sub, 'B, resent 1×');
  const pending = timelineItems({
    earlier: [],
    versions: [{ version: 'v1', date: '2025-01-01', author: 'X', resends: 0, href: 'h' }],
  });
  assert.deepEqual(
    pending.map((i) => i.kind),
    ['landed'],
    'a series in review has no applied or released row',
  );
  const merged = timelineItems({
    earlier: [],
    versions: [{ version: 'v1', date: '2026-05-28', author: 'X', resends: 0, href: 'h' }],
    merged: { commit: '7493567982b0', applied: '2026-10-08' },
  });
  assert.deepEqual(
    merged.map((i) => i.kind),
    ['landed', 'applied'],
    'merged before a release: applied, not released',
  );
  assert.equal(items[0].sub, 'A, 2 postings');
});

test('LLVM timelines handle empty committers and non-switch graduation (#841)', () => {
  const series = {
    earlier: [],
    versions: [
      { version: 'v1', date: '2022-09-07', author: 'Philip Reames', resends: 0, href: 'h' },
    ],
    commit: { applied: '2022-09-20', committer: '', sha: 'eda2af575fdf' },
    release: { version: '16', date: '2023-03-17' },
  };
  const plain = timelineItems(series, { project: 'LLVM' });
  assert.equal(plain.find((i) => i.kind === 'applied').text, 'Applied');

  const items = timelineItems(series, {
    project: 'LLVM',
    experimental: {
      until: {
        commit: 'd41a73aa94cb',
        subject: '[RISCV][MC] Mark Zawrs extension as non-experimental',
        applied: '2023-02-19',
        release: { version: '17', date: '2023-09-19' },
      },
    },
  });
  assert.equal(items[1].text, 'Applied');
  assert.match(items[1].sub, /, experimental$/);
  assert.doesNotMatch(items[1].sub, /x- switch/);
  assert.equal(items[2].text, 'Graduated from experimental');
  assert.equal(items[3].text, 'Released in LLVM 16');
  assert.equal(items[4].text, 'Released as non-experimental in LLVM 17');
});

test('a QEMU timeline names QEMU and marks when an x- switch became a plain one (#700)', () => {
  const series = {
    earlier: [],
    versions: [{ version: 'v1', date: '2021-09-01', author: 'A', resends: 0, href: 'h' }],
    commit: { applied: '2021-10-07', committer: 'C', sha: 'abc' },
    release: { version: '6.2', date: '2021-12-14' },
  };
  const items = timelineItems(series, {
    project: 'QEMU',
    experimental: {
      until: {
        commit: 'def',
        subject: 'Enable bitmanip',
        applied: '2021-12-20',
        release: { version: '7.0', date: '2022-04-19' },
      },
    },
  });
  assert.deepEqual(
    items.map((i) => [i.kind, i.date]),
    [
      ['landed', '2021-09-01'],
      ['applied', '2021-10-07'],
      ['release', '2021-12-14'],
      ['promoted', '2021-12-20'],
      ['release', '2022-04-19'],
    ],
  );
  assert.match(items[1].sub, /experimental x- switch/);
  assert.equal(items[2].text, 'Released in QEMU 6.2');
  assert.equal(items[4].text, 'Released as a plain switch in QEMU 7.0');
  // Linux's wording is unchanged.
  assert.equal(timelineItems(series)[2].text, 'Released in Linux 6.2');
});

test('the Progression axis fits the data and always dates its first label', () => {
  const short = progressionAxis(['2017-06-28'], ['2018-01-28']);
  const labels = short.ticks.filter((k) => k.label).map((k) => k.label);
  assert.equal(labels[0], '2017 Jul', 'a mid-year start names its year');
  assert.ok(labels.includes('2018'));
  assert.ok(short.x('2017-06-28') > 96 && short.x('2018-01-28') < 1000 - 72, 'inside the plot');
  assert.ok(short.x('2017-06-28') < short.x('2017-09-26'), 'time runs left to right');
  const long = progressionAxis(['2020-01-05'], ['2023-08-27']);
  assert.ok(
    long.ticks.every((k) => k.label === null || /^\d{4}$/.test(k.label)),
    'years only',
  );
  assert.equal(long.ticks.find((k) => k.label).label, '2020');
  const decade = progressionAxis(['2014-01-01'], ['2026-01-01']);
  assert.ok(decade.ticks.filter((k) => k.label).length <= 7, 'every other year on a long axis');
});

test('lane names fit their column and never run into the bar', () => {
  assert.equal(laneLabel(['Zbb']), 'Zbb');
  assert.equal(laneLabel(['Zba', 'Zbs']), 'Zba, Zbs');
  assert.equal(
    laneLabel(['Za64rs', 'Ziccamoa', 'Ziccif']),
    'Za64rs, Ziccamoa +1',
    'shortened, still names what fits',
  );
  assert.equal(laneLabel(['Zfbfmin', 'Zvfbfmin', 'Zvfbfwma']), 'Zfbfmin, Zvfbfmin +1');
  assert.equal(laneLabel(['A', 'C', 'D', 'F', 'M']), 'A, C, D, F, M', 'short ids all fit');
  assert.equal(laneLabel(['Averyveryverylongname1', 'B']), 'Averyveryverylongname1 +1');
  // The column holds the longest name with room before the bar, and is never below 96.
  assert.equal(labelColumn(['Zbb']), 96);
  const longest = 'x'.repeat(LABEL_MAX);
  assert.ok(labelColumn([longest]) >= 12 + LABEL_MAX * 8.2, 'room for the longest name');
  // Every lane name the committed data can produce fits within LABEL_MAX.
  const bySeries = new Map();
  for (const [id, e] of Object.entries(data.extensions))
    bySeries.set(e.series, [...(bySeries.get(e.series) ?? []), id]);
  for (const members of bySeries.values())
    assert.ok(laneLabel(members).length <= LABEL_MAX || members.length === 1, members.join(', '));
});

test('dates under a lane never collide; the more important one wins', () => {
  const placed = placeDates([
    { at: 500, text: 'release' },
    { at: 470, text: 'applied' },
    { at: 300, text: 'first' },
  ]);
  assert.deepEqual(
    placed.map((p) => p.text),
    ['release', 'first'],
  );
});

/* ---------- reading the kernel from a git clone ---------- */

/** A tiny kernel: commits that touch the extension table, a merge, rc and release tags. */
function fakeKernel() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-linux-'));
  const run = (args, env = {}) =>
    execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: gitEnv({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env }),
    });
  const at = (date) => ({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  run(['init', '-q', '-b', 'master']);
  run(['config', 'user.name', 'Committer Name']);
  run(['config', 'user.email', 'c@example.test']);
  run(['config', 'tag.gpgSign', 'false']);
  run(['config', 'commit.gpgSign', 'false']);
  const table = path.join(repo, 'arch/riscv/kernel');
  fs.mkdirSync(table, { recursive: true });
  const write = (file, text) => fs.writeFileSync(path.join(table, file), text);
  const commit = (message, date, author = 'Author Name <a@example.test>') => {
    run(['add', '-A']);
    run(['commit', '-q', '--author', author, '-m', message], at(date));
    return run(['rev-parse', 'HEAD']).trim();
  };
  write('cpu.c', 'static const struct riscv_isa_ext_data isa_ext_arr[] = {\n};\n');
  commit('riscv: start', '2022-01-02T10:00:00Z');
  write(
    'cpu.c',
    'static const struct riscv_isa_ext_data isa_ext_arr[] = {\n\tSET_ISA_EXT_MAP("zbb", RISCV_ISA_EXT_ZBB);\n};\n',
  );
  const zbb = commit(
    'riscv: add zbb support\n\nReviewed-by: Rev Iewer <r@example.test>',
    '2022-02-01T10:00:00Z',
  );
  run(['tag', '-a', 'v6.0-rc1', '-m', 'v6.0-rc1'], at('2022-03-01T10:00:00Z'));
  write(
    'cpufeature.c',
    'const struct riscv_isa_ext_data riscv_isa_ext[] = {\n\t__RISCV_ISA_EXT_DATA(zba, RISCV_ISA_EXT_ZBA),\n\t__RISCV_ISA_EXT_DATA(zbs, RISCV_ISA_EXT_ZBS),\n};\n',
  );
  const zbaZbs = commit(
    'RISC-V: Add Zba, Zbs extension probing\n\nSigned-off-by: Author Name <a@example.test>',
    '2022-04-01T10:00:00Z',
  );
  run(['tag', '-a', 'v6.0', '-m', 'Linux 6.0'], at('2022-05-01T10:00:00Z'));
  // A merge is never the commit that added anything.
  run(['checkout', '-q', '-b', 'side']);
  fs.writeFileSync(path.join(repo, 'README'), 'x\n');
  commit('docs: readme', '2022-05-10T10:00:00Z');
  run(['checkout', '-q', 'master']);
  run(['merge', '-q', '--no-ff', '-m', 'Merge branch side', 'side'], at('2022-05-11T10:00:00Z'));
  run(['tag', '-a', 'v6.1', '-m', 'Linux 6.1'], at('2022-07-01T10:00:00Z'));
  return { repo, zbb, zbaZbs };
}

test('the kernel clone gives the table commits, what each adds, and its trailers', () => {
  const { repo, zbb, zbaZbs } = fakeKernel();
  const commits = tableCommits(repo, '2022-01-15');
  assert.deepEqual(
    commits.map((c) => [c.sha, c.adds]),
    [
      [zbb, ['zbb']],
      [zbaZbs, ['zba', 'zbs']],
    ],
    'oldest first, from both files, no merge and nothing before the since date',
  );
  const c = commitAt(repo, zbb);
  assert.equal(c.commit.author.name, 'Author Name');
  assert.equal(c.commit.committer.name, 'Committer Name');
  assert.equal(c.commit.committer.date.slice(0, 10), '2022-02-01');
  assert.deepEqual(trailers(c.commit.message, 'Reviewed-by'), ['Rev Iewer']);
  assert.equal(c.commit.message.split('\n')[0], 'riscv: add zbb support');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('the first release containing a commit is a vX.Y tag, never an -rc, with its UTC date', () => {
  const { repo, zbb, zbaZbs } = fakeKernel();
  assert.deepEqual(firstRelease(repo, zbb), { version: '6.0', date: '2022-05-01' }, 'not v6.0-rc1');
  assert.deepEqual(firstRelease(repo, zbaZbs), { version: '6.0', date: '2022-05-01' });
  const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    env: gitEnv(),
  }).trim();
  assert.deepEqual(firstRelease(repo, head), { version: '6.1', date: '2022-07-01' });
  // Tagged late in a time zone west of UTC: the date is the UTC one.
  execFileSync('git', ['-C', repo, 'tag', '-a', 'v6.2', '-m', 'Linux 6.2'], {
    env: gitEnv({
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_COMMITTER_DATE: '2022-09-04T17:30:00-0700',
    }),
  });
  execFileSync('git', ['-C', repo, 'tag', '-d', 'v6.1'], { stdio: 'ignore', env: gitEnv() });
  assert.deepEqual(
    firstRelease(repo, head),
    { version: '6.2', date: '2022-09-05' },
    "UTC, not the tagger's day",
  );
  execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'after'], {
    env: gitEnv({
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_COMMITTER_NAME: 'x',
      GIT_COMMITTER_EMAIL: 'x@x',
      GIT_AUTHOR_NAME: 'x',
      GIT_AUTHOR_EMAIL: 'x@x',
    }),
  });
  const unreleased = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    env: gitEnv(),
  }).trim();
  assert.equal(firstRelease(repo, unreleased), null, 'applied, not released yet');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('run from a git hook, the fake kernel leaves the pushed repository alone (#687)', () => {
  // A hook exports GIT_DIR, which wins over -C. Point it at a throwaway
  // repository standing in for the one being pushed.
  const pushed = fs.mkdtempSync(path.join(os.tmpdir(), 'pushed-repo-'));
  execFileSync('git', ['init', '-q', pushed], { env: gitEnv() });
  const config = () => fs.readFileSync(path.join(pushed, '.git', 'config'), 'utf8');
  const before = config();
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(pushed, '.git');
  let repo;
  try {
    ({ repo } = fakeKernel());
    assert.equal(firstRelease(repo, git(repo, ['rev-parse', 'HEAD']).trim())?.version, '6.1');
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  }
  assert.equal(config(), before, 'the pushed repository config is unchanged');
  const tags = execFileSync('git', ['-C', pushed, 'tag', '-l'], {
    encoding: 'utf8',
    env: gitEnv(),
  });
  assert.equal(tags, '', 'no tags were created in the pushed repository');
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(pushed, { recursive: true, force: true });
});

test('a diff splits into the per-file patches addedIds reads', () => {
  const files = splitDiff(
    'diff --git a/arch/riscv/kernel/cpu.c b/arch/riscv/kernel/cpu.c\nindex 1..2\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n+\t__RISCV_ISA_EXT_DATA(zfa, X),\ndiff --git a/README b/README\n@@ -1 +1 @@\n+x\n',
  );
  assert.deepEqual(
    files.map((f) => f.filename),
    ['arch/riscv/kernel/cpu.c', 'README'],
  );
  assert.deepEqual(addedIds(files), ['zfa']);
});

/* ---------- the committed data ---------- */

test('the index the bundle carries is exactly what the data gives', () => {
  assert.deepEqual(index, buildIndex(data));
});

test('every extension Linux supports is in the data, or explained', () => {
  const support = read('../src/toolchain-support.json');
  const byLower = new Map([...catalogue].map((id) => [id.toLowerCase(), id]));
  const supported = Object.entries(support.extensions)
    .filter(([, v]) => v.linux?.supported)
    .map(([token]) => byLower.get(token))
    .filter(Boolean);
  assert.ok(
    supported.length >= 100,
    `expected the Linux-supported extensions, found ${supported.length}`,
  );
  const missing = supported.filter(
    (id) => !data.extensions[id] && !data.listed[id] && !data.bundles[id] && !UNCOLLECTED[id],
  );
  assert.deepEqual(
    missing,
    [],
    'gone from the data: a regression, or add it to UNCOLLECTED with why',
  );
  for (const id of Object.keys(UNCOLLECTED))
    assert.ok(!data.extensions[id], `${id} is collected now; drop it from UNCOLLECTED`);
});

test('every history belongs to a catalogue extension and a series that exists', () => {
  for (const [id, e] of Object.entries(data.extensions)) {
    assert.ok(catalogue.has(id), `${id} is not in the catalogue`);
    assert.ok(data.series[e.series], `${id}: series ${e.series} missing`);
    for (const other of e.landedWith) {
      assert.ok(catalogue.has(other), `${id} landed with ${other}, not in the catalogue`);
      if (data.extensions[other]) {
        assert.equal(data.extensions[other].series, e.series, `${id} and ${other} landed together`);
        assert.ok(data.extensions[other].landedWith.includes(id), `${other} should name ${id}`);
      }
    }
  }
  for (const [id, b] of Object.entries(data.bundles)) {
    assert.ok(catalogue.has(id), id);
    for (const p of b.parts) assert.ok(catalogue.has(p), `${id} part ${p}`);
  }
});

test('every series runs in order: first patch, versions, applied, released', () => {
  for (const [key, s] of Object.entries(data.series)) {
    assert.match(key, /^[0-9a-f]{12}$/);
    assert.equal(s.commit.sha, key);
    assert.match(s.release.version, /^\d+\.\d+$/, key);
    const dates = s.versions.map((v) => v.date);
    assert.deepEqual([...dates].sort(), dates, `${key}: versions out of order`);
    assert.ok(s.firstPatch <= dates[0], `${key}: first patch after the landed series`);
    assert.ok(dates.at(-1) <= s.commit.applied, `${key}: a version after it was applied`);
    assert.ok(s.commit.applied <= s.release.date, `${key}: applied after the release`);
    for (const v of s.versions) assert.match(v.href, /^https:\/\/lore\.kernel\.org\//, key);
    assert.ok(!s.people.seriesAuthors.some((a) => /\bbot\b/i.test(a)), key);
  }
});

test('every AI summary passes the gate, cites real messages and names no account', () => {
  const raw = fs.readFileSync(new URL('../src/upstream-history.json', import.meta.url), 'utf8');
  // The model is named, never addressed: an ARN or inference-profile id carries
  // the AWS account number. (Lore message ids are full of long digit runs, so
  // a digit pattern cannot stand in for this.)
  assert.doesNotMatch(raw, /arn:aws|inference-profile|bedrock:/, 'no AWS identifiers in the data');
  let summaries = 0;
  for (const [key, s] of [...Object.entries(data.series), ...Object.entries(data.pending ?? {})]) {
    if (!s.ai) continue;
    summaries += 1;
    assert.equal(s.ai.model, MODEL_NAME, key);
    const cited = checkCitations(s.ai.summary, Math.max(...s.ai.sources.map((x) => x.n)));
    assert.equal(cited.ok, true, `${key}: ${JSON.stringify(cited.uncited.concat(cited.invalid))}`);
    assert.deepEqual(
      s.ai.sources.map((x) => x.n),
      cited.cited,
      `${key}: the sources are exactly the messages cited`,
    );
    for (const src of s.ai.sources)
      assert.match(src.url, /^https:\/\/lore\.kernel\.org\/all\//, key);
  }
  assert.ok(summaries >= 5, `expected summaries, found ${summaries}`);
});

test('every message a summary cites is in its sources, for all four projects', () => {
  for (const project of ['', '-qemu', '-gcc', '-llvm']) {
    const { series, pending } = read(`../src/upstream-history${project}.json`);
    for (const [key, { ai }] of [...Object.entries(series), ...Object.entries(pending ?? {})]) {
      if (!ai) continue;
      const sources = ai.sources.map((x) => x.n);
      const check = checkCitations(ai.summary, Math.max(...sources));
      assert.deepEqual(sources, check.cited, `${project} ${key}`);
      assert.equal(check.ok, true, `${project} ${key}`);
    }
  }
});

test('every extension in review is one Linux does not support, with its versions in order', () => {
  const support = read('../src/toolchain-support.json');
  const supported = new Set(
    Object.entries(support.extensions)
      .filter(([, v]) => v.linux?.supported)
      .map(([token]) => token),
  );
  for (const [id, p] of Object.entries(data.pending ?? {})) {
    assert.ok(catalogue.has(id), `${id} is not in the catalogue`);
    assert.ok(!supported.has(id.toLowerCase()), `${id} is supported by Linux, not in review`);
    assert.ok(!data.extensions[id], `${id} has both a history and a pending series`);
    const dates = p.versions.map((v) => v.date);
    assert.deepEqual([...dates].sort(), dates, `${id}: versions out of order`);
    assert.equal(p.lastPosted, dates.at(-1), id);
    assert.ok(p.firstPatch <= dates[0], id);
    for (const v of p.versions) assert.match(v.href, /^https:\/\/lore\.kernel\.org\//, id);
  }
});

test('the hand-written list names catalogue extensions, and the data uses it', () => {
  for (const [id, c] of Object.entries(CURATED)) {
    assert.ok(catalogue.has(id), id);
    assert.ok(c.adds.includes(id), `${id} must be among the extensions its series adds`);
    assert.match(c.sha, /^[0-9a-f]{40}$/, id);
    assert.ok(c.title && c.why, id);
    const e = data.extensions[id];
    assert.ok(e, `${id} is curated but has no history in the data`);
    assert.equal(data.series[e.series].commit.sha, c.sha.slice(0, 12), id);
    assert.equal(data.series[e.series].curated, true, id);
  }
});

test('the history cards lead with the release a reader can rely on (#706)', () => {
  const h = {
    firstPatch: '2024-01-09',
    versions: [
      { version: 'v1', date: '2024-01-09' },
      { version: 'v2', date: '2024-01-11' },
    ],
    commit: { applied: '2024-02-09' },
    release: { version: '9.0', date: '2024-04-23' },
    review: { replies: 15, people: 4 },
    partial: false,
  };
  const today = '2026-12-02';
  // QEMU's B: experimental in 9.0, a plain switch in 9.1.
  const b = statCards({
    h,
    project: 'QEMU',
    list: 'qemu-riscv',
    experimental: { switch: 'x-b', until: { release: { version: '9.1', date: '2024-09-03' } } },
    switchNow: 'b',
    today,
  });
  assert.deepEqual(
    b.map((c) => [c.value, c.label, c.code ?? null]),
    [
      ['QEMU 9.1', 'released 2024-09-03; enable with', '-cpu rv64,b=on'],
      ['Experimental in 9.0', 'from 2024-04-23, as', '-cpu rv64,x-b=on'],
      ['7m', 'first patch to QEMU 9.1', null],
      ['1m', 'series posted to applied', null],
      ['2 versions', 'found on qemu-riscv; 15 review replies from 4 people', null],
    ],
  );
  // Still experimental: no release to rely on yet, so the clock runs to today.
  const svukte = statCards({
    h,
    project: 'QEMU',
    experimental: { switch: 'x-svukte', until: null },
    switchNow: 'x-svukte',
    today,
  });
  assert.equal(svukte[0].value, 'Experimental');
  assert.equal(svukte[0].code, '-cpu rv64,x-svukte=on');
  assert.equal(svukte.at(-3).label, 'first patch to today');
  assert.equal(
    statCards({ h, project: 'QEMU', list: 'qemu-devel', switchNow: 'sv32', today })[0].code,
    '-cpu rv32,sv32=on',
  );
  // An internal QEMU extension has no switch to type.
  const internal = statCards({ h, project: 'QEMU', switchNow: null, today });
  assert.equal(internal[0].label, 'released 2024-04-23; always on, no switch');
  assert.equal(internal[0].code, null);
  // Linux has no switches, and the same order.
  const linux = statCards({ h: { ...h, partial: true }, project: 'Linux', switchNow: null, today });
  assert.deepEqual(
    linux.map((c) => c.value),
    ['Linux 9.0', '3m', '1m', '2 versions'],
  );
  assert.equal(linux[0].label, 'first release with it, 2024-04-23');
  assert.match(linux.at(-1).label, /archive lacks some versions/);
});

test('a series is said to be found on the list its versions came from (#710)', () => {
  const on = (list) => ({ versions: [{ href: `https://lore.kernel.org/${list}/a@x/` }] });
  assert.equal(archiveOf(on('qemu-devel'), 'qemu-riscv'), 'qemu-devel');
  assert.equal(archiveOf(on('linux-riscv'), 'linux-riscv'), 'linux-riscv');
  assert.equal(archiveOf(on('all'), 'qemu-riscv'), 'qemu-riscv');
  assert.equal(archiveOf({ versions: [{}] }, 'linux-riscv'), 'linux-riscv');
  assert.equal(archiveOf({ ...on('all'), archive: 'qemu-devel' }, 'qemu-riscv'), 'qemu-devel');
  assert.equal(
    archiveOf(
      { versions: [{ href: 'https://inbox.sourceware.org/gcc-patches/a@x/' }] },
      'gcc-patches',
    ),
    'gcc-patches',
  );
  assert.equal(
    archiveOf({ versions: [{ href: 'https://reviews.llvm.org/D133443' }] }, 'LLVM review'),
    'Phabricator',
  );
  assert.equal(
    archiveOf(
      { versions: [{ href: 'https://github.com/llvm/llvm-project/pull/127160' }] },
      'LLVM review',
    ),
    'GitHub',
  );
});

test('statCards omit QEMU switch copy for LLVM experimental extensions (#841)', () => {
  const h = {
    firstPatch: '2022-09-07',
    versions: [{ version: 'v1', date: '2022-09-07' }],
    commit: { applied: '2022-09-20' },
    release: { version: '16', date: '2023-03-17' },
    review: { replies: 6, people: 3 },
    partial: false,
  };
  const today = '2026-12-30';

  const graduated = statCards({
    h,
    project: 'LLVM',
    list: 'LLVM review',
    experimental: { until: { release: { version: '17', date: '2023-09-19' } } },
    switchNow: null,
    today,
  });
  assert.deepEqual(
    graduated.slice(0, 2).map((c) => [c.value, c.label, c.code ?? null]),
    [
      ['LLVM 17', 'first release with it, 2023-09-19', null],
      ['Experimental in 16', 'from 2023-03-17', null],
    ],
  );

  const stillExperimental = statCards({
    h: { ...h, release: { version: '21', date: '2025-08-26' } },
    project: 'LLVM',
    list: 'LLVM review',
    experimental: { until: null },
    switchNow: null,
    today,
  });
  assert.deepEqual(
    [stillExperimental[0].value, stillExperimental[0].label, stillExperimental[0].code],
    ['Experimental', 'since LLVM 21 (2025-08-26)', null],
  );

  const unshippedGraduation = statCards({
    h: { ...h, release: { version: '18', date: '2024-03-06' } },
    project: 'LLVM',
    list: 'LLVM review',
    experimental: { until: { release: null } },
    switchNow: null,
    today,
  });
  assert.equal(
    unshippedGraduation[0].label,
    'experimental from 2024-03-06; non-experimental in the next release',
  );
});

/**
 * The unsigned-commits bot: which commits it reports, what its comment says,
 * when it edits rather than adds a comment, and that its workflow never runs
 * code from the pull request it is given a write token for.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LABEL,
  MARKER,
  commentText,
  plan,
  reasonText,
  resolvedText,
  unsignedCommits,
} from '../scripts/unsigned-commits.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = 'riscv/riscv-isa-explorer';

const commit = (sha, message, verified, reason = verified ? 'valid' : 'unsigned') => ({
  sha,
  commit: { message, verification: { verified, reason } },
});
const signed = commit('a'.repeat(40), 'feat: signed one\n\nSigned-off-by: A <a@x>', true);
const plain = commit('b'.repeat(40), 'fix: plain one\n\nSigned-off-by: B <b@x>', false);
const unknownKey = commit('c'.repeat(40), 'docs: other key', false, 'unknown_key');

test('only commits GitHub does not verify are reported, with the reason', () => {
  assert.deepEqual(unsignedCommits([signed, plain, unknownKey]), [
    { sha: 'b'.repeat(40), subject: 'fix: plain one', reason: 'unsigned' },
    { sha: 'c'.repeat(40), subject: 'docs: other key', reason: 'unknown_key' },
  ]);
  assert.deepEqual(unsignedCommits([signed]), []);
  // A commit with no verification data at all is not taken as signed.
  assert.equal(unsignedCommits([{ sha: 'd'.repeat(40), commit: { message: 'x' } }]).length, 1);
});

test('every reason reads as words, and an unknown one still says something', () => {
  assert.equal(reasonText('unsigned'), 'not signed');
  assert.match(reasonText('unverified_email'), /email/);
  assert.match(reasonText('something_new'), /something_new/);
});

test('the comment names the commits, tells signing from signing off, and shows the fix', () => {
  const body = commentText({
    repo,
    author: 'someone',
    unsigned: unsignedCommits([plain, unknownKey]),
    total: 3,
  });
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /@someone/);
  assert.match(body, /2 of its 3 commits are not verified/);
  assert.match(body, /`bbbbbbb` \| fix: plain one \| not signed/);
  assert.match(body, /`ccccccc` \| docs: other key \| signed with a key that is not on any/);
  assert.match(body, /Signing is not the same as signing off/);
  assert.match(body, /git config --global gpg\.format ssh/);
  assert.match(body, /Signing Key/);
  assert.match(
    body,
    /git fetch https:\/\/github\.com\/riscv\/riscv-isa-explorer main\ngit rebase --force-rebase --signoff --gpg-sign FETCH_HEAD/,
  );
  assert.match(body, new RegExp(`\`${LABEL}\` label`));
  assert.match(body, /CONTRIBUTING\.md#signed-commits/);
  const one = commentText({ repo, author: 'x', unsigned: unsignedCommits([plain]), total: 2 });
  assert.match(one, /1 of its 2 commits is not verified/);
});

test('a bot author is not mentioned, and a table cell cannot break the table', () => {
  const body = commentText({
    repo,
    author: 'renovate[bot]',
    isBot: true,
    unsigned: unsignedCommits([commit('e'.repeat(40), 'chore: a | b `c`', false)]),
    total: 1,
  });
  assert.doesNotMatch(body, /@renovate/);
  assert.match(body, /Its commit is not verified/);
  assert.match(body, /chore: a \\\| b 'c'/);
});

test('it labels and comments once, edits on change, and resolves when signed', () => {
  const base = { repo, author: 'someone', isBot: false };

  const first = plan({ ...base, commits: [plain], hasLabel: false, existing: null });
  assert.equal(first.label, 'add');
  assert.equal(first.comment.action, 'create');

  // The same state again: nothing to do, so no comment churn.
  const again = plan({ ...base, commits: [plain], hasLabel: true, existing: first.comment.body });
  assert.equal(again.label, null);
  assert.equal(again.comment, null);

  // A new push with another unsigned commit edits the one comment.
  const more = plan({
    ...base,
    commits: [plain, unknownKey],
    hasLabel: true,
    existing: first.comment.body,
  });
  assert.equal(more.label, null);
  assert.equal(more.comment.action, 'update');

  // Everything signed: label off, comment says so.
  const done = plan({ ...base, commits: [signed], hasLabel: true, existing: more.comment.body });
  assert.equal(done.label, 'remove');
  assert.deepEqual(done.comment, { action: 'update', body: resolvedText(1) });

  // A signed pull request the bot never touched gets nothing.
  assert.deepEqual(
    plan({ ...base, commits: [signed], hasLabel: false, existing: null }),
    { unsigned: [], label: null, comment: null },
  );
});

test('the workflow can write to fork pull requests but never runs their code', () => {
  const yml = fs.readFileSync(path.join(root, '.github/workflows/unsigned-commits.yml'), 'utf8');
  assert.match(yml, /^ {2}pull_request_target:/m);
  assert.match(yml, /types: \[opened, reopened, synchronize, ready_for_review\]/);
  // The only checkout is the base branch: no ref, so no head SHA or head ref.
  assert.doesNotMatch(yml, /pull_request\.head/);
  assert.doesNotMatch(yml, /^\s+ref:/m);
  assert.match(yml, /persist-credentials: false/);
  // No npm install: a write token never meets a dependency tree.
  assert.doesNotMatch(yml, /npm (ci|install)/);
  assert.match(yml, /node scripts\/unsigned-commits\.mjs --apply/);
  for (const line of ['contents: read', 'issues: write', 'pull-requests: write']) {
    assert.ok(yml.includes(line), line);
  }
  assert.doesNotMatch(yml, /contents: write/);
});

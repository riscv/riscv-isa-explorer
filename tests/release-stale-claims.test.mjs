/**
 * The rule that releases quiet issue assignments (#850): warn after 23 days
 * without activity, release after 30 and at least 7 days after the warning,
 * and never touch an assignee whose open pull request links the issue.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RELEASE_DAYS,
  WARN_DAYS,
  NOTICE_DAYS,
  claimAction,
  claimFromTimeline,
  warningMarker,
  warningText,
} from '../scripts/release-stale-claims.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 86_400_000;
const t0 = Date.UTC(2027, 0, 1);
const iso = (days) => new Date(t0 + days * DAY).toISOString();
const at = (days) => t0 + days * DAY;

test('the limits are 30 days, with a warning 7 days before', () => {
  assert.equal(RELEASE_DAYS, 30);
  assert.equal(NOTICE_DAYS, 7);
  assert.equal(WARN_DAYS, 23);
});

test('a claim is kept, then warned at 23 days, then released at 30', () => {
  const claim = { assignedAt: t0, activity: [], warnedAt: null, hasOpenPr: false };
  assert.equal(claimAction(claim, at(22)).action, 'keep');
  assert.deepEqual(claimAction(claim, at(23)), { action: 'warn', lapsesOn: '2027-01-31' });
  const warned = { ...claim, warnedAt: at(23) };
  assert.equal(claimAction(warned, at(29)).action, 'keep');
  assert.equal(claimAction(warned, at(30)).action, 'release');
});

test('a claim is never released less than 7 days after its warning', () => {
  // The workflow did not run for weeks: the first run warns, and the release
  // waits a full notice period after that.
  const claim = { assignedAt: t0, activity: [], warnedAt: null, hasOpenPr: false };
  assert.deepEqual(claimAction(claim, at(60)), { action: 'warn', lapsesOn: '2027-03-09' });
  const warned = { ...claim, warnedAt: at(60) };
  assert.equal(claimAction(warned, at(66)).action, 'keep');
  assert.equal(claimAction(warned, at(67)).action, 'release');
});

test('activity after a warning restarts the clock', () => {
  const claim = { assignedAt: t0, activity: [at(25)], warnedAt: at(23), hasOpenPr: false };
  assert.equal(claimAction(claim, at(40)).action, 'keep');
  assert.equal(claimAction(claim, at(48)).action, 'warn');
});

test('an open pull request that links the issue keeps the claim', () => {
  const claim = { assignedAt: t0, activity: [], warnedAt: at(23), hasOpenPr: true };
  assert.equal(claimAction(claim, at(365)).action, 'keep');
});

test('the timeline gives the assignment, the assignee activity and the warning', () => {
  const events = [
    { event: 'assigned', assignee: { login: 'alice' }, created_at: iso(0) },
    { event: 'commented', user: { login: 'bob' }, body: 'me too', created_at: iso(2) },
    { event: 'commented', user: { login: 'alice' }, body: 'on it', created_at: iso(3) },
    {
      event: 'commented',
      user: { login: 'github-actions[bot]' },
      body: warningText('alice', '2027-02-02'),
      created_at: iso(26),
    },
    {
      event: 'commented',
      user: { login: 'mallory' },
      body: warningMarker('alice'),
      created_at: iso(27),
    },
  ];
  assert.deepEqual(claimFromTimeline(events, 'alice'), {
    assignedAt: at(0),
    activity: [at(3)],
    warnedAt: at(26),
    hasOpenPr: false,
  });
  assert.equal(claimFromTimeline(events, 'bob'), null, 'bob was never assigned');
});

test("only the assignee's own open pull request counts", () => {
  const pr = (login, state) => ({
    event: 'cross-referenced',
    created_at: iso(5),
    source: {
      issue: { pull_request: {}, user: { login }, state, updated_at: iso(9) },
    },
  });
  const assigned = { event: 'assigned', assignee: { login: 'alice' }, created_at: iso(0) };
  const claim = (...events) => claimFromTimeline([assigned, ...events], 'alice');
  assert.equal(claim(pr('alice', 'open')).hasOpenPr, true);
  assert.deepEqual(claim(pr('alice', 'open')).activity, [at(9)]);
  assert.equal(claim(pr('alice', 'closed')).hasOpenPr, false);
  assert.equal(claim(pr('bob', 'open')).hasOpenPr, false);
});

test('the workflow applies the rule daily and CONTRIBUTING.md states it', () => {
  const wf = fs.readFileSync(
    path.join(root, '.github', 'workflows', 'release-stale-claims.yml'),
    'utf8',
  );
  assert.match(wf, /node scripts\/release-stale-claims\.mjs --apply/);
  assert.match(wf, /issues: write/);
  const contributing = fs.readFileSync(path.join(root, 'CONTRIBUTING.md'), 'utf8');
  assert.match(contributing, new RegExp(`${RELEASE_DAYS} days`));
  assert.doesNotMatch(contributing, /14 days/);
});

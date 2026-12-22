#!/usr/bin/env node
/**
 * Release issue assignments that have gone quiet (#850).
 *
 *   node scripts/release-stale-claims.mjs [--apply]
 *
 * Contributors ask to be assigned an issue before they work on it, so that two
 * people do not do the same work. An assignment nobody acts on blocks the
 * issue for everyone else, and releasing it by hand only happened when a
 * maintainer noticed. This does it on a fixed rule, the one CONTRIBUTING.md
 * states:
 *
 * - A claim lapses after RELEASE_DAYS without activity from the assignee:
 *   being assigned, commenting on the issue, or updating an open pull request
 *   that links it.
 * - WARN_DAYS in, the issue gets a comment naming the date it lapses. The claim
 *   is released only once that warning is NOTICE_DAYS old and nothing has
 *   happened since, so a missed run never releases a claim without notice.
 * - An assignee with an open pull request that links the issue keeps it:
 *   waiting for review is not the contributor's delay.
 * - People with write access to the repository are left alone.
 *
 * Without --apply it only prints what it would do. It reads GITHUB_TOKEN and
 * GITHUB_REPOSITORY (owner/name) from the environment, as a workflow sets them.
 */

import { fileURLToPath } from 'node:url';

export const RELEASE_DAYS = 30;
export const NOTICE_DAYS = 7;
export const WARN_DAYS = RELEASE_DAYS - NOTICE_DAYS;
const DAY = 86_400_000;

/** The hidden marker that identifies this script's warning for `login`. */
export const warningMarker = (login) => `<!-- claim-expiry:${login} -->`;

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * What to do with one assignee's claim on one issue.
 *
 * `claim` holds times in milliseconds: `assignedAt`, `activity` (the
 * assignee's comments and linked pull request updates), `warnedAt` (this
 * script's latest warning, or null) and `hasOpenPr`.
 * Returns { action: 'keep' | 'warn' | 'release', lapsesOn? }.
 */
export function claimAction(claim, now) {
  if (claim.hasOpenPr) return { action: 'keep' };
  const last = Math.max(claim.assignedAt, ...(claim.activity ?? []));
  const warned = claim.warnedAt != null && claim.warnedAt >= last ? claim.warnedAt : null;
  if (warned != null) {
    const releasable = now - last >= RELEASE_DAYS * DAY && now - warned >= NOTICE_DAYS * DAY;
    return releasable ? { action: 'release' } : { action: 'keep' };
  }
  if (now - last >= WARN_DAYS * DAY) {
    return {
      action: 'warn',
      lapsesOn: day(Math.max(last + RELEASE_DAYS * DAY, now + NOTICE_DAYS * DAY)),
    };
  }
  return { action: 'keep' };
}

/**
 * Reads one assignee's claim from an issue's timeline (the REST timeline
 * events, oldest first). Returns null when the timeline has no assignment for
 * them, which leaves the claim alone.
 */
export function claimFromTimeline(events, login) {
  const at = (event) => Date.parse(event.created_at);
  let assignedAt = null;
  let warnedAt = null;
  const activity = [];
  let hasOpenPr = false;
  for (const event of events) {
    if (event.event === 'assigned' && event.assignee?.login === login) assignedAt = at(event);
    if (event.event === 'commented') {
      if (event.user?.login === login || event.actor?.login === login) activity.push(at(event));
      else if (
        /\[bot\]$/.test(event.user?.login ?? event.actor?.login ?? '') &&
        event.body?.includes(warningMarker(login))
      )
        warnedAt = at(event);
    }
    const source = event.event === 'cross-referenced' ? event.source?.issue : null;
    if (source?.pull_request && source.user?.login === login && source.state === 'open') {
      hasOpenPr = true;
      activity.push(Date.parse(source.updated_at));
    }
  }
  if (assignedAt == null) return null;
  return { assignedAt, activity, warnedAt, hasOpenPr };
}

export const warningText = (login, lapsesOn) =>
  `${warningMarker(login)}\n` +
  `@${login}, this issue has been assigned to you for ${WARN_DAYS} days with no activity. ` +
  `If there is still none by ${lapsesOn}, the assignment is released so someone else can ` +
  `pick it up. A comment here or a pull request that links this issue keeps it yours.`;

export const releaseText = (login) =>
  `@${login}, this assignment has been released after ${RELEASE_DAYS} days with no ` +
  `activity, so someone else can pick it up. If you are still working on it, comment here ` +
  `and ask to be assigned again.`;

async function main() {
  const apply = process.argv.includes('--apply');
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.error('GITHUB_TOKEN and GITHUB_REPOSITORY must be set');
    process.exit(2);
  }
  const api = async (path, init = {}) => {
    const res = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
    if (!res.ok)
      throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
    return { data: res.status === 204 ? null : await res.json(), link: res.headers.get('link') };
  };
  const all = async (path) => {
    const out = [];
    let next = `${path}${path.includes('?') ? '&' : '?'}per_page=100`;
    while (next) {
      const { data, link } = await api(next);
      out.push(...data);
      next = link?.match(/<https:\/\/api\.github\.com([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    }
    return out;
  };

  const now = Date.now();
  const permission = new Map();
  const isMaintainer = async (login) => {
    if (!permission.has(login)) {
      const { data } = await api(`/repos/${repo}/collaborators/${login}/permission`).catch(() => ({
        data: { permission: 'none' },
      }));
      permission.set(login, ['admin', 'maintain', 'write'].includes(data.permission));
    }
    return permission.get(login);
  };

  const issues = (await all(`/repos/${repo}/issues?state=open&assignee=*`)).filter(
    (issue) => !issue.pull_request,
  );
  const lines = [];
  for (const issue of issues) {
    const timeline = await all(`/repos/${repo}/issues/${issue.number}/timeline`);
    for (const { login } of issue.assignees) {
      if (await isMaintainer(login)) continue;
      const claim = claimFromTimeline(timeline, login);
      if (!claim) continue;
      const decision = claimAction(claim, now);
      const since = day(Math.max(claim.assignedAt, ...claim.activity));
      lines.push(`#${issue.number} ${login}: ${decision.action} (last activity ${since})`);
      if (!apply || decision.action === 'keep') continue;
      const comment = (body) =>
        api(`/repos/${repo}/issues/${issue.number}/comments`, {
          method: 'POST',
          body: JSON.stringify({ body }),
        });
      if (decision.action === 'warn') await comment(warningText(login, decision.lapsesOn));
      if (decision.action === 'release') {
        await api(`/repos/${repo}/issues/${issue.number}/assignees`, {
          method: 'DELETE',
          body: JSON.stringify({ assignees: [login] }),
        });
        await comment(releaseText(login));
      }
    }
  }
  console.log(`${apply ? 'Applied' : 'Dry run'}: ${issues.length} assigned issues`);
  for (const line of lines) console.log(line);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

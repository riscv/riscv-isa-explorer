#!/usr/bin/env node
/**
 * Label and explain pull requests whose commits lack a verified signature.
 *
 *   node scripts/unsigned-commits.mjs [--apply]
 *
 * `main` only accepts commits GitHub shows as "Verified". A pull request with
 * an unsigned commit passes every check and still cannot be merged, and the
 * merge button does not say why. Contributors also tend to read "signed" as
 * the `Signed-off-by` line the DCO check asks for, which is a different thing.
 *
 * For each open pull request (or only PR_NUMBER, when set) this:
 *
 * - adds the `unsigned-commits` label and one comment that lists the commits,
 *   says why each one is not verified, and shows how to fix it;
 * - keeps that comment up to date on later pushes, editing it rather than
 *   adding another, so a pull request never collects a pile of them;
 * - once every commit is verified, removes the label and says so in the same
 *   comment.
 *
 * Without --apply it only prints what it would do. It reads GITHUB_TOKEN and
 * GITHUB_REPOSITORY (owner/name) from the environment, as a workflow sets them.
 * It only reads commit metadata through the API; it never checks out or runs
 * code from a pull request.
 */

import { fileURLToPath } from 'node:url';

export const LABEL = 'unsigned-commits';
export const LABEL_COLOR = 'd93f0b';
export const LABEL_DESCRIPTION = 'One or more commits lack a verified signature';

/** The hidden marker that identifies this script's comment. */
export const MARKER = '<!-- unsigned-commits -->';

/**
 * Why GitHub did not verify a commit, in words a contributor can act on.
 * The keys are GitHub's `verification.reason` values.
 */
export const REASONS = {
  unsigned: 'not signed',
  unknown_key: 'signed with a key that is not on any GitHub account',
  no_user: 'the commit email is not on any GitHub account',
  unverified_email: 'the commit email is not verified on your GitHub account',
  bad_email: 'the commit email is not one GitHub can verify',
  unknown_signature_type: 'signed with an unsupported signature type',
  gpgverify_error: 'GitHub could not check the signature',
  gpgverify_unavailable: 'GitHub could not check the signature',
  malformed_signature: 'the signature is malformed',
  invalid: 'the signature does not match the commit',
  expired_key: 'signed with an expired key',
  not_signing_key: 'signed with a key that is not marked for signing',
  ocsp_pending: 'GitHub has not finished checking the signing certificate',
  ocsp_error: 'GitHub could not check the signing certificate',
  ocsp_revoked: 'signed with a revoked certificate',
  bad_cert: 'signed with an invalid certificate',
};

export const reasonText = (reason) => REASONS[reason] ?? `not verified (${reason ?? 'unknown'})`;

/**
 * The commits of a pull request (the REST `pulls/{n}/commits` items) that
 * GitHub does not show as verified.
 */
export function unsignedCommits(commits) {
  return commits
    .filter((c) => c.commit?.verification?.verified !== true)
    .map((c) => ({
      sha: c.sha,
      subject: String(c.commit?.message ?? '').split('\n')[0],
      reason: c.commit?.verification?.reason ?? 'unsigned',
    }));
}

const cell = (text, max = 72) => {
  const one = String(text).replace(/\|/g, '\\|').replace(/`/g, "'");
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The comment for a pull request with unverified commits. */
export function commentText({ repo, author, isBot = false, unsigned, total }) {
  const who = isBot ? '' : `@${author}, `;
  const rows = unsigned
    .map((c) => `| \`${c.sha.slice(0, 7)}\` | ${cell(c.subject)} | ${reasonText(c.reason)} |`)
    .join('\n');
  const count =
    unsigned.length === total
      ? total === 1
        ? 'Its commit is not verified'
        : `None of its ${total} commits is verified`
      : unsigned.length === 1
        ? `1 of its ${total} commits is not verified`
        : `${unsigned.length} of its ${total} commits are not verified`;
  return `${MARKER}
### Commits need a verified signature

${who}thanks for the pull request. \`main\` only accepts commits that GitHub shows as **Verified**, so this one cannot be merged yet, even with every check green. ${count}:

| Commit | Subject | Why |
|---|---|---|
${rows}

**Signing is not the same as signing off.** The \`Signed-off-by\` line the DCO check asks for certifies that you have the right to contribute the change. A signature proves the commit really comes from you. \`main\` needs both.

**1. Set up signing once.** If you already push over SSH, the same key can sign:

\`\`\`bash
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global commit.gpgsign true
\`\`\`

Then add that public key to GitHub a second time, as a **Signing Key**: *Settings → SSH and GPG keys → New SSH key → Key type: Signing Key*. A GPG key works too. The email in your commits must be a verified email on your GitHub account. GitHub's guide: [signing commits](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-commits).

**2. Re-sign this branch.** This rebases it onto the current \`main\`, signs every commit and keeps your sign-off:

\`\`\`bash
git fetch https://github.com/${repo} main
git rebase --force-rebase --signoff --gpg-sign FETCH_HEAD
git push --force-with-lease
\`\`\`

This comment updates when you push. Once every commit shows **Verified**, the \`${LABEL}\` label comes off. More in [CONTRIBUTING.md](https://github.com/${repo}/blob/main/CONTRIBUTING.md#signed-commits).
`;
}

/** The same comment, once every commit is verified. */
export const resolvedText = (total) =>
  `${MARKER}\n### Commits need a verified signature\n\nResolved: ${
    total === 1 ? 'the commit now carries' : `all ${total} commits now carry`
  } a verified signature. Thanks.\n`;

/**
 * What to do for one pull request. `existing` is the body of this script's
 * comment, or null. Returns { label: 'add'|'remove'|null, comment:
 * { action: 'create'|'update', body } | null }.
 */
export function plan({ repo, author, isBot, commits, hasLabel, existing }) {
  const unsigned = unsignedCommits(commits);
  const total = commits.length;
  if (unsigned.length) {
    const body = commentText({ repo, author, isBot, unsigned, total });
    return {
      unsigned,
      label: hasLabel ? null : 'add',
      comment:
        existing == null
          ? { action: 'create', body }
          : existing === body
            ? null
            : { action: 'update', body },
    };
  }
  const body = resolvedText(total);
  return {
    unsigned,
    label: hasLabel ? 'remove' : null,
    // Nothing to resolve if the script never commented on this pull request.
    comment: existing == null || existing === body ? null : { action: 'update', body },
  };
}

async function main() {
  const apply = process.argv.includes('--apply');
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const only = process.env.PR_NUMBER ? Number(process.env.PR_NUMBER) : null;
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
      throw Object.assign(
        new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`),
        { status: res.status },
      );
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

  const pulls = only
    ? [(await api(`/repos/${repo}/pulls/${only}`)).data].filter((p) => p.state === 'open')
    : await all(`/repos/${repo}/pulls?state=open`);

  let labelReady = false;
  const ensureLabel = async () => {
    if (labelReady) return;
    try {
      await api(`/repos/${repo}/labels`, {
        method: 'POST',
        body: JSON.stringify({ name: LABEL, color: LABEL_COLOR, description: LABEL_DESCRIPTION }),
      });
    } catch (error) {
      if (error.status !== 422) throw error; // 422: it already exists
    }
    labelReady = true;
  };

  for (const pr of pulls) {
    const commits = await all(`/repos/${repo}/pulls/${pr.number}/commits`);
    const comments = await all(`/repos/${repo}/issues/${pr.number}/comments`);
    const mine = comments.find(
      (c) => c.user?.type === 'Bot' && String(c.body ?? '').startsWith(MARKER),
    );
    const step = plan({
      repo,
      author: pr.user.login,
      isBot: pr.user.type === 'Bot',
      commits,
      hasLabel: pr.labels.some((l) => l.name === LABEL),
      existing: mine ? mine.body : null,
    });
    const did = [];
    if (step.label) did.push(`${step.label} label`);
    if (step.comment) did.push(`${step.comment.action} comment`);
    console.log(
      `#${pr.number}: ${step.unsigned.length}/${commits.length} unverified` +
        (did.length ? ` -> ${did.join(', ')}` : ''),
    );
    if (!apply) continue;

    if (step.label === 'add') {
      await ensureLabel();
      await api(`/repos/${repo}/issues/${pr.number}/labels`, {
        method: 'POST',
        body: JSON.stringify({ labels: [LABEL] }),
      });
    }
    if (step.label === 'remove') {
      await api(`/repos/${repo}/issues/${pr.number}/labels/${encodeURIComponent(LABEL)}`, {
        method: 'DELETE',
      }).catch((error) => {
        if (error.status !== 404) throw error;
      });
    }
    if (step.comment?.action === 'create') {
      await api(`/repos/${repo}/issues/${pr.number}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: step.comment.body }),
      });
    }
    if (step.comment?.action === 'update') {
      await api(`/repos/${repo}/issues/comments/${mine.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ body: step.comment.body }),
      });
    }
  }
  console.log(`${apply ? 'Applied' : 'Dry run'}: ${pulls.length} open pull request(s)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

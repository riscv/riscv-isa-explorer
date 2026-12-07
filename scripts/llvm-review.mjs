/*
 * Review readers for LLVM (#709): GitHub pull requests (since Sept 2023) and
 * the read-only Phabricator archive at reviews.llvm.org (pre-Sept 2023).
 *
 * Pure parsing helpers (`parsePhabricatorHtml`, `parseGithubPr`, `parsePhabDate`)
 * take fetched HTML/JSON and touch no network or disk so tests/llvm-history.test.mjs
 * runs completely offline. `fetchGithubPr` and `fetchPhabricator` cache raw
 * responses under `.cache/upstream-history/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeHtml, iso, ownWords, personName } from './upstream-history-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LLVM_CACHE = path.join(ROOT, '.cache', 'upstream-history');
const USER_AGENT = 'riscv-isa-explorer upstream-history sync';

export const LLVM_BOT =
  /^(?:llvmbot|github-actions(?:\[bot\])?|codecov(?:\[bot\])?|herald|harbormaster|clang-format|premerge-checks|libc\+\+-ci|buildbot|lld-bot)$/i;

const MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/**
 * Parses a Phabricator display date such as "Nov 29 2022, 12:28 PM" into a UTC
 * Date, or null when unparseable.
 */
export function parsePhabDate(text) {
  const m = String(text ?? '').match(
    /\b([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})(?:,\s*(\d{1,2}):(\d{2})\s*(AM|PM))?/i,
  );
  if (!m) return null;
  const mon = MONTHS[m[1].toLowerCase()];
  if (mon === undefined) return null;
  let hour = m[4] ? Number(m[4]) : 0;
  const min = m[5] ? Number(m[5]) : 0;
  const ampm = m[6]?.toUpperCase();
  if (ampm === 'PM' && hour < 12) hour += 12;
  if (ampm === 'AM' && hour === 12) hour = 0;
  return new Date(Date.UTC(Number(m[3]), mon, Number(m[2]), hour, min));
}

const stripTags = (html) =>
  decodeHtml(
    String(html ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const isBot = (name) => LLVM_BOT.test(String(name ?? '').trim());

/**
 * Collapses same-day revision updates into `resends` so `versions` stays
 * strictly non-decreasing in date and concise on screen.
 */
function collapseVersions(rawVersions, href) {
  const sorted = [...rawVersions].sort((a, b) => a.date - b.date);
  const out = [];
  for (const item of sorted) {
    const day = iso(item.date);
    const prev = out.at(-1);
    if (prev && prev.date === day) {
      prev.resends += 1;
      continue;
    }
    out.push({
      version: `v${out.length + 1}`,
      date: day,
      author: item.author,
      resends: 0,
      href,
    });
  }
  return out;
}

/**
 * Extracts title, summary, versions, reviewers and numbered messages from a
 * static Phabricator archive HTML page (https://reviews.llvm.org/D...).
 */
export function parsePhabricatorHtml(html, revId, fallbackAuthor = '') {
  const href = `https://reviews.llvm.org/${revId}`;
  const rawTitle = stripTags(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const title = rawTitle
    .replace(/^⚙\s*/, '')
    .replace(new RegExp(`^${revId}\\s+`), '')
    .trim();

  const summaryHtml =
    html.match(
      /Summary[\s\S]{0,500}?<div class="phabricator-remarkup">([\s\S]*?)<\/div>\s*<\/div>/i,
    )?.[1] ?? '';
  const summaryBody = stripTags(summaryHtml);

  const blocks = html.split(/class="phui-timeline-event-view/).slice(1);
  const rawVersions = [];
  const messages = [];
  const acceptedBy = [];
  let revAuthor = fallbackAuthor;

  for (const block of blocks) {
    const anchor =
      block.match(/class="phabricator-anchor-view"[^>]*\bid="([^"]+)"/)?.[1] ??
      block.match(/href="#(comment-\d+|\d+)"/)?.[1] ??
      '';
    const titleHtml = block.match(/class="phui-timeline-title[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    if (!titleHtml) continue;
    const titleText = stripTags(titleHtml);
    const actor =
      stripTags(titleHtml.match(/phui-link-person[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? '') ||
      titleText.split(/\s+/)[0] ||
      '';
    if (!actor || isBot(actor)) continue;

    const dateText =
      stripTags(block.match(/class="phui-timeline-extra"[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? '') ||
      titleText;
    const date = parsePhabDate(dateText);
    if (!date) continue;

    if (/created this revision/i.test(titleText)) {
      revAuthor = actor;
      rawVersions.push({ date, author: actor });
    } else if (/updated this revision to Diff/i.test(titleText)) {
      rawVersions.push({ date, author: actor });
    }

    if (/accepted this revision/i.test(titleText)) {
      if (actor !== revAuthor && !acceptedBy.includes(actor)) acceptedBy.push(actor);
    }

    const remarkups = [...block.matchAll(/<div class="phabricator-remarkup">([\s\S]*?)<\/div>/g)]
      .map((m) => stripTags(m[1]))
      .filter(Boolean);
    const body = ownWords(remarkups.join('\n\n'));
    if (body && body.split(/\s+/).length >= 4) {
      messages.push({
        messageId: `${revId}#${anchor || messages.length + 1}`,
        from: actor,
        date,
        subject: title,
        body,
        url: anchor ? `${href}#${anchor}` : href,
      });
    }
  }

  if (!rawVersions.length && messages.length) {
    rawVersions.push({ date: messages[0].date, author: revAuthor || messages[0].from });
  }
  const versions = collapseVersions(rawVersions, href);
  const firstDate = rawVersions[0]?.date ?? messages[0]?.date ?? null;
  if (summaryBody && summaryBody.split(/\s+/).length >= 4 && firstDate) {
    messages.unshift({
      messageId: `${revId}#summary`,
      from: revAuthor || versions[0]?.author || fallbackAuthor,
      date: firstDate,
      subject: title,
      body: ownWords(summaryBody),
      url: href,
    });
  }

  messages.sort((a, b) => a.date - b.date);
  let vi = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    const day = iso(m.date);
    while (vi + 1 < versions.length && versions[vi + 1].date <= day) vi += 1;
    m.version = versions[vi]?.version ?? 'v1';
    m.n = i + 1;
  }

  const authors = new Set([revAuthor, ...versions.map((v) => v.author)].filter(Boolean));
  const ignoreAuthors = new Set([...authors, fallbackAuthor].filter(Boolean));
  const replies = messages.filter(
    (m) => m.messageId !== `${revId}#summary` && !ignoreAuthors.has(m.from),
  );
  const repliers = [...new Set(replies.map((m) => personName(m.from)))];

  return {
    title,
    href,
    versions,
    authors: [...authors],
    reviewedBy: acceptedBy,
    review: { replies: replies.length, people: repliers.length },
    messages,
  };
}

/**
 * Normalizes GitHub PR payload + reviews + comments + timeline into the same
 * review/version shape.
 */
export function parseGithubPr({
  pr,
  reviews = [],
  issueComments = [],
  reviewComments = [],
  timeline = [],
  fallbackAuthor = '',
}) {
  const href = pr.html_url;
  const author = pr.user?.name || pr.user?.login || fallbackAuthor;
  const created = new Date(pr.created_at);
  const rawVersions = [{ date: created, author }];

  for (const ev of timeline) {
    if (ev.event !== 'head_ref_force_pushed') continue;
    const d = new Date(ev.created_at);
    if (!Number.isNaN(d.getTime()))
      rawVersions.push({ date: d, author: ev.actor?.login || author });
  }
  const versions = collapseVersions(rawVersions, href);

  const messages = [];
  const bodyText = ownWords(String(pr.body ?? '').replace(/<!--[\s\S]*?-->/g, ''));
  if (bodyText && bodyText.split(/\s+/).length >= 4) {
    messages.push({
      messageId: `pr-${pr.number}-body`,
      from: author,
      date: created,
      subject: pr.title,
      body: bodyText,
      url: href,
    });
  }

  const reviewedBy = [];
  const seenUrls = new Set();
  const pushComment = (id, login, submittedAt, rawBody, url) => {
    if (!login || isBot(login) || (url && seenUrls.has(url))) return;
    const text = ownWords(String(rawBody ?? ''));
    if (!text || text.split(/\s+/).length < 4) return;
    const d = new Date(submittedAt);
    if (Number.isNaN(d.getTime())) return;
    if (url) seenUrls.add(url);
    messages.push({
      messageId: id,
      from: login,
      date: d,
      subject: pr.title,
      body: text,
      url: url || href,
    });
  };

  for (const r of reviews) {
    const login = r.user?.login;
    if (login && !isBot(login) && login !== pr.user?.login) {
      if (
        (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED') &&
        !reviewedBy.includes(login)
      ) {
        reviewedBy.push(login);
      }
    }
    pushComment(`pr-${pr.number}-rev-${r.id}`, login, r.submitted_at, r.body, r.html_url);
  }
  for (const c of issueComments) {
    pushComment(`pr-${pr.number}-ic-${c.id}`, c.user?.login, c.created_at, c.body, c.html_url);
  }
  for (const c of reviewComments) {
    pushComment(`pr-${pr.number}-rc-${c.id}`, c.user?.login, c.created_at, c.body, c.html_url);
  }

  messages.sort((a, b) => a.date - b.date);
  let vi = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    const day = iso(m.date);
    while (vi + 1 < versions.length && versions[vi + 1].date <= day) vi += 1;
    m.version = versions[vi]?.version ?? 'v1';
    m.n = i + 1;
  }

  const authors = new Set([author, pr.user?.login].filter(Boolean));
  const ignoreAuthors = new Set([...authors, fallbackAuthor].filter(Boolean));
  const replies = messages.filter(
    (m) => m.messageId !== `pr-${pr.number}-body` && !ignoreAuthors.has(m.from),
  );
  const repliers = [...new Set(replies.map((m) => personName(m.from)))];

  return {
    title: pr.title,
    href,
    versions,
    authors: [author].filter(Boolean),
    reviewedBy,
    review: { replies: replies.length, people: repliers.length },
    messages,
  };
}

async function fetchRetrying(url, options = {}, attempts = 4) {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, {
      ...options,
      headers: { 'user-agent': USER_AGENT, ...options.headers },
    });
    if ((res.status !== 429 && res.status < 500) || attempt === attempts) return res;
    const wait = Number(res.headers.get('retry-after')) || 3 * 2 ** (attempt - 1);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

export async function fetchPhabricator(
  revId,
  { cacheDir = LLVM_CACHE, fetchImpl = fetchRetrying } = {},
) {
  const file = path.join(cacheDir, `llvm-phab-${revId}.html`);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const res = await fetchImpl(`https://reviews.llvm.org/${revId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reviews.llvm.org/${revId}: HTTP ${res.status}`);
  const html = await res.text();
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, html);
  await new Promise((r) => setTimeout(r, 350));
  return html;
}

async function githubJson(apiPath, { token, fetchImpl = fetchRetrying } = {}) {
  const res = await fetchImpl(`https://api.github.com/${apiPath}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${apiPath}: HTTP ${res.status}`);
  return res.json();
}

export async function fetchGithubPr(
  prNumber,
  {
    token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
    cacheDir = LLVM_CACHE,
    fetchImpl = fetchRetrying,
  } = {},
) {
  const file = path.join(cacheDir, `llvm-pr-${prNumber}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const pr = await githubJson(`repos/llvm/llvm-project/pulls/${prNumber}`, { token, fetchImpl });
  if (!pr) return null;
  const [reviews, issueComments, reviewComments, timeline] = await Promise.all([
    githubJson(`repos/llvm/llvm-project/pulls/${prNumber}/reviews?per_page=100`, {
      token,
      fetchImpl,
    }),
    githubJson(`repos/llvm/llvm-project/issues/${prNumber}/comments?per_page=100`, {
      token,
      fetchImpl,
    }),
    githubJson(`repos/llvm/llvm-project/pulls/${prNumber}/comments?per_page=100`, {
      token,
      fetchImpl,
    }),
    githubJson(`repos/llvm/llvm-project/issues/${prNumber}/timeline?per_page=100`, {
      token,
      fetchImpl,
    }),
  ]);
  const bundle = {
    pr,
    reviews: reviews ?? [],
    issueComments: issueComments ?? [],
    reviewComments: reviewComments ?? [],
    timeline: timeline ?? [],
  };
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(bundle));
  return bundle;
}

/** Fetches open `[RISCV]` PRs on llvm/llvm-project for pending extension checks. */
export async function fetchOpenRiscvPrs({
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
  cacheDir = LLVM_CACHE,
  fetchImpl = fetchRetrying,
} = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const file = path.join(cacheDir, `llvm-open-prs-${today}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const items = [];
  for (let page = 1; page <= 4; page += 1) {
    const q = encodeURIComponent('repo:llvm/llvm-project is:pr is:open [RISCV] in:title');
    const res = await githubJson(`search/issues?q=${q}&per_page=100&page=${page}`, {
      token,
      fetchImpl,
    });
    if (!res?.items?.length) break;
    items.push(...res.items);
    if (items.length >= (res.total_count ?? 0) || res.items.length < 100) break;
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(items));
  return items;
}

/** Reads messages (with citation URLs) for summarize_upstream_history.mjs --llvm. */
export async function llvmReviewMessages(series, options = {}) {
  const href = series.versions?.[0]?.href ?? '';
  const prMatch = href.match(/github\.com\/llvm\/llvm-project\/pull\/(\d+)/);
  if (prMatch) {
    const bundle = await fetchGithubPr(Number(prMatch[1]), options);
    if (!bundle) return [];
    return parseGithubPr(bundle).messages;
  }
  const phabMatch = href.match(/reviews\.llvm\.org\/(D\d+)/i);
  if (phabMatch) {
    const html = await fetchPhabricator(phabMatch[1].toUpperCase(), options);
    if (!html) return [];
    return parsePhabricatorHtml(html, phabMatch[1].toUpperCase()).messages;
  }
  return [];
}

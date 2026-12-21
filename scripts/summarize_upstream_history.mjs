#!/usr/bin/env node
/*
 * AI summaries of each landed series' review discussion (#649), written into
 * src/upstream-history.json after scripts/sync_upstream_history.mjs.
 *
 *   node scripts/summarize_upstream_history.mjs            # new or changed series only
 *   node scripts/summarize_upstream_history.mjs --dry-run  # say what would be sent, send nothing
 *   node scripts/summarize_upstream_history.mjs --force V  # rewrite these extensions' summaries
 *   node scripts/summarize_upstream_history.mjs --qemu     # QEMU's history (#700) instead of Linux's
 *   node scripts/summarize_upstream_history.mjs --gcc      # GCC's history (#708) instead of Linux's
 *   node scripts/summarize_upstream_history.mjs --llvm     # LLVM's history (#709) instead of Linux's
 *
 * The model is Claude Haiku 5.5 on Amazon Bedrock, through the AWS CLI with
 * whatever credentials it finds (the weekly workflow assumes an OIDC role).
 * UPSTREAM_MODEL names the model or inference profile to call; the data only
 * ever records the model's name, never the identifier, which can carry an
 * account number.
 *
 * Facts stay out of the model's hands: dates, people and counts come from the
 * sync. The model writes one paragraph from the numbered messages, and each
 * sentence must cite the messages it rests on. checkCitations() rejects a
 * summary with a citation to a message that does not exist or a sentence
 * without one, and aboutInput() one that talks about the messages instead of
 * the series; after one retry, a series that still fails keeps the checked
 * summary it had, or none. A series whose messages have not changed
 * (same input hash) is not sent again.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aboutInput,
  archiveParts,
  BOT,
  checkCitations,
  isPosting,
  isReplySubject,
  ownWords,
  part,
  personName,
  versionLabel,
} from './upstream-history-lib.mjs';
import { CACHE, DATA, LORE_ARCHIVE, thread, writeData } from './sync_upstream_history.mjs';
import { GCC_DATA, GCC_INDEX } from './sync_gcc_history.mjs';
import { LLVM_DATA, LLVM_INDEX } from './sync_llvm_history.mjs';
import { llvmReviewMessages } from './llvm-review.mjs';
import { QEMU_DATA, QEMU_INDEX } from './sync_qemu_history.mjs';

export const MODEL_NAME = 'Claude Haiku 5.5';
// What each series' summary was written from, for checking a run afterwards;
// the weekly workflow uploads it.
export const TRANSCRIPTS = path.join(CACHE, 'summaries');
const MODEL = process.env.UPSTREAM_MODEL || 'us.anthropic.claude-haiku-5-5';
const REGION = process.env.AWS_REGION || 'us-east-1';
// Bumped when the prompt or the message selection changes, so every summary
// is rewritten once.
export const PROMPT_VERSION = 3;
// Fewer words than this ("Thanks, pushed :)") say nothing about a series.
const MIN_WORDS = 20;
const CHUNK_CHARS = 300_000; // about 75k tokens, under the model's 100k price step

export const systemFor = (project) =>
  `You summarise ${project} patch review threads for a public reference site about RISC-V ISA extensions. Use only what the numbered messages say: no background knowledge, no speculation, and no judgement of people or of how fast anyone worked.`;
export const SYSTEM = systemFor('Linux kernel');
// The prompt in use: Linux's unless main() is asked for another project's history.
let system = SYSTEM;

export function instructions(extensions, series, scope = '') {
  return `Extensions: ${extensions.join(', ')}
${series.commit ? 'Patch series that landed' : series.merged ? 'Patch series merged, not in a release yet' : 'Patch series under review, not merged yet'}: "${series.title}"
Versions: ${series.versions.map((v) => `${v.version} ${v.date} (${v.author})`).join('; ')}
${scope}
Below are the numbered messages from the review threads: cover letters, the patches of a series without one, and replies, with quoted text and diffs removed. Each begins "[n] date | sender | version | subject". The date is the sender's local one. "(series author)" after a sender marks whoever posted the series.

Write one paragraph for a reader who knows RISC-V but has not read the threads. Say what the series does. Then add, only where the messages have it, the main points reviewers raised, how they were settled, and what changed from one version to the next. Use at most 6 plain sentences and as few as the messages need: one is enough for a series nobody commented on. End every sentence with the numbers of the messages it comes from, like [3, 17]. Leave out style nits, rebases, typos and thanks.
- Say who made a point as the messages show it: what the series author says is not a reviewer's point.
- Give a reason for a decision only when a message gives that reason for that decision.
- Credit a change to the version whose own message describes it.
- Write about the series only. Never mention the messages or threads, and never say that something is absent, not recorded or unknown: leave it out.
Answer with the paragraph only.`;
}

/**
 * The numbered messages a summary is written from, oldest first: cover letters
 * and replies, and the patches of a version posted without a cover letter,
 * whose descriptions are then the only account of what it does.
 */
export async function messagesFor(series, readThread = thread) {
  const seen = new Set();
  const out = [];
  for (const v of series.versions) {
    const parts = archiveParts(v.href);
    const archiveBase =
      parts && parts.origin !== LORE_ARCHIVE
        ? `${parts.origin}/${parts.list}`
        : `${LORE_ARCHIVE}/all`;
    const messages = await readThread(v.href);
    const label = (m) => versionLabel(m.subject) ?? v.version;
    const covers = messages.filter((m) => !isReplySubject(m.subject) && part(m.subject)[0] === 0);
    // By reply too: "[RFC PATCH 0/4]" can cover patches tagged "[PATCH 1/4]".
    const covered = (m) => covers.some((c) => label(c) === label(m) || c.messageId === m.inReplyTo);
    const posted = messages.find((m) => m.messageId === parts?.id);
    const describes = (m) =>
      !covered(m) &&
      (m === posted ||
        (isPosting(m.subject) && posted && personName(m.from) === personName(posted.from)));
    for (const m of messages) {
      if (!m.messageId || seen.has(m.messageId) || BOT.test(m.from)) continue;
      seen.add(m.messageId);
      const reply = isReplySubject(m.subject);
      if (!reply && part(m.subject)[0] !== 0 && !describes(m)) continue;
      const text = ownWords(m.body);
      if (text.split(/\s+/).length < 4) continue; // a bare ack carries nothing to summarise
      // The message's own subject says which version it answers; the thread
      // it came in with can be an earlier version's (v2 sent in reply to v1).
      out.push({ ...m, archiveBase, version: label(m), text });
    }
  }
  out.sort((a, b) => a.date - b.date);
  out.forEach((m, i) => {
    m.n = i + 1;
  });
  return out;
}

/**
 * Marks the messages the series' own authors wrote. Phabricator's messages
 * carry handles ("asb") where the series has names, so there the author is
 * also whoever wrote the revision's summary.
 */
export function markAuthors(series, messages) {
  const authors = new Set([
    ...(series.authors ?? []),
    ...(series.people?.seriesAuthors ?? []),
    ...series.versions.map((v) => v.author),
    ...messages.filter((m) => m.messageId?.endsWith('#summary')).map((m) => personName(m.from)),
  ]);
  return messages.map((m) => ({ ...m, byAuthor: authors.has(personName(m.from)) }));
}

// An initial loses its full stop ("Maciej W Rozycki"), which the citation
// check would take for the end of a sentence.
export const render = (m) =>
  `[${m.n}] ${m.day ?? m.date.toISOString().slice(0, 10)} | ${personName(m.from).replace(/\b([A-Z])\.(?=\s)/g, '$1')}${m.byAuthor ? ' (series author)' : ''} | ${m.version} | ${m.subject}\n${m.text}\n`;

/** Everything the model is shown, so a summary is rewritten when any of it changes. */
export function inputHash(extensions, series, messages) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ v: PROMPT_VERSION, model: MODEL_NAME, system }))
    .update(instructions(extensions, series))
    .update(messages.map(render).join('\n'))
    .digest('hex')
    .slice(0, 16);
}

/** One Converse call through the AWS CLI; returns the text. */
function converse(user) {
  const request = {
    modelId: MODEL,
    system: [{ text: system }],
    messages: [{ role: 'user', content: [{ text: user }] }],
    inferenceConfig: { maxTokens: 1200 },
    // Haiku 5.5 thinks by default, and the thinking would eat the budget.
    additionalModelRequestFields: { thinking: { type: 'disabled' } },
  };
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-summary-')),
    'request.json',
  );
  fs.writeFileSync(file, JSON.stringify(request));
  const out = JSON.parse(
    execFileSync(
      'aws',
      [
        'bedrock-runtime',
        'converse',
        '--region',
        REGION,
        '--cli-input-json',
        `file://${file}`,
        '--cli-read-timeout',
        '600',
        '--output',
        'json',
      ],
      { maxBuffer: 1 << 26, encoding: 'utf8' },
    ),
  );
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  return {
    text: out.output.message.content
      .map((c) => c.text ?? '')
      .join('')
      .trim(),
    usage: out.usage,
  };
}

/** What the checks have against an answer, in words; '' when it passes. */
export function whyRejected(text, messageCount) {
  const { ok, invalid, uncited } = checkCitations(text, messageCount);
  const about = aboutInput(text);
  if (ok && !about) return '';
  return [
    invalid.length && `not a message number: ${invalid.map((n) => `[${n}]`).join(', ')}`,
    uncited.length && `without citations at the end: ${uncited.map((s) => `"${s}"`).join(', ')}`,
    about && `talks about its input or what is missing: "${about}"`,
  ]
    .filter(Boolean)
    .join('; ');
}

/** Every citation in a part's summary names a message of that part, and every sentence cites. */
function withinChunk(text, chunk) {
  const check = checkCitations(text, chunk.at(-1).n);
  const shown = new Set(chunk.map((m) => m.n));
  return check.ok && check.cited.every((n) => shown.has(n));
}

/** Whether the messages say enough to summarise. */
export const worthSummarising = (messages) =>
  messages.reduce((n, m) => n + m.text.split(/\s+/).length, 0) >= MIN_WORDS;

/** A checked summary of one series, or null when none passes. `call` is injected by the tests. */
export async function summarize(extensions, series, messages, call = converse) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const m of messages) {
    const r = render(m);
    if (size + r.length > CHUNK_CHARS && current.length) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(m);
    size += r.length;
  }
  if (current.length) chunks.push(current);
  if (!chunks.length) return null;

  const usage = { input: 0, output: 0, calls: 0 };
  const ask = (user) => {
    const r = call(user);
    usage.input += r.usage?.inputTokens ?? 0;
    usage.output += r.usage?.outputTokens ?? 0;
    usage.calls += 1;
    // "It adds Zawrs. [1]" cites the sentence before it: "It adds Zawrs [1]."
    return r.text.replace(/([.!?])[ \t]+(\[[\d,\s]+\])(?!\s*[.!?,;])/g, ' $2$1');
  };
  let problem = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reminder = attempt
      ? `\nYour previous answer was rejected${problem && ` (${problem})`}. Every sentence must end with [n] citations to messages below, each number written out: [3, 4, 5], never [3-5]. Write only about the series, and leave out what the messages do not say.`
      : '';
    let text;
    let allowed = null;
    if (chunks.length === 1) {
      text = ask(
        `${instructions(extensions, series)}${reminder}\n\n${chunks[0].map(render).join('\n')}`,
      );
    } else {
      // Each part may cite only the messages it was shown: a part citing
      // [1] from messages 20 to 30 would pass the final check, since [1]
      // exists, while resting on nothing. A part that fails twice drops the
      // summary.
      const parts = [];
      for (const [i, chunk] of chunks.entries()) {
        const prompt = `${instructions(extensions, series, `This is part ${i + 1} of ${chunks.length} of the discussion (messages ${chunk[0].n} to ${chunk.at(-1).n}).`)}${reminder}\n\n${chunk.map(render).join('\n')}`;
        let partial = null;
        for (let tryPart = 0; tryPart < 2 && partial === null; tryPart += 1) {
          const answer = ask(prompt);
          if (withinChunk(answer, chunk)) partial = answer;
        }
        if (partial === null) return null;
        parts.push(partial);
      }
      // The merge sees only the parts, so it may cite only what they cited.
      allowed = new Set(parts.flatMap((p) => checkCitations(p, messages.length).cited));
      text = ask(
        `${instructions(extensions, series, 'The discussion was summarised in parts; merge these partial summaries into one paragraph, keeping the message citations exactly as given.')}${reminder}\n\n${parts.map((p, i) => `Part ${i + 1}: ${p}`).join('\n')}`,
      );
    }
    const check = checkCitations(text, messages.length);
    if (check.ok && !aboutInput(text) && (!allowed || check.cited.every((n) => allowed.has(n)))) {
      const byN = new Map(messages.map((m) => [m.n, m]));
      return {
        summary: text,
        sources: check.cited.map((n) => ({
          n,
          date: byN.get(n).date.toISOString().slice(0, 10),
          from: personName(byN.get(n).from),
          url:
            byN.get(n).url ??
            `${byN.get(n).archiveBase ?? `${LORE_ARCHIVE}/all`}/${encodeURIComponent(byN.get(n).messageId)}/`,
        })),
        usage,
      };
    }
    problem = whyRejected(text, messages.length);
  }
  return null;
}

export async function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes('--dry-run');
  const force = argv.includes('--force');
  const weekly = argv.includes('--weekly');
  const only = new Set(argv.filter((a) => !a.startsWith('--')));
  const qemu = argv.includes('--qemu');
  const gcc = argv.includes('--gcc');
  const llvm = argv.includes('--llvm');
  system = qemu ? systemFor('QEMU') : gcc ? systemFor('GCC') : llvm ? systemFor('LLVM') : SYSTEM;
  const files = qemu
    ? { file: QEMU_DATA, index: QEMU_INDEX }
    : gcc
      ? { file: GCC_DATA, index: GCC_INDEX }
      : llvm
        ? { file: LLVM_DATA, index: LLVM_INDEX }
        : undefined;
  const data = JSON.parse(fs.readFileSync(files?.file ?? DATA, 'utf8'));
  const members = new Map();
  for (const [id, e] of Object.entries(data.extensions)) {
    if (!members.has(e.series)) members.set(e.series, []);
    members.get(e.series).push(id);
  }
  const project = qemu ? 'qemu' : gcc ? 'gcc' : llvm ? 'llvm' : 'linux';
  const totals = { written: 0, kept: 0, failed: [], skipped: [], input: 0, output: 0, calls: 0 };
  // Series that landed, then series still in review (keyed by extension).
  const work = [
    ...Object.entries(data.series).map(([key, series]) => [members.get(key) ?? [], series]),
    ...Object.entries(data.pending ?? {}).map(([id, series]) => [[id], series]),
  ];
  for (const [ids, series] of work) {
    if (only.size && !ids.some((id) => only.has(id))) continue;
    const isPhab = llvm && /reviews\.llvm\.org\/D\d+/i.test(series.versions?.[0]?.href ?? '');
    if (weekly && !force && isPhab && series.ai?.inputHash) {
      totals.kept += 1;
      continue;
    }
    const messages = markAuthors(
      series,
      llvm ? await llvmReviewMessages(series) : await messagesFor(series),
    );
    const hash = inputHash(ids, series, messages);
    if (!force && series.ai?.inputHash === hash) {
      totals.kept += 1;
      continue;
    }
    if (dryRun) {
      const chars = messages.reduce((n, m) => n + render(m).length, 0);
      console.log(
        `would summarise ${ids.join(', ')}: ${messages.length} messages, ~${Math.round(chars / 4000)}k tokens`,
      );
      continue;
    }
    if (!worthSummarising(messages)) {
      totals.skipped.push(ids.join('/'));
      continue;
    }
    const asked = [];
    let last = '';
    const result = await summarize(ids, series, messages, (user) => {
      const answer = converse(user);
      asked.push(`${user}\n\n===== answer =====\n${answer.text}\n`);
      last = answer.text;
      return answer;
    });
    const name = series.commit?.sha ?? `pending-${ids[0]}`;
    fs.mkdirSync(TRANSCRIPTS, { recursive: true });
    fs.writeFileSync(
      path.join(TRANSCRIPTS, `${project}-${name}.txt`),
      asked.join('\n===== next request =====\n'),
    );
    if (!result) {
      const why = whyRejected(last, messages.length) || 'cites messages its part was not shown';
      if (asked.length) console.warn(`${ids.join('/')}: summary rejected, ${why}`);
      // The summary it had, if any, passed the check and is of the same
      // versions (keptSummary); its old hash has the next run try again.
      series.ai ??= null;
      totals.failed.push(ids.join('/'));
      continue;
    }
    series.ai = {
      model: MODEL_NAME,
      generated: new Date().toISOString().slice(0, 10),
      inputHash: hash,
      summary: result.summary,
      sources: result.sources,
    };
    totals.written += 1;
    totals.input += result.usage.input;
    totals.output += result.usage.output;
    totals.calls += result.usage.calls;
    writeData(data, files); // after each, so an interrupted run keeps what it paid for
  }
  if (!dryRun) writeData(data, files);
  console.log(
    `summaries written ${totals.written}, unchanged ${totals.kept}, rejected ${totals.failed.length}${totals.failed.length ? ` (${totals.failed.join(', ')})` : ''}${totals.skipped.length ? `, too little said to summarise ${totals.skipped.length} (${totals.skipped.join(', ')})` : ''}; ${totals.calls} calls, ${totals.input} tokens in, ${totals.output} out`,
  );
  return totals;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(2);
  });
}

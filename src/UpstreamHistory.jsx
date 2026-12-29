import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import historyIndex from './upstream-history-index.json';
import qemuIndex from './upstream-history-qemu-index.json';
import gccIndex from './upstream-history-gcc-index.json';
import llvmIndex from './upstream-history-llvm-index.json';
import { focusableWithin, nextFocus } from './focusTrap.js';
import {
  bundleRelease,
  groupFor,
  hasHistory as indexHasHistory,
  historyQuestion,
  labelColumn,
  laneLabel,
  month,
  placeDates,
  progressionAxis,
  span,
  archiveOf,
  statCards,
  timelineItems,
} from './upstreamHistory.js';

/*
 * How an extension got into Linux (#649), QEMU (#700), GCC, and LLVM (#841),
 * opened from the details panel's toolchain chips. Each project's index (a few
 * numbers per extension) ships with the bundle; its full history is a separate
 * chunk loaded the first time a dialog shows it, so the bundle does not grow
 * with the data. GCC and LLVM show collected facts only, without AI summaries
 * (#841). ?history=linux|qemu|gcc|llvm, beside ?ext=, opens the dialog.
 */
export const HISTORY_PARAM = 'history';
export const PROJECTS = {
  linux: {
    key: 'linux',
    name: 'Linux',
    index: historyIndex,
    list: 'linux-riscv',
    listed: "In the kernel's extension list",
    summaries: true,
    load: () => import(/* webpackChunkName: "upstream-history" */ './upstream-history.json'),
  },
  qemu: {
    key: 'qemu',
    name: 'QEMU',
    index: qemuIndex,
    list: 'qemu-riscv',
    listed: 'A QEMU switch',
    summaries: true,
    load: () =>
      import(/* webpackChunkName: "upstream-history-qemu" */ './upstream-history-qemu.json'),
  },
  gcc: {
    key: 'gcc',
    name: 'GCC',
    index: gccIndex,
    list: 'gcc-patches',
    listed: "In GCC's extension list",
    summaries: false,
    load: () =>
      import(/* webpackChunkName: "upstream-history-gcc" */ './upstream-history-gcc.json'),
  },
  llvm: {
    key: 'llvm',
    name: 'LLVM',
    index: llvmIndex,
    list: 'LLVM review',
    listed: "In LLVM's target table",
    summaries: false,
    load: () =>
      import(/* webpackChunkName: "upstream-history-llvm" */ './upstream-history-llvm.json'),
  },
};
export const hasHistory = (id, project = 'linux') => indexHasHistory(PROJECTS[project].index, id);
/** The projects with a history for `id`, Linux first. */
export const historyProjects = (id) => Object.keys(PROJECTS).filter((k) => hasHistory(id, k));
const loaded = {};
const loadHistory = (project) =>
  (loaded[project] ??= PROJECTS[project].load().then((m) => m.default ?? m));

const MONO = "'JetBrains Mono', monospace";

/*
 * What the Ask AI chip should ask while a history dialog is open: a small
 * store, because the chip lives in the page and the dialog deep in the
 * details panel. The dialog sets it for the extension it shows and clears it
 * when it closes; risc_v_visualizer.jsx reads it with useHistoryAskContext().
 */
let askContext = null;
const askListeners = new Set();
function setAskContext(next) {
  askContext = next;
  askListeners.forEach((listener) => listener(next));
}
export function useHistoryAskContext() {
  const [context, setContext] = React.useState(askContext);
  React.useEffect(() => {
    askListeners.add(setContext);
    setContext(askContext);
    return () => askListeners.delete(setContext);
  }, []);
  return context;
}

/** Keys typed into a field, or into the Ask AI widget (its own shadow root), are not the dialog's. */
function keyBelongsElsewhere(e) {
  const target = e.composedPath?.()[0] ?? e.target;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return true;
  if (target?.closest?.('[contenteditable]:not([contenteditable="false"])')) return true;
  const kapa = document.getElementById('kapa-widget-container');
  return Boolean(kapa && (e.target === kapa || kapa.contains(e.target)));
}
const SECTION = 'text-[11px] uppercase tracking-widest font-semibold mb-2';
// A series with no posting for a year is not "in review" any more.
const dormant = (lastPosted) => Date.now() - Date.parse(lastPosted) > 365 * 24 * 3600 * 1000;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One project's line of the path to an extension, for the panel. */
export function summaryText(project, id) {
  const { index, name, listed } = PROJECTS[project];
  const h = index[id];
  if (!h) return null;
  if (h.pending?.merged)
    return `Merged for the next ${name} release: ${h.pending.title} (${plural(h.pending.versions, 'version')})`;
  if (h.pending && dormant(h.pending.lastPosted))
    return `Not in ${name} yet · last series: ${h.pending.title} (${plural(h.pending.versions, 'version')}, last posted ${month(h.pending.lastPosted)}, nothing since)`;
  if (h.pending)
    return `Not in ${name} yet · in review: ${h.pending.title} (${plural(h.pending.versions, 'version')}, last posted ${month(h.pending.lastPosted)})`;
  if (h.listed)
    return h.listed.note
      ? `${listed} since ${name} ${h.listed.release}. ${h.listed.note}`
      : `${listed} since ${name} ${h.listed.release}, added there with ${h.listed.others} others in one commit; the work that made it supported is older and not collected yet.`;
  if (h.parts)
    return `Detected through ${h.parts.map((p) => (index[p]?.release ? `${p} (${index[p].release})` : p)).join(', ')}`;
  const expLabel = project === 'qemu' ? 'experimental (x-)' : 'experimental';
  const experimental =
    h.experimentalUntil === undefined
      ? ''
      : h.experimentalUntil
        ? ` · ${expLabel} until ${name} ${h.experimentalUntil}`
        : ` · still ${expLabel}`;
  return `First ${name} patch ${month(h.firstPatch)} · ${plural(h.versions, 'version')} · ${h.replies} review replies${experimental}${h.landedWith.length ? ` · landed with ${h.landedWith.join(', ')}` : ''}`;
}

/**
 * The lines under the toolchain rows, one per project with a history, each
 * with the button that opens the dialog on it. `onOpen(project)` opens it.
 */
export function HistorySummary({ id, onOpen }) {
  const projects = historyProjects(id);
  if (!projects.length) return null;
  return projects.map((project) => (
    <SummaryLine
      key={project}
      project={project}
      text={summaryText(project, id)}
      onOpen={onOpen ? () => onOpen(project) : null}
    />
  ));
}

function SummaryLine({ project, text, onOpen }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] mt-1.5">
      <span
        className="w-10 text-[10px] uppercase tracking-widest font-semibold"
        style={{ color: 'var(--riscv-text-3)' }}
      >
        {PROJECTS[project].name}
      </span>
      <span className="min-w-0" style={{ color: 'var(--riscv-text-2)' }}>
        {text}
      </span>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={`View the ${PROJECTS[project].name} history`}
          className="font-semibold underline underline-offset-2"
          style={{ color: 'var(--riscv-violet)' }}
        >
          View history
        </button>
      )}
    </div>
  );
}

const readUrl = () => {
  try {
    const project = new URLSearchParams(window.location.search).get(HISTORY_PARAM);
    // Own keys only: ?history=constructor (or toString, __proto__) passed a
    // plain PROJECTS[project] lookup, and reading its missing index blanked
    // the whole page on the first render.
    return project && Object.hasOwn(PROJECTS, project) ? project : null;
  } catch {
    return null;
  }
};
function writeUrl(project) {
  try {
    const url = new URL(window.location.href);
    if (project) url.searchParams.set(HISTORY_PARAM, project);
    else url.searchParams.delete(HISTORY_PARAM);
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url);
  } catch {
    /* no history API (a sandbox): the dialog still works, unlinked */
  }
}

/**
 * Which project's dialog is open for one extension (null when none), kept in
 * the address bar.
 */
export function useHistoryDialog(id) {
  const [open, setOpen] = React.useState(() => {
    const project = readUrl();
    return project && hasHistory(id, project) ? project : null;
  });
  const first = React.useRef(true);
  React.useEffect(() => {
    // Another extension starts closed, unless the link that opened the page asked.
    if (first.current) {
      first.current = false;
      return;
    }
    setOpen(null);
  }, [id]);
  React.useEffect(() => {
    writeUrl(open && hasHistory(id, open) ? open : null);
  }, [open, id]);
  // Closing the panel unmounts this; the address bar should stop asking for the dialog.
  React.useEffect(() => () => writeUrl(null), []);
  return [open, setOpen];
}

function GroupNav({ group, at, prev, next, onPick }) {
  const step = (target, dir) => (
    <button
      type="button"
      onClick={() => target && onPick(target)}
      disabled={!target}
      aria-label={target ? `${dir === 'prev' ? 'Previous' : 'Next'}: ${target}` : undefined}
      className="inline-flex items-center gap-1 px-3 py-1 rounded-md border text-[12px] font-mono font-semibold disabled:cursor-default"
      // The explorer's gold, so the way on stands out; an end of the group is a dashed outline.
      style={
        target
          ? {
              background: 'var(--riscv-gold)',
              borderColor: 'var(--riscv-gold)',
              color: 'var(--riscv-bg)',
            }
          : {
              borderColor: 'var(--riscv-border-2)',
              borderStyle: 'dashed',
              color: 'var(--riscv-text-3)',
            }
      }
    >
      {dir === 'prev' ? `‹ ${target ?? 'Previous'}` : `${target ?? 'Next'} ›`}
    </button>
  );
  return (
    <nav
      aria-label={group.label}
      className="flex flex-wrap items-center justify-between gap-2 px-5 py-2"
      style={{
        borderBottom: '1px solid var(--riscv-border)',
        background: 'var(--riscv-surface-2)',
      }}
    >
      {step(prev, 'prev')}
      <span className="text-[12px] tabular-nums" style={{ color: 'var(--riscv-text-3)' }}>
        {group.label}: {at + 1} of {group.items.length}
        <span className="hidden sm:inline"> · use ← → to step</span>
      </span>
      {step(next, 'next')}
    </nav>
  );
}

/** Linux | QEMU, for an extension both have a history of. */
function ProjectSwitch({ projects, project, onPick }) {
  return (
    <div
      role="radiogroup"
      aria-label="Project"
      className="inline-flex rounded-md border overflow-hidden text-[12px]"
      style={{ borderColor: 'var(--riscv-border-2)' }}
    >
      {projects.map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={k === project}
          onClick={() => onPick(k)}
          className="px-2.5 py-0.5 font-semibold"
          style={
            k === project
              ? { background: 'var(--riscv-gold)', color: 'var(--riscv-bg)' }
              : { color: 'var(--riscv-text-2)' }
          }
        >
          {PROJECTS[k].name}
        </button>
      ))}
    </div>
  );
}

export function HistoryDialog({ id, project: opened = 'linux', onProject, onClose }) {
  // The extension the dialog shows: the panel's, or one reached from it.
  const [current, setCurrent] = React.useState(id);
  // The project it shows: the chip's, or the one picked in the dialog.
  const [project, setProjectState] = React.useState(opened);
  const P = PROJECTS[project];
  const index = P.index;
  const projectRef = React.useRef(project);
  React.useEffect(() => {
    projectRef.current = project;
  }, [project]);
  const setProject = (k) => {
    setProjectState(k);
    // Another project may not know the extension reached in this one.
    if (!hasHistory(current, k)) setCurrent(id);
    onProject?.(k);
  };
  // The element that opened the dialog, read before any effect moves focus,
  // so closing returns there (the Linux chip or the View history button).
  const [opener] = React.useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const [all, setAll] = React.useState({});
  const [error, setError] = React.useState(null);
  const data = all[project] ?? null;
  const dialogRef = React.useRef(null);
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const group = groupFor(index, id, current);
  const at = group ? group.items.indexOf(current) : -1;
  const prev = group && at > 0 ? group.items[at - 1] : null;
  const next = group && at < group.items.length - 1 ? group.items[at + 1] : null;

  React.useEffect(() => {
    let live = true;
    setError(null);
    loadHistory(project)
      .then((d) => live && setAll((before) => ({ ...before, [project]: d })))
      .catch((e) => live && setError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [project]);
  React.useEffect(() => {
    dialogRef.current?.focus();
    setAskContext({ query: historyQuestion(index, current), submit: true });
  }, [current, index]);
  React.useEffect(() => () => setAskContext(null), []);

  React.useEffect(() => {
    const restore = opener;
    dialogRef.current?.focus();
    const onKey = (e) => {
      if (keyBelongsElsewhere(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.metaKey) {
        e.preventDefault();
        // From the state itself, not the last render: keys pressed faster
        // than React renders would otherwise all step from the same place.
        const delta = e.key === 'ArrowLeft' ? -1 : 1;
        setCurrent((shown) => {
          const g = groupFor(PROJECTS[projectRef.current].index, id, shown);
          const i = g ? g.items.indexOf(shown) + delta : -1;
          return g && i >= 0 && i < g.items.length ? g.items[i] : shown;
        });
        return;
      }
      if (e.key !== 'Tab') return;
      const target = nextFocus(
        focusableWithin(dialogRef.current),
        document.activeElement,
        e.shiftKey,
      );
      if (target) {
        e.preventDefault();
        target.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (restore && typeof restore.focus === 'function') restore.focus();
    };
  }, []);

  const lanes = group ? group.items : [current];
  const projects = historyProjects(id);
  // Into document.body: the details panel is transformed, which would pin a
  // fixed overlay inside it to the panel instead of the window.
  return createPortal(
    <div className="fixed inset-0 z-[60] text-[13px]">
      <div
        className="absolute inset-0"
        style={{ background: 'rgba(7,7,14,0.8)', backdropFilter: 'blur(6px)' }}
        onClick={onClose}
        role="presentation"
      />
      <div
        className="absolute inset-0 p-3 md:p-8 flex items-start justify-center overflow-y-auto"
        // This layer covers the backdrop, so a click outside the card lands here.
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        role="presentation"
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-title"
          tabIndex={-1}
          className="animate-scale-in riscv-card w-full max-w-4xl"
          style={{ borderRadius: 16, boxShadow: '0 0 60px rgba(0,0,0,0.6)' }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
            style={{ borderBottom: '1px solid var(--riscv-border-2)' }}
          >
            <h2
              id="history-title"
              className="min-w-0 text-[14px] font-bold flex flex-wrap items-baseline gap-2"
            >
              {current !== id && (
                <>
                  <button
                    type="button"
                    onClick={() => setCurrent(id)}
                    className="text-[12px] font-normal underline underline-offset-2"
                    style={{ color: 'var(--riscv-text-2)' }}
                  >
                    {id}
                  </button>
                  <span style={{ color: 'var(--riscv-text-3)' }}>›</span>
                </>
              )}
              <span className="font-mono" style={{ color: 'var(--riscv-gold)' }}>
                {current}
              </span>
              <span style={{ color: 'var(--riscv-text-2)' }}>Upstream history · {P.name}</span>
            </h2>
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              {projects.length > 1 && (
                <ProjectSwitch projects={projects} project={project} onPick={setProject} />
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close history"
                className="p-1.5 rounded"
                style={{ color: 'var(--riscv-text-2)' }}
              >
                <X size={16} />
              </button>
            </div>
          </div>
          {group && <GroupNav group={group} at={at} prev={prev} next={next} onPick={setCurrent} />}
          <div className="p-5">
            {error && (
              <p style={{ color: 'var(--riscv-danger)' }}>Could not load the history: {error}</p>
            )}
            {!error && !data && <p style={{ color: 'var(--riscv-text-3)' }}>Loading…</p>}
            {data && (
              <Progression
                ids={lanes.filter((x) => data.extensions[x])}
                current={current}
                data={data}
                project={P}
                onPick={setCurrent}
              />
            )}
            {data && index[current]?.parts && (
              <BundleBody
                id={current}
                parts={index[current].parts}
                project={P}
                onPick={setCurrent}
              />
            )}
            {data && data.pending?.[current] && (
              <PendingBody p={data.pending[current]} project={P} />
            )}
            {data && data.extensions[current] && (
              <HistoryBody
                h={data.series[data.extensions[current].series]}
                landedWith={data.extensions[current].landedWith}
                experimental={data.extensions[current].experimental ?? null}
                switchNow={data.extensions[current].switch ?? null}
                project={P}
                onPick={setCurrent}
              />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Swatch({ style, cls = 'w-4 h-2 rounded', children }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i className={`inline-block ${cls}`} style={style} />
      {children}
    </span>
  );
}

/** Where a lane's path ends: released, applied, or its last posting. */
const laneEnd = (l) => l.s.release?.date ?? l.s.commit?.applied ?? l.s.lastPosted;

/*
 * The progression on one time axis, a lane per series: the whole path from
 * first patch to release (grey, a dot for each earlier attempt), the series
 * that landed from its first posting to when it was applied (gold, a tick per
 * version), applied (violet) and released (green), with dates under them.
 */
function Progression({ ids, current, data, project, onPick }) {
  const bySeries = new Map();
  for (const x of ids) {
    const key = data.extensions[x].series;
    if (!bySeries.has(key)) bySeries.set(key, []);
    bySeries.get(key).push(x);
  }
  const lanes = [...bySeries.entries()].map(([key, members]) => ({
    s: data.series[key],
    members,
    id: members.includes(current) ? current : members[0],
    label: laneLabel(members),
    // QEMU (#700): the lane's extension that arrived as an x- switch, if any.
    experimental:
      data.extensions[members.includes(current) ? current : members[0]].experimental ?? null,
  }));
  // An extension still in review: one lane, ending at its last posting.
  if (!lanes.length && data.pending?.[current])
    lanes.push({
      // Merged but not released (Zic64b in an -rc): applied, no release yet.
      s: data.pending[current].merged
        ? {
            ...data.pending[current],
            commit: {
              applied: data.pending[current].merged.applied,
              sha: data.pending[current].merged.commit,
            },
          }
        : { ...data.pending[current], pending: true },
      members: [current],
      id: current,
      label: laneLabel([current]),
    });
  if (!lanes.length) return null;
  const inReview = lanes.every((l) => l.s.pending);
  const W = 1000;
  const laneH = 60;
  const top = 26;
  const H = top + lanes.length * laneH + 4;
  const today = new Date().toISOString().slice(0, 10);
  const axis = progressionAxis(
    lanes.map((l) => l.s.firstPatch),
    lanes.map((l) =>
      l.experimental && !l.experimental.until
        ? today
        : [laneEnd(l), l.experimental?.until?.applied].filter(Boolean).sort().at(-1),
    ),
    { width: W, left: labelColumn(lanes.map((l) => l.label)) },
  );
  const { x, xt } = axis;
  const pickable = lanes.length > 1;
  return (
    <section className="mb-5">
      <h3 className={SECTION} style={{ color: 'var(--riscv-text-3)' }}>
        Progression
      </h3>
      <div
        className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] mb-2"
        style={{ color: 'var(--riscv-text-2)' }}
        aria-hidden="true"
      >
        <Swatch
          style={{ background: 'var(--riscv-text-3)', opacity: 0.55 }}
          cls="w-4 h-1.5 rounded"
        >
          Whole path, earlier attempts as dots
        </Swatch>
        <Swatch style={{ background: 'var(--riscv-gold)' }}>
          {inReview ? 'Series in review' : 'Series that landed'}, a tick per version
        </Swatch>
        {lanes.some((l) => l.s.commit) && (
          <Swatch style={{ background: 'var(--riscv-violet)' }} cls="w-1 h-3">
            Applied
          </Swatch>
        )}
        {lanes.some((l) => l.s.release) && (
          <Swatch style={{ background: 'var(--riscv-success)' }} cls="w-2 h-2 rounded-sm">
            {project.name} release
          </Swatch>
        )}
        {lanes.some((l) => l.experimental) && (
          <Swatch style={{ borderTop: '2px dashed var(--riscv-violet)' }} cls="w-5 h-0">
            {project.key === 'qemu'
              ? 'Experimental x- switch, until it became a plain one'
              : 'Experimental, until non-experimental'}
          </Swatch>
        )}
      </div>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block w-full h-auto"
          style={{ minWidth: 560 }}
          role="img"
          aria-label={lanes
            .map((l) =>
              l.s.pending
                ? `${l.members.join(', ')}: first patch ${l.s.firstPatch}, last posted ${l.s.lastPosted}, not merged`
                : `${l.members.join(', ')}: first patch ${l.s.firstPatch}, applied ${l.s.commit.applied}, ${l.s.release ? `${project.name} ${l.s.release.version}` : 'not in a release yet'}${l.experimental ? (l.experimental.until ? `, experimental until ${l.experimental.until.applied}` : ', still experimental') : ''}`,
            )
            .join('; ')}
        >
          {axis.ticks.map((k) => (
            <g key={k.t}>
              <line
                x1={xt(k.t)}
                x2={xt(k.t)}
                y1={top - 6}
                y2={H - 2}
                stroke="var(--riscv-border)"
                strokeWidth="1"
                strokeDasharray={k.major ? undefined : '2 4'}
              />
              {k.label && (
                <text
                  x={xt(k.t) + 4}
                  y={top - 10}
                  fontSize="11"
                  fill="var(--riscv-text-3)"
                  fontFamily={MONO}
                >
                  {k.label}
                </text>
              )}
            </g>
          ))}
          {lanes.map((l, i) => (
            <Lane
              key={l.id}
              lane={l}
              project={project}
              cy={top + i * laneH + 22}
              laneH={laneH}
              width={W}
              x={x}
              selected={pickable && l.members.includes(current)}
              onPick={pickable ? () => onPick(l.id) : null}
            />
          ))}
        </svg>
      </div>
    </section>
  );
}

function Lane({ lane, project, cy, laneH, width, x, selected, onPick }) {
  const s = lane.s;
  const landed = s.versions[0].date;
  // A series still in review has no applied or release mark: its path ends
  // at the last posting.
  const end = laneEnd(lane);
  const appliedAt = s.commit?.applied ?? s.lastPosted;
  const dates = placeDates([
    {
      at: x(end),
      text: month(end),
      fill: s.release
        ? 'var(--riscv-success)'
        : s.commit
          ? 'var(--riscv-violet)'
          : 'var(--riscv-gold)',
      anchor: 'middle',
    },
    ...(!s.release || !s.commit
      ? []
      : [
          {
            at: x(appliedAt),
            text: month(appliedAt),
            fill: 'var(--riscv-violet)',
            anchor: 'middle',
          },
        ]),
    {
      at: x(s.firstPatch),
      text: month(s.firstPatch),
      fill: 'var(--riscv-text-2)',
      anchor: 'start',
    },
    ...(landed !== s.firstPatch
      ? [{ at: x(landed), text: month(landed), fill: 'var(--riscv-gold)', anchor: 'middle' }]
      : []),
  ]);
  return (
    <g onClick={onPick ?? undefined} style={{ cursor: onPick ? 'pointer' : 'default' }}>
      <title>{`${lane.members.join(', ')}: ${s.title}`}</title>
      <rect
        x="0"
        y={cy - 19}
        width={width}
        height={laneH - 8}
        rx="8"
        fill={selected ? 'var(--riscv-gold-dim)' : 'transparent'}
      />
      <text
        x="12"
        y={cy + 4}
        fontSize="13"
        fontWeight="600"
        fill="var(--riscv-gold)"
        fontFamily={MONO}
      >
        {lane.label}
      </text>
      <rect
        x={x(s.firstPatch)}
        y={cy - 4}
        width={Math.max(2, x(end) - x(s.firstPatch))}
        height="8"
        rx="4"
        fill="var(--riscv-text-3)"
        opacity="0.55"
      />
      <circle cx={x(s.firstPatch)} cy={cy} r="4.5" fill="var(--riscv-text-2)">
        <title>{`First patch: ${s.firstPatch}`}</title>
      </circle>
      {s.earlier.map((e) => (
        <circle key={`${e.date}${e.title}`} cx={x(e.date)} cy={cy} r="3" fill="var(--riscv-text-3)">
          <title>{`${e.date} ${e.title} (${e.authors.join(', ')})`}</title>
        </circle>
      ))}
      <rect
        x={x(landed)}
        y={cy - 6}
        width={Math.max(4, x(appliedAt) - x(landed))}
        height="12"
        rx="4"
        fill="var(--riscv-gold)"
      >
        <title>{`${s.title}: ${landed} to ${appliedAt}${s.pending ? ', still in review' : s.release ? '' : ', not in a release yet'}`}</title>
      </rect>
      {s.versions.map((v) => (
        <rect
          key={`${v.version}${v.date}${v.author}`}
          x={x(v.date) - 0.75}
          y={cy - 6}
          width="1.5"
          height="12"
          fill="var(--riscv-bg)"
          opacity="0.85"
        >
          <title>{`${v.version} · ${v.date} · ${v.author}`}</title>
        </rect>
      ))}
      {lane.experimental && s.commit && (
        <line
          x1={x(s.commit.applied)}
          x2={x(lane.experimental.until?.applied ?? new Date().toISOString().slice(0, 10))}
          y1={cy - 15}
          y2={cy - 15}
          stroke="var(--riscv-violet)"
          strokeWidth="2"
          strokeDasharray="4 3"
        >
          <title>
            {project.key === 'qemu'
              ? lane.experimental.until
                ? `Experimental x- switch from ${s.commit.applied}, plain from ${lane.experimental.until.applied} (${lane.experimental.until.commit})`
                : `Experimental x- switch since ${s.commit.applied}`
              : lane.experimental.until
                ? `Experimental from ${s.commit.applied}, non-experimental from ${lane.experimental.until.applied} (${lane.experimental.until.commit})`
                : `Experimental since ${s.commit.applied}`}
          </title>
        </line>
      )}
      {lane.experimental?.until && (
        <rect
          x={x(lane.experimental.until.applied) - 1.5}
          y={cy - 19}
          width="3"
          height="8"
          fill="var(--riscv-violet)"
        />
      )}
      {s.commit && (
        <rect
          x={x(s.commit.applied) - 1.5}
          y={cy - 11}
          width="3"
          height="22"
          fill="var(--riscv-violet)"
        />
      )}
      {s.release && (
        <>
          <rect
            x={x(s.release.date) - 4.5}
            y={cy - 4.5}
            width="9"
            height="9"
            rx="2"
            fill="var(--riscv-success)"
          />
          <text
            x={x(s.release.date) + 9}
            y={cy + 4}
            fontSize="11"
            fill="var(--riscv-text-2)"
            fontFamily={MONO}
          >
            {s.release.version}
          </text>
        </>
      )}
      {dates.map((d) => (
        <text
          key={`${d.text}${d.fill}`}
          x={d.at}
          y={cy + 22}
          fontSize="10"
          textAnchor={d.anchor}
          fill={d.fill}
          fontFamily={MONO}
        >
          {d.text}
        </text>
      ))}
    </g>
  );
}

function Stat({ value, label }) {
  return (
    <div
      className="rounded-lg px-3 py-2 border"
      style={{ background: 'var(--riscv-surface-2)', borderColor: 'var(--riscv-border)' }}
    >
      <div className="text-[17px] font-bold tabular-nums" style={{ color: 'var(--riscv-text)' }}>
        {value}
      </div>
      <div className="text-[11px]" style={{ color: 'var(--riscv-text-3)' }}>
        {label}
      </div>
    </div>
  );
}

const DOT = {
  earlier: { borderColor: 'var(--riscv-text-3)', background: 'var(--riscv-panel)' },
  landed: { borderColor: 'var(--riscv-gold)', background: 'var(--riscv-gold)' },
  applied: { borderColor: 'var(--riscv-violet)', background: 'var(--riscv-violet)' },
  promoted: { borderColor: 'var(--riscv-violet)', background: 'var(--riscv-panel)' },
  release: {
    borderColor: 'var(--riscv-success)',
    background: 'var(--riscv-success)',
    borderRadius: 3,
  },
};

function TimelineRow({ it }) {
  return (
    <li className="relative pl-6 pb-2.5">
      <span
        className="absolute left-0.5 top-1 w-3 h-3 rounded-full border-2"
        style={DOT[it.kind]}
        aria-hidden="true"
      />
      <span
        className="font-mono text-[11px] mr-2 tabular-nums"
        style={{ color: 'var(--riscv-text-3)' }}
      >
        {it.date}
      </span>
      {it.href ? (
        <a
          href={it.href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono font-semibold underline underline-offset-2"
          style={{ color: 'var(--riscv-text)' }}
        >
          {it.text}
        </a>
      ) : (
        <span
          className={it.kind === 'earlier' ? '' : 'font-semibold'}
          style={{ color: it.kind === 'earlier' ? 'var(--riscv-text-2)' : 'var(--riscv-text)' }}
        >
          {it.text}
        </span>
      )}
      {it.sub && (
        <span className="text-[12px]" style={{ color: 'var(--riscv-text-3)' }}>
          {' '}
          · {it.sub}
        </span>
      )}
    </li>
  );
}

function Timeline({ h, project, experimental = null }) {
  const [all, setAll] = React.useState(false);
  const items = timelineItems(h, { project: project.name, experimental });
  const landed = items.filter((i) => i.kind === 'landed');
  const hide = !all && landed.length > 8 ? new Set(landed.slice(3, -3)) : new Set();
  const rows = [];
  let shownToggle = false;
  let shownHeader = false;
  items.forEach((it, i) => {
    if (it.kind === 'landed' && !shownHeader) {
      shownHeader = true;
      if (i > 0)
        rows.push(
          <li
            key="hdr"
            className="text-[11px] -mt-1 mb-2 pl-6"
            style={{ color: 'var(--riscv-text-3)' }}
          >
            {h.commit
              ? 'The series that landed'
              : h.merged
                ? 'The series that was merged'
                : 'The series in review'}
            : {h.title}
          </li>,
        );
    }
    if (hide.has(it)) {
      if (!shownToggle) {
        shownToggle = true;
        rows.push(
          <li key="more" className="pl-6 mb-2">
            <button
              type="button"
              onClick={() => setAll(true)}
              className="text-[12px] px-2 py-0.5 rounded border border-dashed"
              style={{ color: 'var(--riscv-text-2)', borderColor: 'var(--riscv-border-2)' }}
            >
              Show {hide.size} more versions
            </button>
          </li>,
        );
      }
      return;
    }
    rows.push(<TimelineRow key={`${it.kind}-${it.date}-${it.text}-${i}`} it={it} />);
  });
  return (
    <ol className="relative list-none m-0 p-0">
      <span
        className="absolute left-[7px] top-1.5 bottom-1.5 w-0.5"
        style={{ background: 'var(--riscv-border-2)' }}
        aria-hidden="true"
      />
      {rows}
    </ol>
  );
}

function People({ p, committer }) {
  const rows = [
    ['Author', [p.author]],
    ['Co-developed', p.coDevelopedBy],
    ['Series by', p.seriesAuthors.filter((a) => a !== p.author)],
    ['Reviewed', p.reviewedBy],
    ['Acked', p.ackedBy],
    ['Tested', p.testedBy],
    ['Applied by', committer ? [committer] : []],
  ].filter(([, list]) => list && list.length);
  return (
    <dl className="grid gap-1.5 m-0">
      {rows.map(([label, list]) => (
        <div
          key={label}
          className="grid gap-2"
          style={{ gridTemplateColumns: '96px minmax(0,1fr)' }}
        >
          <dt
            className="text-[10px] uppercase tracking-wider pt-1"
            style={{ color: 'var(--riscv-text-3)' }}
          >
            {label}
          </dt>
          <dd className="m-0 flex flex-wrap gap-1">
            {list.map((name) => (
              <span
                key={name}
                className="text-[12px] px-2 rounded-full border"
                style={{ borderColor: 'var(--riscv-border-2)', color: 'var(--riscv-text)' }}
              >
                {name}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Citations({ list, byN }) {
  return (
    <sup>
      {list.split(',').map((n, i) => {
        const s = byN.get(Number(n.trim()));
        return (
          <React.Fragment key={n}>
            {i ? ',' : ''}
            {s ? (
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                title={`${s.date} · ${s.from}`}
                className="font-mono"
                style={{ color: 'var(--riscv-violet)' }}
              >
                {n.trim()}
              </a>
            ) : (
              n.trim()
            )}
          </React.Fragment>
        );
      })}
    </sup>
  );
}

/** The summary text with [n] citations turned into links to the messages. */
function Summary({ ai, review }) {
  if (!ai)
    return (
      <p className="m-0 text-[12px]" style={{ color: 'var(--riscv-text-3)' }}>
        No summary of the review discussion yet; each version in the timeline links to its thread.
      </p>
    );
  const byN = new Map(ai.sources.map((s) => [s.n, s]));
  const parts = [];
  const re = /\[([\d,\s]+)\]|`([^`]+)`/g;
  let last = 0;
  let m;
  while ((m = re.exec(ai.summary))) {
    if (m.index > last) parts.push(ai.summary.slice(last, m.index));
    parts.push(
      m[2] ? (
        <code
          key={`c${m.index}`}
          className="font-mono text-[12px] px-1 rounded"
          style={{ background: 'var(--riscv-surface-2)' }}
        >
          {m[2]}
        </code>
      ) : (
        <Citations key={`s${m.index}`} list={m[1]} byN={byN} />
      ),
    );
    last = re.lastIndex;
  }
  parts.push(ai.summary.slice(last));
  return (
    <div
      className="rounded-xl border p-4"
      style={{ borderColor: 'var(--riscv-violet)', background: 'var(--riscv-violet-dim)' }}
    >
      <div
        className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] mb-2"
        style={{ color: 'var(--riscv-text-2)' }}
      >
        <span
          className="font-bold uppercase tracking-wider px-1.5 rounded border"
          style={{ color: 'var(--riscv-violet)', borderColor: 'var(--riscv-violet)' }}
        >
          AI summary
        </span>
        <span>
          Review discussion, {review.replies} replies from {review.people} people · {ai.generated}
        </span>
      </div>
      <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--riscv-text)' }}>
        {parts}
      </p>
      <details className="mt-2 text-[12px]" style={{ color: 'var(--riscv-text-3)' }}>
        <summary className="cursor-pointer">{byN.size} cited messages</summary>
        <ol className="list-none p-0 mt-1.5 grid gap-0.5">
          {ai.sources.map((s) => (
            <li key={s.n}>
              [{s.n}] {s.date} · {s.from} ·{' '}
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
                style={{ color: 'var(--riscv-text-2)' }}
              >
                lore
              </a>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

function PickButton({ id, onPick }) {
  return (
    <button
      type="button"
      onClick={() => onPick(id)}
      className="font-mono text-[12px] px-2 py-0.5 rounded border hover:underline"
      style={{ color: 'var(--riscv-gold)', borderColor: 'var(--riscv-border-2)' }}
    >
      {id}
    </button>
  );
}

function BundlePart({ p, project, onPick }) {
  const h = project.index[p];
  const known = h && !h.listed && !h.parts;
  return (
    <div
      className="grid gap-x-4 gap-y-1 items-center rounded-lg border px-3 py-2"
      style={{
        gridTemplateColumns: 'minmax(64px, auto) minmax(0, 1fr) auto',
        borderColor: 'var(--riscv-border)',
        background: 'var(--riscv-surface-2)',
      }}
    >
      <span className="font-mono font-semibold" style={{ color: 'var(--riscv-gold)' }}>
        {p}
      </span>
      <span style={{ color: 'var(--riscv-text-2)' }}>
        {known
          ? `${project.name} ${h.release} · first patch ${month(h.firstPatch)} · ${plural(h.versions, 'version')} · ${h.replies} review replies${h.landedWith.length ? ` · landed with ${h.landedWith.join(', ')}` : ''}`
          : 'No history collected yet'}
      </span>
      {known ? (
        <button
          type="button"
          onClick={() => onPick(p)}
          className="font-semibold underline underline-offset-2 text-[12px]"
          style={{ color: 'var(--riscv-violet)' }}
        >
          View history
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

/** A bundle has no history of its own: each part's, side by side. */
function BundleBody({ id, parts, project, onPick }) {
  const complete = bundleRelease(project.index, parts);
  return (
    <div className="grid gap-4">
      <p className="m-0" style={{ color: 'var(--riscv-text-2)' }}>
        {project.name} has no entry for {id} itself. It detects {id} through its parts, so {id} is
        available once all of them are{complete ? `: ${project.name} ${complete}` : ''}.
      </p>
      <div className="grid gap-2">
        {parts.map((p) => (
          <BundlePart key={p} p={p} project={project} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

function archiveLabel(series, project) {
  const source = archiveOf(series, project.list);
  return source === 'Phabricator' || source === 'GitHub' ? source : `the ${source} archive`;
}

/** An extension the project does not support yet: the series in review for it. */
function PendingBody({ p, project }) {
  const { name } = project;
  return (
    <div className="grid gap-5">
      <p
        className="m-0 rounded-lg border px-3 py-2"
        style={{
          color: 'var(--riscv-text)',
          borderColor: 'var(--riscv-gold)',
          background: 'var(--riscv-gold-dim)',
        }}
      >
        {p.merged
          ? `Merged on ${p.merged.applied} (${p.merged.commit}), not in ${name === 'LLVM' ? 'an' : 'a'} ${name} release yet.`
          : dormant(p.lastPosted)
            ? `Not in ${name} yet. This series was posted for it and not merged; nothing has been posted since ${p.lastPosted}.`
            : `Not in ${name} yet. This series is working towards it and has not been merged; the last version was posted ${p.lastPosted}.`}
      </p>
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}
      >
        <Stat value={month(p.lastPosted)} label="last posted" />
        <Stat value={span(p.firstPatch, p.lastPosted)} label="first patch to last posting" />
        <Stat value={p.versions.length} label="versions found" />
        <Stat value={p.review.replies} label={`review replies, ${p.review.people} people`} />
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="min-w-0">
          <h3 className={SECTION} style={{ color: 'var(--riscv-text-3)' }}>
            Timeline
          </h3>
          <Timeline h={p} project={project} />
        </section>
        <section className="min-w-0 grid gap-5 content-start">
          <div>
            <h3 className={SECTION} style={{ color: 'var(--riscv-text-3)' }}>
              People
            </h3>
            <People
              p={{
                author: p.authors[0],
                coDevelopedBy: [],
                seriesAuthors: p.authors,
                reviewedBy: [],
                ackedBy: [],
                testedBy: [],
              }}
              committer={null}
            />
          </div>
          {project.summaries && <Summary ai={p.ai} review={p.review} />}
        </section>
      </div>
      <p className="m-0 text-[11px]" style={{ color: 'var(--riscv-text-3)' }}>
        Versions and people come from {archiveLabel(p, project)}.
        {project.summaries &&
          ' The summary is written by an AI model from the review messages; each number links to the message it rests on.'}
      </p>
    </div>
  );
}

function HistoryBody({ h, landedWith, experimental, switchNow = null, project, onPick }) {
  return (
    <div className="grid gap-5">
      {landedWith.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" style={{ color: 'var(--riscv-text-2)' }}>
          <span>Landed in the same commit as</span>
          {landedWith.map((x) => (
            <PickButton key={x} id={x} onPick={onPick} />
          ))}
          <span className="text-[12px]" style={{ color: 'var(--riscv-text-3)' }}>
            They share this history.
          </span>
        </div>
      )}
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}
      >
        {statCards({
          h,
          project: project.name,
          list: project.list,
          experimental,
          switchNow,
          today: new Date().toISOString().slice(0, 10),
        }).map((c) => (
          <Stat
            key={c.label}
            value={c.value}
            label={
              c.code ? (
                <>
                  {c.label}{' '}
                  <code
                    className="font-mono text-[11px] px-1 rounded whitespace-nowrap"
                    style={{ background: 'var(--riscv-surface)', color: 'var(--riscv-text)' }}
                  >
                    {c.code}
                  </code>
                </>
              ) : (
                c.label
              )
            }
          />
        ))}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="min-w-0">
          <h3 className={SECTION} style={{ color: 'var(--riscv-text-3)' }}>
            Timeline
          </h3>
          <Timeline h={h} project={project} experimental={experimental} />
        </section>
        <section className="min-w-0 grid gap-5 content-start">
          <div>
            <h3 className={SECTION} style={{ color: 'var(--riscv-text-3)' }}>
              People
            </h3>
            <People p={h.people} committer={h.commit.committer} />
          </div>
          {project.summaries && <Summary ai={h.ai} review={h.review} />}
        </section>
      </div>
      <p className="m-0 text-[11px]" style={{ color: 'var(--riscv-text-3)' }}>
        Dates, people and counts come from git and {archiveLabel(h, project)}.
        {project.summaries &&
          ' The summary is written by an AI model from the review messages; each number links to the message it rests on.'}
      </p>
    </div>
  );
}

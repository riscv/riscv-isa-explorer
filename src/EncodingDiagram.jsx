/**
 * EncodingDiagram — one instruction encoding, drawn bit by bit: 32 bits, or 16
 * for a compressed instruction (encodingLayout.js decides which).
 *
 * Moved out of risc_v_visualizer.jsx when the comparison view became a second
 * consumer. It was always self-contained: React and four lucide icons, with its
 * field helpers declared in its own body.
 *
 * `diffMask` is how comparison marks the bits that differ between the
 * instructions on screen. It is optional, and without it this renders exactly
 * as it did as a private component.
 */
import React from 'react';
import { ArrowRight, Binary, ChevronLeft, ChevronRight } from 'lucide-react';
import { encodingLayout } from './encodingLayout.js';

export default function EncodingDiagram({ encoding, diffMask }) {
  const scrollRef = React.useRef(null);
  const rafRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const [scrollState, setScrollState] = React.useState({
    scrollLeft: 0,
    scrollWidth: 0,
    clientWidth: 0,
  });

  const layout = encodingLayout(encoding);
  if (!layout) {
    return (
      <div
        className="font-mono text-[12px] bg-(--riscv-surface-2) border border-(--riscv-border-2) rounded-sm px-2 py-1 break-all"
        style={{ color: 'var(--riscv-text-2)' }}
      >
        {encoding}
      </div>
    );
  }
  const { width, offset, bits, fields, legend } = layout;
  const last = width - 1;

  const updateScrollState = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollState((prev) => {
      const next = {
        scrollLeft: el.scrollLeft,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
      if (
        prev.scrollLeft === next.scrollLeft &&
        prev.scrollWidth === next.scrollWidth &&
        prev.clientWidth === next.clientWidth
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;
    if (!el) return;

    const onScroll = () => {
      if (rafRef.current) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        updateScrollState();
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });

    const onResize = () => updateScrollState();
    window.addEventListener('resize', onResize);

    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [updateScrollState, bits]);

  const maxScrollLeft = Math.max(0, scrollState.scrollWidth - scrollState.clientWidth);
  const canScroll = maxScrollLeft > 0;
  const atLeft = scrollState.scrollLeft <= 0;
  const atRight = scrollState.scrollLeft >= maxScrollLeft - 1;
  const scrollProgress = canScroll ? scrollState.scrollLeft / maxScrollLeft : 0;
  const thumbRatio = canScroll ? Math.min(1, scrollState.clientWidth / scrollState.scrollWidth) : 1;
  const thumbLeftPct = (1 - thumbRatio) * scrollProgress * 100;
  const thumbWidthPct = thumbRatio * 100;

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <div
          className="flex items-center gap-2 text-[11px] uppercase tracking-wider font-semibold"
          style={{ color: 'var(--riscv-text-3)' }}
        >
          <Binary size={11} />
          <span>Bit Fields</span>
          {canScroll && (
            <span
              className="inline-flex items-center gap-1 normal-case tracking-normal"
              style={{ color: 'var(--riscv-gold)' }}
            >
              scroll <ArrowRight size={11} />
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            className="riscv-btn p-1 disabled:opacity-30"
            onClick={() => scrollRef.current?.scrollBy({ left: -220, behavior: 'smooth' })}
            disabled={!canScroll || atLeft}
            data-tooltip="Scroll left"
            aria-label="Scroll left"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            className="riscv-btn p-1 disabled:opacity-30"
            onClick={() => scrollRef.current?.scrollBy({ left: 220, behavior: 'smooth' })}
            disabled={!canScroll || atRight}
            data-tooltip="Scroll right"
            aria-label="Scroll right"
          >
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="overflow-x-auto">
        <div className="block w-full">
          {/* Bit cells */}
          {/* All 32 bits share the available width rather than each taking a
              fixed 20px. At 20px the row was 640px wide, which does not fit the
              detail panel, so reading an encoding meant scrolling a 32-cell
              strip through a window a dozen cells wide — the one view where
              seeing the whole word at once is the entire point.
              minmax(0,1fr) lets the cells shrink; the min-width below keeps
              them legible, and the scroller survives underneath it for
              viewports narrower than that floor. */}
          <div
            className="riscv-bit-row grid w-full rounded-md border border-(--riscv-border-2) overflow-hidden"
            style={{ gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }}
          >
            {bits.split('').map((bit, i) => {
              const isVar = bit === '-';
              const isGroupEnd = (i + 1) % 4 === 0 && i !== last;
              const value = isVar ? 'x' : bit;
              const fieldCls = isVar ? 'enc-var' : fields[i].cls;
              const fieldName = fields[i].name;
              const isDiff = Array.isArray(diffMask) && diffMask[i + offset] === true;
              return (
                <div
                  key={`${i}-${bit}`}
                  data-diff={isDiff ? '1' : undefined}
                  className={[
                    'riscv-bit-cell h-7 flex items-center justify-center font-mono font-medium border-r',
                    fieldCls,
                    i === last ? 'border-r-0' : isGroupEnd ? 'border-r-2' : '',
                    isDiff ? 'riscv-bit-diff' : '',
                  ].join(' ')}
                  /* Native title, not the site's data-tooltip. The custom
                     tooltip is a ::after pseudo-element, so it is a descendant
                     of whatever clips it — and this diagram renders inside the
                     Selected Details panel and the comparison dialog, both
                     overflow-hidden. Roughly nine of the thirty-two cells sit
                     within a tooltip's width of an edge, so their labels were
                     cut off, including the funct7 bits where "which field is
                     this" is most often the question. A title renders in
                     browser chrome and cannot be clipped. */
                  title={
                    isDiff
                      ? `bit[${last - i}] — ${fieldName} — differs`
                      : `bit[${last - i}] — ${fieldName}`
                  }
                >
                  {value}
                </div>
              );
            })}
          </div>

          {/* Bit number labels */}
          <div
            className="mt-1 flex justify-between text-[10px] font-mono px-0.5"
            style={{ color: 'var(--riscv-text-3)' }}
          >
            <span>{last}</span>
            <span>0</span>
          </div>

          {/* Field legend row */}
          <div className="mt-2 flex gap-1.5 flex-wrap">
            {legend.map(({ name, cls }) => (
              <span
                key={name}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-bold border ${cls}`}
              >
                {name}
              </span>
            ))}
          </div>
        </div>
      </div>

      {canScroll && (
        <div
          className="mt-2 h-1.5 rounded-full relative cursor-pointer"
          style={{ background: 'var(--riscv-border)', border: '1px solid var(--riscv-border-2)' }}
          onClick={(e) => {
            const el = scrollRef.current;
            if (!el) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const x = Math.min(Math.max(0, e.clientX - rect.left), rect.width);
            const next = (x / rect.width) * maxScrollLeft;
            el.scrollTo({ left: next, behavior: 'smooth' });
          }}
          role="presentation"
          data-tooltip="Click to scroll"
        >
          <div
            className="absolute top-0 bottom-0 rounded-full cursor-grab active:cursor-grabbing"
            style={{
              left: `${thumbLeftPct}%`,
              width: `${thumbWidthPct}%`,
              background: 'var(--riscv-gold)',
              opacity: 0.5,
            }}
            onPointerDown={(e) => {
              const el = scrollRef.current;
              if (!el) return;
              e.stopPropagation();
              const track = e.currentTarget.parentElement;
              if (!track) return;
              const trackRect = track.getBoundingClientRect();
              dragRef.current = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startScrollLeft: el.scrollLeft,
                trackWidth: trackRect.width,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const el = scrollRef.current;
              const drag = dragRef.current;
              if (!el || !drag || drag.pointerId !== e.pointerId) return;
              const dx = e.clientX - drag.startX;
              const delta = (dx / drag.trackWidth) * maxScrollLeft;
              el.scrollLeft = Math.min(maxScrollLeft, Math.max(0, drag.startScrollLeft + delta));
            }}
            onPointerUp={(e) => {
              const drag = dragRef.current;
              if (!drag || drag.pointerId !== e.pointerId) return;
              dragRef.current = null;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // no-op
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

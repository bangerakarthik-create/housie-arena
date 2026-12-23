import { useMemo } from 'react';
import type { TicketGrid } from '@housie/shared';
import { Check } from 'lucide-react';
import { cx } from '../lib/format';

interface Props {
  grid: TicketGrid;
  marks: number[];
  called: ReadonlySet<number>;
  onToggle?: (number: number, marked: boolean) => void;
  compact?: boolean;
  showLegend?: boolean;
  title?: string;
  subtitle?: string;
}

export function TicketCard({
  grid,
  marks,
  called,
  onToggle,
  compact = false,
  showLegend = true,
  title = 'Your ticket',
  subtitle,
}: Props) {
  const markedSet = useMemo(() => new Set(marks), [marks]);
  const interactive = Boolean(onToggle);
  const markedCount = marks.length;

  return (
    <div className={cx('card', compact ? 'p-2.5 sm:p-3' : 'p-3 sm:p-5')}>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h3 className={cx('font-bold text-ink', compact ? 'text-sm' : 'text-base')}>{title}</h3>
          {subtitle && <p className="text-xs text-ink-soft">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          <span className="pill bg-pine-50 text-pine-700">
            <Check className="h-3 w-3" /> {markedCount} / 15 marked
          </span>
        </div>
      </div>

      <div className={cx('rounded-xl border border-line bg-paper/70', compact ? 'p-1.5' : 'p-2 sm:p-3')}>
        <div className={cx('grid grid-cols-9', compact ? 'gap-1' : 'gap-1 sm:gap-1.5')}>
          {grid.map((row, r) =>
            row.map((cell, c) => {
              if (cell === null || cell === undefined) {
                return <div key={`${r}-${c}`} className="ticket-cell ticket-cell-empty" aria-hidden="true" />;
              }
              const isMarked = markedSet.has(cell);
              const isCalled = called.has(cell);
              const stateClass = isMarked
                ? 'ticket-cell-marked'
                : isCalled && interactive
                  ? 'ticket-cell-called'
                  : 'ticket-cell-idle';
              if (!interactive) {
                return (
                  <div
                    key={`${r}-${c}`}
                    className={cx('ticket-cell', stateClass, 'cursor-default active:scale-100')}
                    aria-label={`${cell}${isMarked ? ', marked' : isCalled ? ', called' : ''}`}
                  >
                    {cell}
                  </div>
                );
              }
              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  className={cx('ticket-cell', stateClass, !isCalled && 'cursor-default')}
                  onClick={() => {
                    if (isCalled) onToggle?.(cell, !isMarked);
                  }}
                  aria-pressed={isMarked}
                  aria-label={
                    isCalled
                      ? `${cell}, ${isMarked ? 'marked. Tap to unmark' : 'called. Tap to mark'}`
                      : `${cell}, not called yet`
                  }
                >
                  {cell}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {showLegend && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] font-semibold text-ink-soft">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-line bg-white" /> Not called
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-gold-400 bg-gold-100" /> Called — tap to mark
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded bg-pine-600" /> Marked — tap to undo
          </span>
        </div>
      )}
    </div>
  );
}

import type { CalledNumberView } from '@housie/shared';
import { cx } from '../lib/format';

interface Props {
  called: CalledNumberView[];
  className?: string;
}

export function NumberBoard({ called, className }: Props) {
  const calledSet = new Set(called.map((c) => c.number));
  const latest = called.length > 0 ? called[called.length - 1].number : null;
  const numbers = Array.from({ length: 90 }, (_, i) => i + 1);
  return (
    <div className={cx('card p-3 sm:p-4', className)}>
      <div className="mb-3 flex items-center justify-between px-1">
        <h3 className="text-sm font-bold text-ink">Number board</h3>
        <span className="text-xs font-semibold text-ink-soft">{called.length} / 90</span>
      </div>
      <div className="grid grid-cols-10 gap-1 sm:gap-1.5" role="list" aria-label="Called numbers board">
        {numbers.map((n) => {
          const isCalled = calledSet.has(n);
          const isLatest = n === latest;
          return (
            <div
              key={n}
              role="listitem"
              aria-label={isCalled ? `${n}, called${isLatest ? ', latest' : ''}` : `${n}, not called`}
              className={cx(
                'flex aspect-square items-center justify-center rounded-md text-[11px] font-bold tabular-nums transition-colors sm:rounded-lg sm:text-sm',
                isLatest
                  ? 'bg-gold-400 text-ink ring-2 ring-gold-200'
                  : isCalled
                    ? 'bg-pine-600 text-cream'
                    : 'border border-line/80 bg-white/60 text-ink-soft/70',
              )}
            >
              {n}
            </div>
          );
        })}
      </div>
    </div>
  );
}

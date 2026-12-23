import type { CalledNumberView, RoundStatus } from '@housie/shared';
import { Radio } from 'lucide-react';
import { cx } from '../lib/format';

interface Props {
  called: CalledNumberView | null;
  calledCount: number;
  status: RoundStatus;
  recent?: CalledNumberView[];
}

export function CurrentNumberBall({ called, size = 'lg' }: { called: CalledNumberView | null; size?: 'lg' | 'sm' }) {
  const big = size === 'lg';
  return (
    <div
      className={cx(
        'relative flex items-center justify-center rounded-full font-display font-semibold tabular-nums',
        big ? 'h-28 w-28 text-5xl sm:h-32 sm:w-32 sm:text-6xl' : 'h-14 w-14 text-2xl',
        called ? 'bg-pine-600 text-cream shadow-[0_10px_30px_-10px_rgba(14,107,92,0.65)]' : 'bg-ink/10 text-ink-soft',
      )}
    >
      {called ? (
        <span key={called.sequence} className="animate-pop">
          {called.number}
        </span>
      ) : (
        <span className={big ? 'text-3xl' : 'text-base'}>—</span>
      )}
      {big && called && (
        <span className="absolute -bottom-2 rounded-full bg-gold-400 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-ink shadow-sm">
          #{called.sequence}
        </span>
      )}
    </div>
  );
}

export function CurrentNumber({ called, calledCount, status, recent = [] }: Props) {
  return (
    <div className="card relative overflow-hidden p-5">
      <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-pine-100/60 blur-2xl" />
      <div className="relative flex items-center justify-between gap-2">
        <span className="eyebrow">Current number</span>
        <span
          className={cx(
            'pill',
            status === 'ACTIVE'
              ? 'bg-pine-100 text-pine-700'
              : status === 'PAUSED'
                ? 'bg-gold-100 text-gold-700'
                : 'bg-ink/10 text-ink-soft',
          )}
        >
          <Radio className="h-3 w-3" />
          {status === 'ACTIVE' ? 'Live' : status === 'PAUSED' ? 'Paused' : status === 'EXHAUSTED' ? 'All called' : 'Ended'}
        </span>
      </div>
      <div className="relative mt-5 flex items-center gap-5">
        <CurrentNumberBall called={called} />
        <div className="min-w-0">
          <p className="font-display text-2xl font-semibold leading-tight text-ink">
            {called ? `Number ${called.number}` : 'Waiting…'}
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            {calledCount} of 90 called
          </p>
          {recent.length > 0 && (
            <div className="mt-3 flex items-center gap-1.5">
              {recent.map((c) => (
                <span
                  key={c.sequence}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-line bg-white text-xs font-bold tabular-nums text-ink-soft"
                  title={`Announcement #${c.sequence}`}
                >
                  {c.number}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="relative mt-5 h-1.5 w-full overflow-hidden rounded-full bg-pine-900/10">
        <div
          className="h-full rounded-full bg-pine-500 transition-[width] duration-500"
          style={{ width: `${Math.min(100, (calledCount / 90) * 100)}%` }}
        />
      </div>
    </div>
  );
}

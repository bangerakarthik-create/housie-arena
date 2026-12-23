import type { CalledNumberView } from '@housie/shared';
import type { ReactNode } from 'react';

export function StatCard({
  icon,
  label,
  value,
  hint,
}: {
  icon?: ReactNode;
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className="card-flat flex items-center gap-3 bg-white/70 px-4 py-3.5">
      {icon && (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-pine-50 text-pine-600">
          {icon}
        </span>
      )}
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink-soft">{label}</p>
        <p className="mt-0.5 font-display text-2xl font-semibold leading-none text-ink">{value}</p>
        {hint && <p className="mt-1 truncate text-[11px] text-ink-soft">{hint}</p>}
      </div>
    </div>
  );
}

export function NumberSequence({ called, dense = false }: { called: CalledNumberView[]; dense?: boolean }) {
  if (called.length === 0) {
    return <p className="text-sm text-ink-soft">No numbers were called in this round.</p>;
  }
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="Called numbers in announcement order">
      {called.map((c, i) => (
        <li
          key={c.sequence}
          className={`flex items-center justify-center rounded-full font-bold tabular-nums ${
            dense ? 'h-7 min-w-7 px-1.5 text-[11px]' : 'h-8 min-w-8 px-2 text-xs'
          } ${i === called.length - 1 ? 'bg-gold-400 text-ink' : 'bg-pine-600 text-cream'}`}
          title={`Announcement #${c.sequence}`}
        >
          {c.number}
        </li>
      ))}
    </ol>
  );
}

export function WinnerList({
  winners,
  emptyText = 'No prizes were awarded.',
  highlightPlayerId,
}: {
  winners: Array<{
    prizeId: string;
    prizeName: string;
    prizeType?: string;
    winner: { playerId: string; nickname: string; label: string; completedAtSeq: number };
  }>;
  emptyText?: string;
  highlightPlayerId?: string;
}) {
  if (winners.length === 0) {
    return <p className="text-sm text-ink-soft">{emptyText}</p>;
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {winners.map((w) => (
        <li
          key={`${w.prizeId}-${w.winner.playerId}`}
          className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${
            highlightPlayerId && w.winner.playerId === highlightPlayerId
              ? 'border-gold-300 bg-gold-50'
              : 'border-line bg-white/70'
          }`}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold-100 font-display text-sm font-bold text-gold-700">
            {w.winner.nickname.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-ink">{w.winner.nickname}</p>
            <p className="truncate text-xs font-semibold text-gold-700">{w.prizeName}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wider text-ink-soft">Announcement</p>
            <p className="text-sm font-bold tabular-nums text-ink">#{w.winner.completedAtSeq}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

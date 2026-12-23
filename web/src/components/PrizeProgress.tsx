import { useState } from 'react';
import type { PrizeView, RoundView, TicketView } from '@housie/shared';
import { Crown, Hand, Medal, Sparkles, Star, Trophy } from 'lucide-react';
import { getClaimHint } from '../lib/hints';
import { cx } from '../lib/format';

const prizeIcons: Record<string, typeof Trophy> = {
  EARLY_FIVE: Sparkles,
  TOP_LINE: Medal,
  MIDDLE_LINE: Medal,
  BOTTOM_LINE: Medal,
  FOUR_CORNERS: Star,
  FULL_HOUSE: Crown,
  SECOND_FULL_HOUSE: Trophy,
};

interface Props {
  round: RoundView;
  ticket: TicketView | null;
  selfId: string;
  onClaim: (type: PrizeView['type']) => Promise<boolean> | void;
  compact?: boolean;
}

export function PrizeProgress({ round, ticket, selfId, onClaim, compact = false }: Props) {
  const [claiming, setClaiming] = useState<string | null>(null);
  const [floatId, setFloatId] = useState<string | null>(null);
  const prizes = round.prizes.filter((p) => p.enabled);
  const claimable = prizes.filter((p) => getClaimHint(p, ticket?.grid ?? null, round.calledNumbers, round.prizes, selfId).ready);
  const myWins = prizes.filter((p) => p.winners.some((w) => w.playerId === selfId));

  const claim = async (prize: PrizeView) => {
    if (claiming) return;
    setClaiming(prize.id);
    try {
      await onClaim(prize.type);
      setFloatId(prize.id);
      setTimeout(() => setFloatId((id) => (id === prize.id ? null : id)), 600);
    } finally {
      setClaiming(null);
    }
  };

  return (
    <div className={cx('card', compact ? 'p-3' : 'p-4 sm:p-5')}>
      <div className="mb-3 flex items-center justify-between gap-2 px-0.5">
        <div>
          <h3 className="text-sm font-bold text-ink">Prizes</h3>
          <p className="text-xs text-ink-soft">
            {myWins.length > 0 ? `You have won ${myWins.length} prize${myWins.length > 1 ? 's' : ''}` : 'Claim as soon as you complete a prize'}
          </p>
        </div>
        {claimable.length > 0 && (
          <span className="pill animate-pulse bg-gold-100 text-gold-700">
            <Hand className="h-3 w-3" /> {claimable.length} ready
          </span>
        )}
      </div>

      <ul className="space-y-2">
        {prizes.map((prize) => {
          const hint = getClaimHint(prize, ticket?.grid ?? null, round.calledNumbers, round.prizes, selfId);
          const Icon = prizeIcons[prize.type] ?? Trophy;
          const pct = hint.total > 0 ? Math.round((hint.progress / hint.total) * 100) : 0;
          const winnerNames = prize.winners.map((w) => w.nickname).join(', ');
          const claimableNow = hint.ready && round.status !== 'COMPLETED';
          return (
            <li
              key={prize.id}
              className={cx(
                'rounded-xl border px-3 py-2.5 transition-colors',
                hint.won
                  ? 'border-gold-300 bg-gold-50'
                  : claimableNow
                    ? 'border-pine-200 bg-pine-50/70'
                    : 'border-line bg-white/60',
              )}
            >
              <div className="flex items-center gap-3">
                <span
                  className={cx(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                    hint.won ? 'bg-gold-200 text-gold-700' : 'bg-pine-50 text-pine-600',
                  )}
                >
                  <Icon className="h-4.5 w-4.5 h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-ink">{prize.name}</p>
                    {prize.mandatory && (
                      <span className="rounded bg-ink/5 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-ink-soft">
                        Must win
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-ink-soft">
                    {hint.won ? (
                      <span className="font-semibold text-gold-700">You won this prize 🎉</span>
                    ) : winnerNames ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-gold-700">
                        <Trophy className="h-3 w-3" /> {winnerNames}
                      </span>
                    ) : (
                      hint.note ?? `${hint.progress}/${hint.total}`
                    )}
                  </p>
                </div>
                {claimableNow ? (
                  <button
                    type="button"
                    onClick={() => void claim(prize)}
                    disabled={claiming !== null}
                    className={cx(
                      'btn btn-gold btn-sm shrink-0 animate-pop',
                      floatId === prize.id && 'ring-2 ring-gold-300',
                    )}
                    aria-label={`Claim ${prize.name}`}
                  >
                    <Hand className="h-3.5 w-3.5" />
                    {claiming === prize.id ? 'Claiming…' : 'Claim'}
                  </button>
                ) : hint.won ? (
                  <span className="pill shrink-0 bg-gold-200 text-gold-800">Won</span>
                ) : (
                  <div className="hidden w-16 shrink-0 sm:block" aria-hidden="true">
                    <div className="h-1.5 overflow-hidden rounded-full bg-ink/10">
                      <div
                        className="h-full rounded-full bg-pine-400 transition-[width] duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="mt-1 text-right text-[10px] font-bold tabular-nums text-ink-soft">
                      {hint.progress}/{hint.total}
                    </p>
                  </div>
                )}
              </div>
            </li>
          );
        })}
        {prizes.length === 0 && (
          <li className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-ink-soft">
            No prizes are enabled for this round.
          </li>
        )}
      </ul>
    </div>
  );
}

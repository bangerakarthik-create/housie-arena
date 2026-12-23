import { useState, type ReactNode } from 'react';
import type { ExportedRound, FinalResults } from '@housie/shared';
import {
  ChevronDown,
  Clock,
  Download,
  FileJson,
  Hash,
  ListOrdered,
  Medal,
  Trophy,
  Users,
} from 'lucide-react';
import { formatDateTime, formatDuration, cx } from '../lib/format';
import { NumberSequence, StatCard, WinnerList } from './SummaryCards';
import { Spinner } from './StatusPill';

interface Props {
  results: FinalResults;
  code: string;
  selfPlayerId?: string;
  title?: string;
  subtitle?: string;
  onDownloadFull?: () => void | Promise<void>;
  onDownloadSummary?: () => void | Promise<void>;
  downloading?: boolean;
  roundDetails?: ExportedRound[];
  footer?: ReactNode;
}

export function FinalResultsView({
  results,
  code,
  selfPlayerId,
  title = 'Final results',
  subtitle,
  onDownloadFull,
  onDownloadSummary,
  downloading = false,
  roundDetails,
  footer,
}: Props) {
  const [openRound, setOpenRound] = useState<number | null>(results.rounds[0]?.roundNumber ?? null);
  const totalWinners = results.rounds.reduce((sum, r) => sum + r.winners.length, 0);
  const ranked = [...results.playerStats].sort(
    (a, b) => b.prizesWon - a.prizesWon || b.roundsPlayed - a.roundsPlayed || a.nickname.localeCompare(b.nickname),
  );

  return (
    <div className="space-y-4">
      <section className="card relative overflow-hidden p-5 sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-gold-100/70 blur-3xl" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="pill bg-ink text-cream">Game complete</span>
              <span className="pill bg-white text-ink ring-1 ring-line">Room {code}</span>
              <span className="pill bg-ink/5 text-ink-soft">{formatDateTime(results.endedAt ?? results.startedAt)}</span>
            </div>
            <h1 className="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">{title}</h1>
            <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink-soft">
              {subtitle ?? 'Every round, winner and number is recorded. Download the full match record as JSON any time.'}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {onDownloadFull && (
              <button type="button" onClick={() => void onDownloadFull()} disabled={downloading} className="btn-primary">
                {downloading ? <Spinner className="h-4 w-4" /> : <FileJson className="h-4 w-4" />}
                Download JSON
              </button>
            )}
            {onDownloadSummary && (
              <button type="button" onClick={() => void onDownloadSummary()} disabled={downloading} className="btn-secondary">
                <Download className="h-4 w-4" /> Summary JSON
              </button>
            )}
          </div>
        </div>

        <div className="relative mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard icon={<ListOrdered className="h-5 w-5" />} label="Rounds played" value={results.totalRounds} />
          <StatCard icon={<Users className="h-5 w-5" />} label="Participants" value={results.totalParticipants} />
          <StatCard icon={<Clock className="h-5 w-5" />} label="Game duration" value={formatDuration(results.durationMs)} />
          <StatCard icon={<Trophy className="h-5 w-5" />} label="Prizes awarded" value={totalWinners} />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <div className="min-w-0 space-y-4">
          <section className="card overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3.5">
              <Trophy className="h-4 w-4 text-gold-500" />
              <h2 className="text-base font-bold text-ink">Round-by-round winners</h2>
            </div>
            {results.rounds.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-ink-soft">
                No rounds were played in this game.
              </p>
            )}
            <ul className="divide-y divide-line">
              {results.rounds.map((r) => {
                const open = openRound === r.roundNumber;
                return (
                  <li key={r.roundId}>
                    <button
                      type="button"
                      onClick={() => setOpenRound(open ? null : r.roundNumber)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-pine-50/50"
                      aria-expanded={open}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-pine-50 font-display text-base font-semibold text-pine-700">
                        {r.roundNumber}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-ink">Round {r.roundNumber}</span>
                        <span className="block truncate text-xs text-ink-soft">
                          {r.totalNumbersCalled} numbers · {formatDuration(r.durationMs)} · {r.winners.length} winner
                          {r.winners.length === 1 ? '' : 's'}
                          {r.unawardedPrizes.length > 0 ? ` · ${r.unawardedPrizes.length} unawarded` : ''}
                        </span>
                      </span>
                      <ChevronDown className={cx('h-4 w-4 shrink-0 text-ink-soft transition-transform', open && 'rotate-180')} />
                    </button>
                    {open && (
                      <div className="animate-fade-in space-y-3 px-4 pb-4">
                        <WinnerList
                          winners={r.winners}
                          emptyText="No prizes were awarded in this round."
                          highlightPlayerId={selfPlayerId}
                        />
                        {r.unawardedPrizes.length > 0 && (
                          <div>
                            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-soft">
                              Not awarded
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {r.unawardedPrizes.map((p) => (
                                <span key={p.prizeId} className="pill bg-ink/5 text-ink-soft">
                                  {p.name}
                                  {p.mandatory ? ' · required' : ''}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        <div>
                          <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-soft">
                            <Hash className="h-3 w-3" /> Numbers in order called
                          </p>
                          <NumberSequence called={r.calledNumbers} dense />
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {roundDetails && roundDetails.length > 0 && (
            <section className="card overflow-hidden">
              <div className="flex items-center gap-2 border-b border-line px-4 py-3.5">
                <FileJson className="h-4 w-4 text-pine-600" />
                <h2 className="text-base font-bold text-ink">Claims & tickets audit</h2>
              </div>
              <div className="space-y-4 p-4">
                {roundDetails.map((r) => (
                  <div key={r.roundId}>
                    <p className="mb-2 text-sm font-bold text-ink">
                      Round {r.roundNumber}
                      <span className="ml-2 text-xs font-medium text-ink-soft">
                        {r.tickets.length} tickets · {r.claims.length} claims · {r.calledNumbers.length} numbers
                      </span>
                    </p>
                    {r.claims.length === 0 ? (
                      <p className="text-xs text-ink-soft">No claims were submitted.</p>
                    ) : (
                      <div className="scroll-thin overflow-x-auto rounded-xl border border-line">
                        <table className="w-full min-w-[520px] text-left text-xs">
                          <thead className="bg-paper/70 text-[10px] font-bold uppercase tracking-wider text-ink-soft">
                            <tr>
                              <th className="px-3 py-2">Player</th>
                              <th className="px-3 py-2">Prize</th>
                              <th className="px-3 py-2">Result</th>
                              <th className="px-3 py-2">Announcement</th>
                              <th className="px-3 py-2">Detail</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line bg-white/70">
                            {r.claims.map((c) => (
                              <tr key={c.claimId}>
                                <td className="px-3 py-2 font-semibold text-ink">{c.nickname}</td>
                                <td className="px-3 py-2 text-ink">{c.prizeName}</td>
                                <td className="px-3 py-2">
                                  <span
                                    className={cx(
                                      'pill px-1.5 py-0.5 text-[9px]',
                                      c.status === 'WON'
                                        ? 'bg-pine-100 text-pine-700'
                                        : 'bg-berry/10 text-berry',
                                    )}
                                  >
                                    {c.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2 tabular-nums text-ink-soft">
                                  {c.completedAtSeq !== null ? `#${c.completedAtSeq}` : '—'}
                                </td>
                                <td className="px-3 py-2 text-ink-soft">{c.reason ?? 'Valid claim'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <section className="card overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3.5">
              <Medal className="h-4 w-4 text-gold-500" />
              <h2 className="text-base font-bold text-ink">Player statistics</h2>
            </div>
            <div className="scroll-thin max-h-[520px] overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-paper/95 text-[10px] font-bold uppercase tracking-wider text-ink-soft backdrop-blur">
                  <tr>
                    <th className="px-4 py-2.5">#</th>
                    <th className="px-2 py-2.5">Player</th>
                    <th className="px-2 py-2.5 text-center">Rounds</th>
                    <th className="px-4 py-2.5 text-center">Prizes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {ranked.map((p, i) => (
                    <tr
                      key={p.playerId}
                      className={cx(p.playerId === selfPlayerId && 'bg-gold-50/70')}
                    >
                      <td className="px-4 py-2.5 text-xs font-bold tabular-nums text-ink-soft">{i + 1}</td>
                      <td className="px-2 py-2.5">
                        <p className="max-w-[140px] truncate text-sm font-bold text-ink">
                          {p.nickname}
                          {p.role === 'HOST' && (
                            <span className="ml-1 text-[10px] font-bold uppercase tracking-wider text-gold-600">host</span>
                          )}
                        </p>
                        {p.prizeNames.length > 0 && (
                          <p className="max-w-[170px] truncate text-[11px] text-gold-700">{p.prizeNames.join(', ')}</p>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-center text-xs font-semibold tabular-nums text-ink-soft">
                        {p.roundsPlayed}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <span
                          className={cx(
                            'inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-extrabold tabular-nums',
                            p.prizesWon > 0 ? 'bg-gold-200 text-gold-800' : 'bg-ink/5 text-ink-soft',
                          )}
                        >
                          {p.prizesWon}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card p-4">
            <h2 className="mb-2 text-sm font-bold text-ink">Number history</h2>
            <div className="space-y-2">
              {results.numberHistory.map((h) => (
                <details key={h.roundNumber} className="group rounded-xl border border-line bg-white/60 px-3 py-2">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-bold text-ink">
                    <span>Round {h.roundNumber}</span>
                    <span className="text-ink-soft">{h.numbers.length} numbers</span>
                  </summary>
                  <div className="mt-2 border-t border-line pt-2">
                    <NumberSequence
                      called={h.numbers.map((n, i) => ({
                        number: n,
                        sequence: i + 1,
                        calledAt: '',
                      }))}
                      dense
                    />
                  </div>
                </details>
              ))}
              {results.numberHistory.length === 0 && (
                <p className="text-xs text-ink-soft">No numbers were called.</p>
              )}
            </div>
          </section>
        </div>
      </div>
      {footer}
    </div>
  );
}

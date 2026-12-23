import { useMemo, useState } from 'react';
import {
  Clock,
  Download,
  Flag,
  Hash,
  ListOrdered,
  Play,
  Trophy,
  Users,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { useUiStore } from '../store/uiStore';
import { roundResultsFromState } from '../lib/results';
import { downloadJson, fetchRoundExport } from '../lib/api';
import { formatDuration } from '../lib/format';
import { NumberSequence, StatCard, WinnerList } from '../components/SummaryCards';
import { PrizeConfigEditor } from '../components/PrizeConfigEditor';
import { ChatPanel } from '../components/ChatPanel';
import { Spinner, StatusPill } from '../components/StatusPill';

export function RoundResults() {
  const game = useGameStore((s) => s.game)!;
  const self = useGameStore((s) => s.self)!;
  const token = useGameStore((s) => s.token);
  const startNextRound = useGameStore((s) => s.startNextRound);
  const endGame = useGameStore((s) => s.endGame);
  const updateConfig = useGameStore((s) => s.updateConfig);
  const pushToast = useUiStore((s) => s.pushToast);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const round = game.round!;
  const isHost = self.role === 'HOST';
  const results = useMemo(() => roundResultsFromState(game, round), [game, round]);
  const nextRound = round.roundNumber + 1;

  const download = async () => {
    if (!token || downloading) return;
    setDownloading(true);
    try {
      const data = await fetchRoundExport(token, game.game.id, round.roundNumber);
      downloadJson(`housie-${game.game.code}-round-${round.roundNumber}.json`, data);
    } catch (err) {
      pushToast({ kind: 'error', title: 'Download failed', message: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setDownloading(false);
    }
  };

  const onStartNext = async () => {
    setStarting(true);
    const res = await startNextRound();
    setStarting(false);
    if (res.ok) pushToast({ kind: 'success', title: `Round ${nextRound} started`, message: 'Fresh tickets are being dealt.' });
  };

  const onEndGame = async () => {
    if (!window.confirm('End the game now and show final results? This closes the room for new rounds.')) return;
    setEnding(true);
    await endGame();
    setEnding(false);
  };

  return (
    <div className="space-y-4">
      <section className="card relative overflow-hidden p-5 sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-pine-100/70 blur-3xl" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="pill bg-ink text-cream">Round {round.roundNumber}</span>
              <StatusPill tone="ended">
                {results.endReason === 'AUTO' ? 'Auto-completed' : results.endReason === 'HOST' ? 'Ended by host' : 'Completed'}
              </StatusPill>
            </div>
            <h1 className="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Round results</h1>
            <p className="mt-1.5 max-w-lg text-sm text-ink-soft">
              {isHost
                ? 'Review the round, adjust settings for the next round, then start when ready.'
                : `Waiting for the host to start round ${nextRound}. Take a look at the results in the meantime.`}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" onClick={() => void download()} disabled={downloading || !token} className="btn-secondary">
              {downloading ? <Spinner className="h-4 w-4" /> : <Download className="h-4 w-4" />}
              Round JSON
            </button>
          </div>
        </div>

        <div className="relative mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard icon={<Users className="h-5 w-5" />} label="Players" value={results.totalParticipants} />
          <StatCard
            icon={<Hash className="h-5 w-5" />}
            label="Numbers called"
            value={`${results.totalNumbersCalled} / 90`}
          />
          <StatCard
            icon={<Clock className="h-5 w-5" />}
            label="Round duration"
            value={formatDuration(results.durationMs)}
          />
          <StatCard
            icon={<Trophy className="h-5 w-5" />}
            label="Prizes awarded"
            value={`${results.winners.length} / ${results.winners.length + results.unawardedPrizes.length}`}
          />
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <section className="card p-4 sm:p-5">
            <div className="mb-3 flex items-center gap-2">
              <Trophy className="h-4 w-4 text-gold-500" />
              <h2 className="text-base font-bold text-ink">Winners</h2>
            </div>
            <WinnerList winners={results.winners} highlightPlayerId={self.playerId} />
            {results.unawardedPrizes.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-soft">Not awarded</p>
                <div className="flex flex-wrap gap-1.5">
                  {results.unawardedPrizes.map((p) => (
                    <span key={p.prizeId} className="pill bg-ink/5 text-ink-soft">
                      {p.name}
                      {p.mandatory ? ' · required' : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <div className="mb-3 flex items-center gap-2">
              <ListOrdered className="h-4 w-4 text-pine-600" />
              <h2 className="text-base font-bold text-ink">Number sequence</h2>
              <span className="ml-auto text-xs font-semibold text-ink-soft">
                {results.calledNumbers.length} announced
              </span>
            </div>
            <NumberSequence called={results.calledNumbers} />
          </section>

          {isHost && (
            <>
              <PrizeConfigEditor
                config={game.game.config}
                onSave={updateConfig}
                title={`Settings for round ${nextRound}`}
                note="Changes apply to the next round only."
              />
              <section className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div>
                  <h2 className="text-base font-bold text-ink">What next?</h2>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    Start round {nextRound} with fresh tickets and prizes, or finish the game and share the results.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={() => void onEndGame()} disabled={ending || starting} className="btn-danger">
                    <Flag className="h-4 w-4" /> End game
                  </button>
                  <button type="button" onClick={() => void onStartNext()} disabled={starting || ending} className="btn-primary px-6">
                    {starting ? <Spinner className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    Start round {nextRound}
                  </button>
                </div>
              </section>
            </>
          )}

          {!isHost && (
            <section className="card flex items-center gap-3 p-4 text-sm text-ink-soft">
              <Spinner className="h-4 w-4 text-pine-600" />
              Waiting for the host to start round {nextRound} or end the game…
            </section>
          )}
        </div>

        <aside className="min-w-0">
          <ChatPanel listHeightClass="h-[420px]" />
        </aside>
      </div>
    </div>
  );
}

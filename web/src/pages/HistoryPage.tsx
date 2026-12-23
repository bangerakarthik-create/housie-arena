import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Clock, History, Plus, Trophy, Users } from 'lucide-react';
import { SiteHeader, PageFooter } from '../components/Brand';
import { Spinner } from '../components/StatusPill';
import { fetchHistory, type HistorySummary } from '../lib/api';
import { listSessions, getSessionForGame } from '../lib/session';
import { useGameStore } from '../store/gameStore';
import { formatDateTime, formatDuration } from '../lib/format';

export function HistoryPage() {
  const navigate = useNavigate();
  const sessions = listSessions();
  const tokens = sessions.map((s) => s.token);
  const connectToSession = useGameStore((s) => s.connectToSession);

  const query = useQuery({
    queryKey: ['history', tokens.join('|')],
    queryFn: () => fetchHistory(tokens),
    enabled: tokens.length > 0,
    staleTime: 15_000,
  });

  const games: HistorySummary[] = [...(query.data ?? [])].sort((a, b) => {
    const ta = new Date(a.endedAt ?? a.startedAt ?? 0).getTime();
    const tb = new Date(b.endedAt ?? b.startedAt ?? 0).getTime();
    return tb - ta;
  });

  const resume = (gameId: string) => {
    const session = getSessionForGame(gameId);
    if (!session) return;
    connectToSession(session);
    navigate('/play');
  };

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <Link to="/" className="btn-ghost btn-sm -ml-2">
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <span className="eyebrow">Your games</span>
            <h1 className="mt-1 font-display text-3xl font-semibold text-ink sm:text-4xl">Game history</h1>
            <p className="mt-1.5 max-w-xl text-sm text-ink-soft">
              Completed games you played in on this browser. Open any game to see winners, round details and download
              the JSON record.
            </p>
          </div>
          <Link to="/" className="btn-primary">
            <Plus className="h-4 w-4" /> New room
          </Link>
        </div>

        <div className="mt-6 space-y-3">
          {tokens.length === 0 && (
            <div className="card p-10 text-center">
              <History className="mx-auto h-8 w-8 text-pine-600" />
              <p className="mt-3 font-bold text-ink">No games yet</p>
              <p className="mt-1 text-sm text-ink-soft">Create or join a room and your games will appear here.</p>
              <Link to="/" className="btn-primary mt-5">
                <Plus className="h-4 w-4" /> Create a room
              </Link>
            </div>
          )}

          {tokens.length > 0 && query.isLoading && (
            <div className="card flex items-center justify-center gap-2 p-10 text-sm text-ink-soft">
              <Spinner className="h-4 w-4" /> Loading your games…
            </div>
          )}

          {query.isError && (
            <div className="card p-8 text-center">
              <p className="font-bold text-ink">Could not load history</p>
              <p className="mt-1 text-sm text-ink-soft">{(query.error as Error)?.message}</p>
              <button type="button" className="btn-secondary mt-4" onClick={() => void query.refetch()}>
                Try again
              </button>
            </div>
          )}

          {!query.isLoading && !query.isError && tokens.length > 0 && games.length === 0 && (
            <div className="card p-10 text-center text-sm text-ink-soft">
              No saved games were found for this browser.
            </div>
          )}

          {games.map((g) => (
            <article key={g.gameId} className="card flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-pine-50 font-display text-lg font-bold tracking-wider text-pine-700">
                {g.roomCode.slice(0, 2)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-ink">Room {g.roomCode}</h2>
                  <span
                    className={`pill ${
                      g.status === 'COMPLETED' ? 'bg-pine-100 text-pine-700' : 'bg-gold-100 text-gold-700'
                    }`}
                  >
                    {g.status === 'COMPLETED' ? 'Completed' : g.status === 'LOBBY' ? 'In lobby' : 'In progress'}
                  </span>
                  <span className="text-xs text-ink-soft">{formatDateTime(g.endedAt ?? g.startedAt)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-ink-soft">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" /> {g.totalParticipants} players
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Trophy className="h-3.5 w-3.5" /> {g.totalRounds} round{g.totalRounds === 1 ? '' : 's'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" /> {formatDuration(g.durationMs)}
                  </span>
                  <span>Played as {g.myNickname}</span>
                </div>
                {g.winners.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {g.winners.slice(0, 3).map((r) =>
                      r.winners.slice(0, 2).map((w) => (
                        <span key={`${r.roundNumber}-${w.prizeName}-${w.nickname}`} className="pill bg-gold-50 text-gold-700">
                          R{r.roundNumber} · {w.nickname} — {w.prizeName}
                        </span>
                      )),
                    )}
                    {g.winners.reduce((n, r) => n + r.winners.length, 0) > 6 && (
                      <span className="pill bg-ink/5 text-ink-soft">
                        +{g.winners.reduce((n, r) => n + r.winners.length, 0) - 6} more
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {g.status !== 'COMPLETED' && (
                  <button type="button" onClick={() => resume(g.gameId)} className="btn-secondary">
                    Resume
                  </button>
                )}
                <Link to={`/history/${g.gameId}`} className="btn-primary">
                  View details <ChevronRight className="h-4 w-4" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </main>
      <PageFooter />
    </div>
  );
}

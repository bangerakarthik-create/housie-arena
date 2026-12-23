import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { ExportedRound } from '@housie/shared';
import { SiteHeader, PageFooter } from '../components/Brand';
import { Spinner } from '../components/StatusPill';
import { FinalResultsView } from '../components/FinalResultsView';
import { downloadJson, fetchGameExport } from '../lib/api';
import { getSessionForGame } from '../lib/session';
import { useUiStore } from '../store/uiStore';

export function HistoryDetailPage() {
  const { gameId = '' } = useParams();
  const session = gameId ? getSessionForGame(gameId) : null;
  const token = session?.token ?? null;
  const pushToast = useUiStore((s) => s.pushToast);
  const [downloading, setDownloading] = useState(false);

  const query = useQuery({
    queryKey: ['export', 'full', gameId, token],
    queryFn: () => fetchGameExport(token as string, gameId, 'full'),
    enabled: Boolean(token && gameId),
    staleTime: 30_000,
    retry: false,
  });

  const download = async (scope: 'full' | 'summary') => {
    if (!token || downloading) return;
    setDownloading(true);
    try {
      const data = await fetchGameExport(token, gameId, scope);
      downloadJson(`housie-${data.room_code}-${scope === 'full' ? 'game' : 'summary'}.json`, data);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Download failed',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <Link to="/history" className="btn-ghost btn-sm -ml-2">
          <ArrowLeft className="h-4 w-4" /> All games
        </Link>
        <div className="mt-4">
          {!token && (
            <div className="card p-10 text-center">
              <p className="font-bold text-ink">This game is not available on this browser</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-ink-soft">
                Game records are private. Open history on the browser where you played, or use that player's session.
              </p>
              <Link to="/history" className="btn-primary mt-5">
                Back to history
              </Link>
            </div>
          )}

          {token && query.isLoading && (
            <div className="card flex items-center justify-center gap-2 p-12 text-sm text-ink-soft">
              <Spinner className="h-4 w-4" /> Loading game record…
            </div>
          )}

          {token && query.isError && (
            <div className="card p-10 text-center">
              <p className="font-bold text-ink">Could not load this game</p>
              <p className="mt-1 text-sm text-ink-soft">{(query.error as Error)?.message}</p>
              <Link to="/history" className="btn-primary mt-5">
                Back to history
              </Link>
            </div>
          )}

          {token && query.data && (
            <FinalResultsView
              results={query.data.final_results}
              code={query.data.room_code}
              selfPlayerId={session?.playerId}
              title="Game record"
              subtitle={`Full record for room ${query.data.room_code}: winners, claims, tickets and every called number.`}
              onDownloadFull={() => download('full')}
              onDownloadSummary={() => download('summary')}
              downloading={downloading}
              roundDetails={query.data.rounds as ExportedRound[]}
            />
          )}
        </div>
      </main>
      <PageFooter />
    </div>
  );
}

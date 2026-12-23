import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, History } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { useUiStore } from '../store/uiStore';
import { downloadJson, fetchGameExport } from '../lib/api';
import { FinalResultsView } from '../components/FinalResultsView';
import { Spinner } from '../components/StatusPill';

export function FinalResults() {
  const game = useGameStore((s) => s.game)!;
  const self = useGameStore((s) => s.self)!;
  const token = useGameStore((s) => s.token);
  const liveFinal = useGameStore((s) => s.finalResults);
  const pushToast = useUiStore((s) => s.pushToast);
  const [downloading, setDownloading] = useState(false);
  const gameId = game.game.id;

  const query = useQuery({
    queryKey: ['export', 'full', gameId, token],
    queryFn: () => fetchGameExport(token as string, gameId, 'full'),
    enabled: !liveFinal && Boolean(token),
    staleTime: 30_000,
  });

  const results = liveFinal ?? query.data?.final_results ?? null;

  const download = async (scope: 'full' | 'summary') => {
    if (!token || downloading) return;
    setDownloading(true);
    try {
      if (scope === 'full' && query.data) {
        downloadJson(`housie-${game.game.code}-game.json`, query.data);
      } else if (liveFinal && scope === 'full') {
        const data = await fetchGameExport(token, gameId, 'full');
        downloadJson(`housie-${game.game.code}-game.json`, data);
      } else {
        const data = await fetchGameExport(token, gameId, scope);
        downloadJson(`housie-${game.game.code}-${scope}.json`, data);
      }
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/" className="btn-ghost btn-sm">
          <ArrowLeft className="h-4 w-4" /> Back to home
        </Link>
        <Link to="/history" className="btn-ghost btn-sm">
          <History className="h-4 w-4" /> Game history
        </Link>
      </div>

      {results ? (
        <FinalResultsView
          results={results}
          code={game.game.code}
          selfPlayerId={self.playerId}
          onDownloadFull={() => download('full')}
          onDownloadSummary={() => download('summary')}
          downloading={downloading}
        />
      ) : query.isError ? (
        <div className="card p-8 text-center">
          <p className="font-bold text-ink">Could not load final results</p>
          <p className="mt-1 text-sm text-ink-soft">{(query.error as Error)?.message}</p>
          <button type="button" className="btn-secondary mt-4" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <div className="card flex items-center justify-center gap-2 p-10 text-sm text-ink-soft">
          <Spinner className="h-4 w-4" /> Loading final results…
        </div>
      )}
    </div>
  );
}

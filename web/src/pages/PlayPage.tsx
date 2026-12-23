import { useEffect, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  Copy,
  History,
  LogOut,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { useUiStore } from '../store/uiStore';
import { clearCurrent, getCurrentSession } from '../lib/session';
import { useCopy } from '../lib/hooks';
import { Brand } from '../components/Brand';
import { Spinner } from '../components/StatusPill';
import { Lobby } from './Lobby';
import { LiveGame } from './LiveGame';
import { RoundResults } from './RoundResults';
import { FinalResults } from './FinalResults';

export function PlayPage() {
  const navigate = useNavigate();
  const game = useGameStore((s) => s.game);
  const status = useGameStore((s) => s.status);
  const sessionError = useGameStore((s) => s.sessionError);
  const reset = useGameStore((s) => s.reset);
  const connectToSession = useGameStore((s) => s.connectToSession);
  const soundOn = useUiStore((s) => s.soundOn);
  const setSoundOn = useUiStore((s) => s.setSoundOn);
  const [copied, copy] = useCopy();

  useEffect(() => {
    const session = getCurrentSession();
    if (!session) {
      navigate('/', { replace: true });
      return;
    }
    const st = useGameStore.getState();
    if (st.token !== session.token || (st.game === null && st.status !== 'connecting')) {
      st.connectToSession(session);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const session = getCurrentSession();
  const code = game?.game.code ?? session?.code ?? '';

  const exit = () => {
    if (
      game &&
      game.game.status === 'IN_PROGRESS' &&
      !window.confirm('Leave this screen? Your seat and ticket stay saved — rejoin from the home page.')
    ) {
      return;
    }
    reset();
    navigate('/');
  };

  const retry = () => {
    const s = getCurrentSession();
    if (s) connectToSession(s);
    else navigate('/');
  };

  let content: ReactNode;
  if (sessionError) {
    content = (
      <div className="card mx-auto mt-10 max-w-md p-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-berry/10 text-berry">
          <AlertCircle className="h-6 w-6" />
        </span>
        <h1 className="mt-4 font-display text-2xl font-semibold text-ink">We couldn't restore your seat</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">{sessionError}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              clearCurrent();
              reset();
              navigate('/');
            }}
          >
            Back to home
          </button>
          <button type="button" className="btn-primary" onClick={retry}>
            Try again
          </button>
        </div>
      </div>
    );
  } else if (!game) {
    content =
      status === 'disconnected' || status === 'idle' ? (
        <div className="card mx-auto mt-10 max-w-md p-8 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gold-100 text-gold-700">
            <WifiOff className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-2xl font-semibold text-ink">Can't reach the game server</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            Check your connection. Your seat, ticket and marked numbers are saved.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-secondary" onClick={exit}>
              Back to home
            </button>
            <button type="button" className="btn-primary" onClick={retry}>
              Retry connection
            </button>
          </div>
        </div>
      ) : (
        <div className="card mx-auto mt-10 flex max-w-md items-center justify-center gap-3 p-10 text-sm text-ink-soft">
          <Spinner className="h-5 w-5 text-pine-600" /> Restoring your seat at the table…
        </div>
      );
  } else if (game.game.status === 'LOBBY') {
    content = <Lobby />;
  } else if (game.game.status === 'IN_PROGRESS') {
    if (!game.round) {
      content = (
        <div className="card mx-auto mt-10 flex max-w-md items-center justify-center gap-3 p-10 text-sm text-ink-soft">
          <Spinner className="h-5 w-5 text-pine-600" /> Dealing the next round…
        </div>
      );
    } else if (game.round.status === 'COMPLETED') {
      content = <RoundResults />;
    } else {
      content = <LiveGame />;
    }
  } else {
    content = <FinalResults />;
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6">
          <Brand to="/play" />
          <div className="flex items-center gap-1 sm:gap-1.5">
            {code && (
              <button
                type="button"
                onClick={() => copy(code)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-white px-2.5 text-sm font-semibold text-ink transition hover:border-pine-300"
                title="Copy room code"
                aria-label={`Copy room code ${code}`}
              >
                <span className="hidden text-[10px] font-bold uppercase tracking-wider text-ink-soft sm:inline">
                  Room
                </span>
                <span className="font-display text-base font-semibold tracking-[0.14em] text-pine-800">{code}</span>
                {copied ? <Check className="h-3.5 w-3.5 text-pine-600" /> : <Copy className="h-3.5 w-3.5 text-ink-soft" />}
              </button>
            )}
            {game && (
              <span
                className={`pill hidden sm:inline-flex ${
                  status === 'connected' ? 'bg-pine-100 text-pine-700' : 'bg-gold-100 text-gold-700'
                }`}
                title={status === 'connected' ? 'Connected' : 'Reconnecting'}
              >
                {status === 'connected' ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                {status === 'connected' ? 'Live' : 'Reconnecting'}
              </span>
            )}
            <Link to="/history" className="btn-ghost h-9 w-9 px-0" title="Game history" aria-label="Game history">
              <History className="h-4 w-4" />
            </Link>
            <button
              type="button"
              onClick={() => setSoundOn(!soundOn)}
              className="btn-ghost h-9 w-9 px-0"
              title={soundOn ? 'Mute sounds' : 'Unmute sounds'}
              aria-label={soundOn ? 'Mute sounds' : 'Unmute sounds'}
              aria-pressed={!soundOn}
            >
              {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button type="button" onClick={exit} className="btn-secondary h-9 px-2.5 text-xs sm:px-3.5 sm:text-sm">
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Exit</span>
            </button>
          </div>
        </div>
      </header>

      {game && (status === 'disconnected' || status === 'connecting') && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4">
          <div className="flex items-center gap-2 rounded-full border border-gold-300 bg-gold-50 px-4 py-1.5 text-xs font-bold text-gold-800 shadow-lift">
            <Spinner className="h-3.5 w-3.5" /> Reconnecting… your seat is saved
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6">{content}</main>
    </div>
  );
}

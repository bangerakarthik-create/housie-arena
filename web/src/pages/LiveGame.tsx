import { useMemo, useState } from 'react';
import {
  AUTO_INTERVALS,
  type RoundView,
} from '@housie/shared';
import {
  Flag,
  LayoutGrid,
  Lock,
  MessageCircle,
  Pause,
  Play,
  Settings2,
  SkipForward,
  Ticket as TicketIcon,
} from 'lucide-react';
import { useGameStore, type SimpleResult } from '../store/gameStore';
import { useIsDesktop } from '../lib/hooks';
import { cx } from '../lib/format';
import { CurrentNumber, CurrentNumberBall } from '../components/CurrentNumber';
import { NumberBoard } from '../components/NumberBoard';
import { TicketCard } from '../components/TicketCard';
import { PrizeProgress } from '../components/PrizeProgress';
import { ChatPanel } from '../components/ChatPanel';
import { PlayerList } from '../components/PlayerList';
import { Spinner, StatusPill } from '../components/StatusPill';

function statusTone(status: RoundView['status']): 'live' | 'paused' | 'ended' {
  return status === 'ACTIVE' ? 'live' : status === 'COMPLETED' ? 'ended' : 'paused';
}

function statusLabel(round: RoundView): string {
  if (round.status === 'ACTIVE') return round.callMode === 'AUTO' ? 'Live · auto' : 'Live';
  if (round.status === 'PAUSED') return 'Paused';
  if (round.status === 'EXHAUSTED') return 'All 90 called';
  return 'Round ended';
}

function HostControls({ round }: { round: RoundView }) {
  const callNumber = useGameStore((s) => s.callNumber);
  const setCallMode = useGameStore((s) => s.setCallMode);
  const pauseGame = useGameStore((s) => s.pauseGame);
  const resumeGame = useGameStore((s) => s.resumeGame);
  const endRound = useGameStore((s) => s.endRound);
  const [busy, setBusy] = useState<string | null>(null);
  const [pulse, setPulse] = useState(false);

  const run = async (key: string, fn: () => Promise<SimpleResult>) => {
    if (busy) return;
    setBusy(key);
    await fn();
    setBusy(null);
  };

  const call = async () => {
    if (busy) return;
    setBusy('call');
    const res = await callNumber();
    setBusy(null);
    if (res.ok) {
      setPulse(true);
      setTimeout(() => setPulse(false), 400);
    }
  };

  const active = round.status === 'ACTIVE';
  const paused = round.status === 'PAUSED';
  const inPlay = active || paused;
  const callable = active && round.callMode === 'MANUAL';
  const finished = round.status === 'EXHAUSTED' || round.status === 'COMPLETED';
  const modeBusy = busy !== null || !inPlay;

  return (
    <section className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Settings2 className="h-4 w-4 text-pine-600" />
          <h3 className="text-sm font-bold text-ink">Host controls</h3>
        </div>
        <span className="pill bg-ink/5 text-ink-soft">You also play</span>
      </div>

      <button
        type="button"
        onClick={() => void call()}
        disabled={!callable || busy !== null}
        className={cx('btn-primary w-full py-3 text-base', pulse && 'ring-2 ring-gold-300')}
      >
        {busy === 'call' ? (
          <Spinner className="h-5 w-5" />
        ) : (
          <SkipForward className="h-5 w-5" />
        )}
        {round.status === 'EXHAUSTED'
          ? 'All 90 numbers called'
          : paused
            ? 'Resume to call numbers'
            : round.callMode === 'AUTO'
              ? `Auto-calling every ${round.autoIntervalSec}s`
              : 'Call next number'}
      </button>

      <div className="mt-3">
        <span className="label">Calling mode</span>
        <div className="flex gap-2">
          <div className="inline-flex flex-1 rounded-xl border border-line bg-white p-1">
            {(['MANUAL', 'AUTO'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={modeBusy || round.callMode === mode}
                onClick={() => void run(`mode-${mode}`, () => setCallMode(mode, round.autoIntervalSec))}
                className={cx(
                  'flex-1 rounded-lg px-2 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed',
                  round.callMode === mode ? 'bg-pine-600 text-white shadow-sm' : 'text-ink-soft hover:text-ink',
                )}
                aria-pressed={round.callMode === mode}
              >
                {mode === 'MANUAL' ? 'Manual' : 'Auto'}
              </button>
            ))}
          </div>
          <label className="sr-only" htmlFor="live-interval">
            Auto-call interval
          </label>
          <select
            id="live-interval"
            className="input w-[92px] px-2 py-1.5 text-xs"
            value={round.autoIntervalSec}
            disabled={modeBusy || round.callMode !== 'AUTO'}
            onChange={(e) => void run('interval', () => setCallMode('AUTO', Number(e.target.value)))}
          >
            {AUTO_INTERVALS.map((s) => (
              <option key={s} value={s}>
                {s} sec
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        {paused ? (
          <button
            type="button"
            onClick={() => void run('resume', resumeGame)}
            disabled={busy !== null}
            className="btn-secondary"
          >
            <Play className="h-4 w-4" /> Resume
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void run('pause', pauseGame)}
            disabled={!active || busy !== null}
            className="btn-secondary"
          >
            <Pause className="h-4 w-4" /> Pause
          </button>
        )}
        <button
          type="button"
          disabled={finished || busy !== null}
          onClick={() => {
            if (!window.confirm(`End round ${round.roundNumber} now? Prizes without a winner stay unawarded.`)) return;
            void run('end', endRound);
          }}
          className="btn-danger"
        >
          <Flag className="h-4 w-4" /> End round
        </button>
      </div>
    </section>
  );
}

function Banners({ round }: { round: RoundView }) {
  if (round.status === 'PAUSED') {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-gold-300 bg-gold-50 px-4 py-3 text-sm text-gold-800">
        <Pause className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-bold">Game paused</p>
          <p className="text-xs leading-relaxed">
            {round.pauseReason === 'HOST_DISCONNECTED'
              ? 'The host lost connection. Calling stays paused and resumes automatically when the host returns.'
              : 'The host paused number calling. Your ticket and marked numbers are safe.'}
          </p>
        </div>
      </div>
    );
  }
  if (round.status === 'EXHAUSTED') {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-pine-200 bg-pine-50 px-4 py-3 text-sm text-pine-800">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-bold">All 90 numbers have been called</p>
          <p className="text-xs leading-relaxed">
            No more numbers are left. Submit any pending prize claims before the host ends the round.
          </p>
        </div>
      </div>
    );
  }
  return null;
}

export function LiveGame() {
  const game = useGameStore((s) => s.game)!;
  const self = useGameStore((s) => s.self)!;
  const markNumber = useGameStore((s) => s.markNumber);
  const claimPrize = useGameStore((s) => s.claimPrize);
  const isDesktop = useIsDesktop();
  const [tab, setTab] = useState<'ticket' | 'numbers' | 'chat' | 'host'>('ticket');

  const round = game.round!;
  const ticket = game.myTicket;
  const isHost = self.role === 'HOST';
  const calledSet = useMemo(() => new Set(round.calledNumbers.map((c) => c.number)), [round.calledNumbers]);
  const lastCalled = round.calledNumbers[round.calledNumbers.length - 1] ?? null;
  const recent = round.calledNumbers.slice(-5, -1).reverse();

  const onToggle = (number: number, marked: boolean) => {
    void markNumber(number, marked);
  };

  const ticketCard = (
    <TicketCard
      grid={ticket?.grid ?? []}
      marks={ticket?.marks ?? []}
      called={calledSet}
      onToggle={onToggle}
      compact={!isDesktop}
      title={`Your ticket · Round ${round.roundNumber}`}
      subtitle="Tap a called number to mark it. Tap again to undo."
    />
  );

  if (!isDesktop) {
    const tabs: Array<{ id: typeof tab; label: string; Icon: typeof TicketIcon }> = [
      { id: 'ticket', label: 'Ticket', Icon: TicketIcon },
      { id: 'numbers', label: 'Numbers', Icon: LayoutGrid },
      { id: 'chat', label: 'Chat', Icon: MessageCircle },
      ...(isHost ? [{ id: 'host' as const, label: 'Host', Icon: Settings2 }] : []),
    ];
    return (
      <div className="pb-24">
        <div className="sticky top-14 z-20 -mx-4 mb-3 flex items-center justify-between gap-3 border-b border-line bg-paper/95 px-4 py-2 backdrop-blur-md sm:-mx-6 sm:px-6">
          <div className="flex items-center gap-2">
            <span className="pill bg-ink text-cream">Round {round.roundNumber}</span>
            <StatusPill tone={statusTone(round.status)} pulse={round.status === 'ACTIVE'}>
              {statusLabel(round)}
            </StatusPill>
            <span className="text-xs font-semibold tabular-nums text-ink-soft">{round.calledCount}/90</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-ink-soft">Last</span>
            <CurrentNumberBall called={lastCalled} size="sm" />
          </div>
        </div>

        <div className="space-y-3">
          <Banners round={round} />

          {tab === 'ticket' && (
            <>
              <CurrentNumber called={lastCalled} calledCount={round.calledCount} status={round.status} recent={recent} />
              <PrizeProgress
                round={round}
                ticket={ticket}
                selfId={self.playerId}
                onClaim={claimPrize}
                compact
              />
              {ticket ? ticketCard : (
                <div className="card p-6 text-center text-sm text-ink-soft">Your ticket is being dealt…</div>
              )}
            </>
          )}

          {tab === 'numbers' && (
            <>
              <NumberBoard called={round.calledNumbers} />
              <PlayerList players={game.players} selfId={self.playerId} variant="live" />
            </>
          )}

          {tab === 'chat' && (
            <ChatPanel listHeightClass="h-[calc(100dvh-240px)] min-h-[280px]" autoFocus />
          )}

          {tab === 'host' && isHost && (
            <>
              <HostControls round={round} />
              <PlayerList players={game.players} selfId={self.playerId} variant="live" />
            </>
          )}
        </div>

        <nav
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-cream/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
          aria-label="Game sections"
        >
          <div className={cx('mx-auto grid max-w-lg', tabs.length === 4 ? 'grid-cols-4' : 'grid-cols-3')}>
            {tabs.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cx(
                  'flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-bold transition-colors',
                  tab === id ? 'text-pine-600' : 'text-ink-soft hover:text-ink',
                )}
                aria-current={tab === id ? 'page' : undefined}
              >
                <span
                  className={cx(
                    'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
                    tab === id && 'bg-pine-100',
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                {label}
              </button>
            ))}
          </div>
        </nav>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="pill bg-ink text-cream">Round {round.roundNumber}</span>
          <StatusPill tone={statusTone(round.status)} pulse={round.status === 'ACTIVE'}>
            {statusLabel(round)}
          </StatusPill>
          <span className="text-xs font-semibold tabular-nums text-ink-soft">
            {round.calledCount} / 90 numbers called
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-soft">
          <Lock className="h-3.5 w-3.5" /> Prize checks run on the server
        </span>
      </div>

      <Banners round={round} />

      <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <CurrentNumber called={lastCalled} calledCount={round.calledCount} status={round.status} recent={recent} />
          {isHost && <HostControls round={round} />}
          <PrizeProgress round={round} ticket={ticket} selfId={self.playerId} onClaim={claimPrize} />
          <PlayerList players={game.players} selfId={self.playerId} variant="live" />
        </div>

        <div className="min-w-0 space-y-4">
          {ticket ? (
            ticketCard
          ) : (
            <div className="card p-10 text-center text-sm text-ink-soft">Your ticket is being dealt…</div>
          )}
          <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-ink-soft">
            <span>
              <span className="font-bold text-ink">{self.nickname}</span> · {self.label} ·{" "}
              {self.role === 'HOST' ? 'Host & player' : 'Player'}
            </span>
            <span>Marking is for you only — claims are checked against the official called numbers.</span>
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          <NumberBoard called={round.calledNumbers} />
          <ChatPanel listHeightClass="h-[300px]" />
        </div>
      </div>
    </div>
  );
}

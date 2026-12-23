import { useState } from 'react';
import { Check, Copy, Crown, LogOut, Play, Users } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { useCopy } from '../lib/hooks';
import { useUiStore } from '../store/uiStore';
import { ChatPanel } from '../components/ChatPanel';
import { PlayerList } from '../components/PlayerList';
import { PrizeConfigEditor } from '../components/PrizeConfigEditor';
import { Spinner } from '../components/StatusPill';

export function Lobby() {
  const game = useGameStore((s) => s.game)!;
  const self = useGameStore((s) => s.self)!;
  const setReady = useGameStore((s) => s.setReady);
  const startGame = useGameStore((s) => s.startGame);
  const endGame = useGameStore((s) => s.endGame);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const updateConfig = useGameStore((s) => s.updateConfig);
  const pushToast = useUiStore((s) => s.pushToast);
  const [copied, copy] = useCopy();
  const [starting, setStarting] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const isHost = self.role === 'HOST';
  const players = game.players;
  const activeCount = players.length;
  const me = players.find((p) => p.id === self.playerId);
  const readyCount = players.filter((p) => p.isReady).length;
  const code = game.game.code;

  const onStart = async () => {
    setStarting(true);
    const res = await startGame();
    setStarting(false);
    if (res.ok) pushToast({ kind: 'success', title: 'Game started', message: 'Good luck — your ticket is ready.' });
  };

  const onLeave = async () => {
    if (isHost) {
      if (!window.confirm('Close this room? Players will be sent back to the home screen.')) return;
      setLeaving(true);
      await endGame();
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const res = await leaveRoom();
    setLeaving(false);
    if (res.ok) useGameStore.getState().reset();
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <section className="card relative overflow-hidden p-5 sm:p-6">
            <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-gold-100/70 blur-3xl" />
            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <span className="eyebrow">Lobby · waiting for players</span>
                <h1 className="mt-1.5 font-display text-3xl font-semibold leading-tight text-ink sm:text-4xl">
                  Invite your people
                </h1>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-soft">
                  Share this room code. Up to 30 players can join — everyone gets one fresh ticket per round,
                  including the host.
                </p>
              </div>
              <div className="shrink-0 rounded-2xl border border-dashed border-pine-300 bg-pine-50/70 p-4">
                <span className="label mb-1 text-pine-700">Room code</span>
                <div className="flex items-center gap-3">
                  <span className="font-display text-4xl font-semibold tracking-[0.18em] text-pine-800" aria-label={`Room code ${code}`}>
                    {code}
                  </span>
                  <button
                    type="button"
                    onClick={() => copy(code)}
                    className="btn-secondary h-10 w-10 shrink-0 px-0"
                    aria-label="Copy room code"
                    title="Copy room code"
                  >
                    {copied ? <Check className="h-4 w-4 text-pine-600" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] font-semibold text-pine-700">
                  {copied ? 'Copied to clipboard!' : 'Tap to copy and send to friends'}
                </p>
              </div>
            </div>
            <div className="relative mt-5 flex flex-wrap items-center gap-2">
              <span className="pill bg-white text-ink ring-1 ring-line">
                <Users className="h-3 w-3" /> {activeCount} / 30 players
              </span>
              <span className="pill bg-white text-ink ring-1 ring-line">
                <Check className="h-3 w-3" /> {readyCount} ready
              </span>
              {isHost && (
                <span className="pill bg-gold-100 text-gold-700">
                  <Crown className="h-3 w-3" /> You are the host
                </span>
              )}
              <span className="pill bg-white text-ink ring-1 ring-line">
                {game.game.config.callMode === 'AUTO' ? `Auto · every ${game.game.config.autoIntervalSec}s` : 'Manual calling'}
              </span>
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-ink">Players in the room</h2>
                <p className="text-xs text-ink-soft">
                  {isHost ? 'Toggle mute or remove players who are not ready.' : 'Tap ready below when you are set.'}
                </p>
              </div>
              <span className="pill bg-pine-50 text-pine-700">{activeCount}/30</span>
            </div>
            <PlayerList players={players} selfId={self.playerId} variant="lobby" />
          </section>

          <section className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            {isHost ? (
              <>
                <div>
                  <h2 className="text-base font-bold text-ink">Ready to start?</h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                    {activeCount < 2
                      ? 'At least 2 players are needed. Invite someone with the room code.'
                      : `Start round 1 when your table is ready. You'll play too — with a ticket of your own.`}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onLeave()}
                    disabled={leaving}
                    className="btn-danger"
                  >
                    <LogOut className="h-4 w-4" /> Close room
                  </button>
                  <button
                    type="button"
                    onClick={() => void onStart()}
                    disabled={starting || activeCount < 2}
                    className="btn-primary px-6"
                  >
                    {starting ? <Spinner className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                    Start game
                  </button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <h2 className="text-base font-bold text-ink">
                    {me?.isReady ? "You're ready!" : 'Are you ready?'}
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                    {me?.isReady
                      ? 'Waiting for the host to start the game. Keep this page open.'
                      : 'Mark yourself ready so the host knows you are set.'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onLeave()}
                    disabled={leaving}
                    className="btn-ghost"
                  >
                    <LogOut className="h-4 w-4" /> Leave room
                  </button>
                  <button
                    type="button"
                    onClick={() => void setReady(!me?.isReady)}
                    className={me?.isReady ? 'btn-secondary' : 'btn-primary px-6'}
                  >
                    <Check className="h-4 w-4" /> {me?.isReady ? "I'm not ready" : "I'm ready"}
                  </button>
                </div>
              </>
            )}
          </section>

          {isHost && (
            <PrizeConfigEditor
              config={game.game.config}
              onSave={updateConfig}
              title="Round settings"
              note="Choose calling mode and prizes. These apply to round 1."
            />
          )}
        </div>

        <aside className="min-w-0 space-y-4">
          <ChatPanel listHeightClass="h-[420px]" />
          <div className="card p-4 text-sm">
            <h3 className="font-bold text-ink">How a round works</h3>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-ink-soft">
              <li>• Numbers 1–90 are called by the server. Mark them on your ticket as they appear.</li>
              <li>• Complete a prize and hit <span className="font-semibold text-ink">Claim</span>. The server checks your ticket instantly.</li>
              <li>• Winning is decided by called numbers, not by what you marked.</li>
              <li>• New round = new ticket and fresh prizes.</li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}

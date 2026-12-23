import { useState } from 'react';
import type { PlayerView } from '@housie/shared';
import { Check, Crown, UserCheck, UserX, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react';
import { cx, initials } from '../lib/format';
import { useGameStore } from '../store/gameStore';

interface Props {
  players: PlayerView[];
  selfId: string;
  variant?: 'lobby' | 'live';
}

export function PlayerList({ players, selfId, variant = 'lobby' }: Props) {
  const setMuted = useGameStore((s) => s.setMuted);
  const kickPlayer = useGameStore((s) => s.kickPlayer);
  const [busyId, setBusyId] = useState<string | null>(null);
  const sorted = [...players].sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.label.localeCompare(b.label));

  if (variant === 'live') {
    return (
      <div className="card p-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <h3 className="text-sm font-bold text-ink">Players</h3>
          <span className="text-xs font-semibold text-ink-soft">
            {players.filter((p) => p.isConnected).length} / {players.length} online
          </span>
        </div>
        <ul className="scroll-thin max-h-56 space-y-1 overflow-y-auto pr-1">
          {sorted.map((p) => {
            const isSelf = p.id === selfId;
            return (
              <li
                key={p.id}
                className={cx(
                  'flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm',
                  isSelf ? 'bg-pine-50' : 'hover:bg-ink/[0.03]',
                )}
              >
                <span className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink/10 text-[9px] font-extrabold text-ink-soft">
                  {initials(p.nickname)}
                  <span
                    className={cx(
                      'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-cream',
                      p.isConnected ? 'bg-pine-500' : 'bg-ink/30',
                    )}
                    title={p.isConnected ? 'Online' : 'Disconnected'}
                  />
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                  {p.nickname}
                  {isSelf && <span className="ml-1 text-xs font-medium text-ink-soft">(you)</span>}
                </span>
                {p.isHost && <Crown className="h-3.5 w-3.5 text-gold-500" aria-label="Host" />}
                {p.isMuted && <VolumeX className="h-3.5 w-3.5 text-berry" aria-label="Muted" />}
                {isSelf && p.isHost && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-ink-soft">Host</span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {sorted.map((p) => {
        const isSelf = p.id === selfId;
        const busy = busyId === p.id;
        return (
          <li
            key={p.id}
            className={cx(
              'flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors',
              isSelf ? 'border-pine-200 bg-pine-50/70' : 'border-line bg-white/70',
              !p.isConnected && 'opacity-60',
            )}
          >
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-pine-600/10 text-xs font-extrabold text-pine-700">
              {initials(p.nickname)}
              <span
                className={cx(
                  'absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-cream',
                  p.isConnected ? 'bg-pine-500 text-white' : 'bg-ink/30 text-white',
                )}
                title={p.isConnected ? 'Online' : 'Disconnected'}
              >
                {p.isConnected ? <Wifi className="h-2 w-2" /> : <WifiOff className="h-2 w-2" />}
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-sm font-bold text-ink">{p.nickname}</p>
                {isSelf && <span className="pill bg-pine-100 px-1.5 py-0.5 text-[9px] text-pine-700">You</span>}
                {p.role === 'HOST' && (
                  <span className="pill bg-gold-100 px-1.5 py-0.5 text-[9px] text-gold-700">
                    <Crown className="h-2.5 w-2.5" /> Host
                  </span>
                )}
              </div>
              <p className="mt-0.5 flex items-center gap-2 text-[11px] font-semibold text-ink-soft">
                <span>{p.label}</span>
                {p.isMuted && (
                  <span className="inline-flex items-center gap-0.5 text-berry">
                    <VolumeX className="h-3 w-3" /> Muted
                  </span>
                )}
              </p>
            </div>
            {p.role !== 'HOST' ? (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusyId(p.id);
                    await setMuted(p.id, !p.isMuted);
                    setBusyId(null);
                  }}
                  className="rounded-lg p-1.5 text-ink-soft hover:bg-ink/5 hover:text-ink disabled:opacity-40"
                  title={p.isMuted ? 'Unmute player' : 'Mute player'}
                  aria-label={p.isMuted ? `Unmute ${p.nickname}` : `Mute ${p.nickname}`}
                >
                  {p.isMuted ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </button>
                {variant === 'lobby' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (!window.confirm(`Remove ${p.nickname} from the room?`)) return;
                      setBusyId(p.id);
                      await kickPlayer(p.id);
                      setBusyId(null);
                    }}
                    className="rounded-lg p-1.5 text-ink-soft hover:bg-berry/10 hover:text-berry disabled:opacity-40"
                    title="Remove from room"
                    aria-label={`Remove ${p.nickname} from room`}
                  >
                    <UserX className="h-4 w-4" />
                  </button>
                )}
              </div>
            ) : (
              <span
                className={cx(
                  'pill shrink-0',
                  p.isReady ? 'bg-pine-100 text-pine-700' : 'bg-ink/5 text-ink-soft',
                )}
              >
                {p.isReady ? (
                  <>
                    <Check className="h-3 w-3" /> Ready
                  </>
                ) : (
                  'Waiting'
                )}
              </span>
            )}
            {p.role !== 'HOST' && (
              <span
                className={cx(
                  'pill shrink-0',
                  p.isReady ? 'bg-pine-100 text-pine-700' : 'bg-ink/5 text-ink-soft',
                )}
                title={p.isReady ? 'Ready to play' : 'Not ready yet'}
              >
                {p.isReady ? <UserCheck className="h-3 w-3" /> : null}
                {p.isReady ? 'Ready' : 'Not ready'}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

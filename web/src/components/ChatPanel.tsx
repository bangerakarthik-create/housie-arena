import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ChatMessageView } from '@housie/shared';
import { CHAT_MAX_LENGTH } from '@housie/shared';
import { Send, Trophy, VolumeX } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { cx, formatClock, initials } from '../lib/format';

const MessageItem = memo(function MessageItem({
  message,
  isOwn,
  isMuted,
}: {
  message: ChatMessageView;
  isOwn: boolean;
  isMuted: boolean;
}) {
  if (message.category === 'SYSTEM_MESSAGE') {
    return (
      <li className="px-2 py-1 text-center text-[11px] font-medium text-ink-soft/80">
        {message.content}
      </li>
    );
  }
  if (message.category === 'WINNER_ANNOUNCEMENT') {
    return (
      <li className="flex justify-center py-1">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-gold-300 bg-gold-50 px-3 py-1 text-xs font-bold text-gold-700">
          <Trophy className="h-3.5 w-3.5" />
          {message.content}
        </span>
      </li>
    );
  }
  return (
    <li className={cx('flex gap-2 px-1 py-1', isOwn && 'flex-row-reverse')}>
      <span
        className={cx(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold',
          isOwn ? 'bg-pine-600 text-white' : 'bg-ink/10 text-ink-soft',
        )}
        aria-hidden="true"
      >
        {initials(message.nickname)}
      </span>
      <div className={cx('max-w-[82%]', isOwn && 'text-right')}>
        <div className={cx('flex items-center gap-1.5 text-[11px] text-ink-soft', isOwn && 'flex-row-reverse')}>
          <span className="font-bold text-ink">{isOwn ? 'You' : message.nickname}</span>
          {isMuted && <VolumeX className="h-3 w-3 text-berry" aria-label="Muted" />}
          <span className="tabular-nums opacity-70">{formatClock(message.createdAt)}</span>
        </div>
        <p
          className={cx(
            'mt-0.5 inline-block break-words rounded-2xl px-3 py-1.5 text-sm leading-snug',
            isOwn
              ? 'rounded-tr-sm bg-pine-600 text-white'
              : 'rounded-tl-sm border border-line bg-white text-ink',
          )}
        >
          {message.content}
        </p>
      </div>
    </li>
  );
});

interface Props {
  className?: string;
  listHeightClass?: string;
  autoFocus?: boolean;
}

export function ChatPanel({ className, listHeightClass = 'h-72', autoFocus = false }: Props) {
  const chat = useGameStore((s) => s.chat);
  const self = useGameStore((s) => s.self);
  const players = useGameStore((s) => s.game?.players ?? []);
  const sendChat = useGameStore((s) => s.sendChat);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const stickRef = useRef(true);

  const mutedIds = useMemo(
    () => new Set(players.filter((p) => p.isMuted).map((p) => p.id)),
    [players],
  );
  const selfMuted = Boolean(self && mutedIds.has(self.playerId));

  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [chat]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const content = text.trim();
    if (!content || sending || selfMuted) return;
    setSending(true);
    const res = await sendChat(content);
    setSending(false);
    if (res.ok) {
      setText('');
      stickRef.current = true;
    }
  };

  return (
    <div className={cx('card flex min-h-0 flex-col overflow-hidden', className)}>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h3 className="text-sm font-bold text-ink">Room chat</h3>
        <span className="text-xs font-semibold text-ink-soft">{players.filter((p) => p.isConnected).length} online</span>
      </div>
      <ul
        ref={listRef}
        onScroll={onScroll}
        className={cx('scroll-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2', listHeightClass)}
        aria-live="polite"
        aria-label="Chat messages"
      >
        {chat.length === 0 && (
          <li className="px-4 py-10 text-center text-sm text-ink-soft">
            No messages yet. Say hello to your table!
          </li>
        )}
        {chat.map((m) => (
          <MessageItem
            key={m.id}
            message={m}
            isOwn={Boolean(m.playerId && self && m.playerId === self.playerId)}
            isMuted={Boolean(m.playerId && mutedIds.has(m.playerId))}
          />
        ))}
      </ul>
      <form onSubmit={(e) => void submit(e)} className="border-t border-line p-2.5">
        {selfMuted ? (
          <p className="flex items-center justify-center gap-1.5 rounded-xl bg-berry/5 px-3 py-2.5 text-xs font-semibold text-berry">
            <VolumeX className="h-4 w-4" /> You are muted by the host.
          </p>
        ) : (
          <div className="flex items-center gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Message
            </label>
            <input
              id="chat-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={CHAT_MAX_LENGTH}
              placeholder="Type a message…"
              autoComplete="off"
              autoFocus={autoFocus}
              className="input py-2 text-sm"
            />
            <button
              type="submit"
              disabled={sending || text.trim().length === 0}
              className="btn-primary h-[42px] shrink-0 px-3.5"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        )}
        {text.length > CHAT_MAX_LENGTH - 40 && (
          <p className="mt-1 px-1 text-right text-[10px] font-semibold text-ink-soft">
            {CHAT_MAX_LENGTH - text.length} characters left
          </p>
        )}
      </form>
    </div>
  );
}

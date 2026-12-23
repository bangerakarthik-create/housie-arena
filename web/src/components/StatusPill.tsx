import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cx } from '../lib/format';

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return <Loader2 className={cx('animate-spin', className)} aria-hidden="true" />;
}

export function StatusPill({
  tone,
  children,
  pulse = false,
}: {
  tone: 'live' | 'paused' | 'ended' | 'lobby' | 'gold';
  children: ReactNode;
  pulse?: boolean;
}) {
  const tones: Record<string, string> = {
    live: 'bg-pine-100 text-pine-700',
    paused: 'bg-gold-100 text-gold-700',
    ended: 'bg-ink/10 text-ink-soft',
    lobby: 'bg-pine-50 text-pine-700',
    gold: 'bg-gold-100 text-gold-700',
  };
  return (
    <span className={cx('pill', tones[tone])}>
      {pulse && <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" /></span>}
      {children}
    </span>
  );
}

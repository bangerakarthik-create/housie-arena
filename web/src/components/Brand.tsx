import { Link } from 'react-router-dom';
import { History } from 'lucide-react';

export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0E6B5C" />
      <circle cx="10.5" cy="10.5" r="3" fill="#FBF9F4" />
      <circle cx="21.5" cy="10.5" r="3" fill="#FBF9F4" />
      <circle cx="10.5" cy="21.5" r="3" fill="#FBF9F4" />
      <circle cx="21.5" cy="21.5" r="3" fill="#C8963E" />
    </svg>
  );
}

export function Brand({ to = '/', light = false }: { to?: string; light?: boolean }) {
  return (
    <Link to={to} className="group inline-flex items-center gap-2.5">
      <LogoMark />
      <span
        className={`font-display text-[22px] font-semibold leading-none tracking-tight ${
          light ? 'text-cream' : 'text-ink'
        }`}
      >
        Housie <span className={light ? 'text-gold-300' : 'text-pine-600'}>Arena</span>
      </span>
    </Link>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-paper/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Brand />
        <nav className="flex items-center gap-1 text-sm font-semibold text-ink-soft">
          <a href="/#how-to-play" className="rounded-lg px-3 py-2 hover:bg-ink/5 hover:text-ink">
            How to play
          </a>
          <Link
            to="/history"
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 hover:bg-ink/5 hover:text-ink"
          >
            <History className="h-4 w-4" />
            <span className="hidden sm:inline">History</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function PageFooter() {
  return (
    <footer className="border-t border-line/70 py-8">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 text-xs text-ink-soft sm:flex-row sm:px-6">
        <div className="flex items-center gap-2">
          <LogoMark size={20} />
          <span>Housie Arena — private rooms, fair play, real-time fun.</span>
        </div>
        <span>Play with friends. Up to 30 players per room.</span>
      </div>
    </footer>
  );
}

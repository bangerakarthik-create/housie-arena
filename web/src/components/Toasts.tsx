import { AlertCircle, CheckCircle2, Info, Trophy, X } from 'lucide-react';
import { useUiStore, type ToastKind } from '../store/uiStore';
import { cx } from '../lib/format';

const styles: Record<ToastKind, { wrap: string; icon: string; Icon: typeof Info }> = {
  info: { wrap: 'border-line bg-cream', icon: 'text-pine-600', Icon: Info },
  success: { wrap: 'border-pine-200 bg-pine-50', icon: 'text-pine-600', Icon: CheckCircle2 },
  error: { wrap: 'border-berry/25 bg-[#FCF1EF]', icon: 'text-berry', Icon: AlertCircle },
  win: { wrap: 'border-gold-300 bg-gold-50', icon: 'text-gold-600', Icon: Trophy },
};

export function Toasts() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:right-6 lg:left-auto lg:items-end lg:px-0"
      role="region"
      aria-live="polite"
      aria-label="Notifications"
    >
      {toasts.map((t) => {
        const s = styles[t.kind];
        return (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto flex w-full max-w-sm animate-toast-in items-start gap-3 rounded-xl border px-4 py-3 shadow-lift',
              s.wrap,
            )}
          >
            <s.Icon className={cx('mt-0.5 h-5 w-5 shrink-0', s.icon)} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold leading-snug text-ink">{t.title}</p>
              {t.message && <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{t.message}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="rounded-md p-1 text-ink-soft/70 hover:bg-ink/5 hover:text-ink"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

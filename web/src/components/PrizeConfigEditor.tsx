import { useEffect, useState } from 'react';
import {
  AUTO_INTERVALS,
  PRIZE_DESCRIPTIONS,
  PRIZE_LABELS,
  type GameConfig,
  type PrizeConfig,
  type PrizeType,
} from '@housie/shared';
import { RotateCcw, Save, Settings2 } from 'lucide-react';
import type { SimpleResult } from '../store/gameStore';
import { useUiStore } from '../store/uiStore';
import { cx } from '../lib/format';

interface Props {
  config: GameConfig;
  disabled?: boolean;
  onSave: (config: GameConfig) => Promise<SimpleResult>;
  title?: string;
  note?: string;
}

function cloneConfig(c: GameConfig): GameConfig {
  return JSON.parse(JSON.stringify(c)) as GameConfig;
}

export function PrizeConfigEditor({ config, disabled = false, onSave, title = 'Round settings', note }: Props) {
  const [draft, setDraft] = useState<GameConfig>(() => cloneConfig(config));
  const [saving, setSaving] = useState(false);
  const configKey = JSON.stringify(config);
  const pushToast = useUiStore((s) => s.pushToast);

  useEffect(() => {
    setDraft(cloneConfig(config));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  const dirty = JSON.stringify(draft) !== configKey;

  const updatePrize = (type: PrizeType, patch: Partial<PrizeConfig>) => {
    setDraft((d) => ({
      ...d,
      prizes: d.prizes.map((p) => (p.type === type ? { ...p, ...patch } : p)),
    }));
  };

  const save = async () => {
    const normalized: GameConfig = {
      callMode: draft.callMode,
      autoIntervalSec: draft.autoIntervalSec,
      prizes: draft.prizes.map((p) => ({
        ...p,
        name: p.name.trim() || PRIZE_LABELS[p.type],
        maxWinners: p.sharedWinners ? Math.max(1, Math.min(30, p.maxWinners || 1)) : 1,
        mandatory: p.enabled && p.mandatory,
      })),
    };
    if (!normalized.prizes.some((p) => p.enabled)) {
      pushToast({ kind: 'error', title: 'Enable at least one prize', message: 'A round needs at least one prize to play for.' });
      return;
    }
    setSaving(true);
    const res = await onSave(normalized);
    setSaving(false);
    if (res.ok) {
      pushToast({ kind: 'success', title: 'Settings saved' });
    } else if (res.error) {
      pushToast({ kind: 'error', title: 'Could not save settings', message: res.error.message });
    }
  };

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5">
        <div className="flex items-center gap-2">
          <Settings2 className="h-4 w-4 text-pine-600" />
          <div>
            <h3 className="text-sm font-bold text-ink">{title}</h3>
            {note && <p className="text-xs text-ink-soft">{note}</p>}
          </div>
        </div>
        {dirty && !disabled && (
          <span className="pill bg-gold-100 text-gold-700">Unsaved changes</span>
        )}
      </div>

      <fieldset disabled={disabled || saving} className="min-w-0 space-y-5 p-4 disabled:opacity-60">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <span className="label">Calling mode</span>
            <div className="inline-flex rounded-xl border border-line bg-white p-1">
              {(['MANUAL', 'AUTO'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, callMode: mode }))}
                  className={cx(
                    'rounded-lg px-3 py-1.5 text-xs font-bold transition',
                    draft.callMode === mode ? 'bg-pine-600 text-white shadow-sm' : 'text-ink-soft hover:text-ink',
                  )}
                  aria-pressed={draft.callMode === mode}
                >
                  {mode === 'MANUAL' ? 'Manual' : 'Automatic'}
                </button>
              ))}
            </div>
          </div>
          {draft.callMode === 'AUTO' && (
            <div>
              <label className="label" htmlFor="cfg-interval">
                Auto-call interval
              </label>
              <select
                id="cfg-interval"
                className="input w-32 py-2"
                value={draft.autoIntervalSec}
                onChange={(e) => setDraft((d) => ({ ...d, autoIntervalSec: Number(e.target.value) }))}
              >
                {AUTO_INTERVALS.map((s) => (
                  <option key={s} value={s}>
                    Every {s} seconds
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="max-w-xs text-xs leading-relaxed text-ink-soft">
            Manual lets the host call numbers. Automatic announces one number at the chosen interval. The host can
            switch modes during a round.
          </p>
        </div>

        <div>
          <span className="label">Prizes for this round</span>
          <ul className="space-y-2">
            {draft.prizes.map((p) => (
              <li
                key={p.type}
                className={cx(
                  'rounded-xl border p-3 transition-colors',
                  p.enabled ? 'border-line bg-white' : 'border-line/70 bg-paper/50 opacity-70',
                )}
              >
                <div className="flex flex-wrap items-start gap-3">
                  <label className="mt-1 inline-flex cursor-pointer items-center">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={p.enabled}
                      onChange={(e) => updatePrize(p.type, { enabled: e.target.checked })}
                    />
                    <span className="relative h-5 w-9 rounded-full bg-ink/15 transition peer-checked:bg-pine-600 peer-focus-visible:ring-2 peer-focus-visible:ring-pine-500 peer-focus-visible:ring-offset-2 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-4" />
                    <span className="sr-only">Enable {p.name}</span>
                  </label>
                  <div className="min-w-0 flex-1 basis-52">
                    <input
                      className="input py-1.5 text-sm font-semibold"
                      value={p.name}
                      maxLength={32}
                      onChange={(e) => updatePrize(p.type, { name: e.target.value })}
                      aria-label={`Prize name for ${PRIZE_LABELS[p.type]}`}
                    />
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">{PRIZE_DESCRIPTIONS[p.type]}</p>
                  </div>
                  <div className="flex flex-wrap items-end gap-x-4 gap-y-2 pt-0.5">
                    <label className="flex flex-col">
                      <span className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-soft">
                        Winners
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={p.sharedWinners ? p.maxWinners : 1}
                        disabled={!p.sharedWinners || !p.enabled}
                        onChange={(e) =>
                          updatePrize(p.type, { maxWinners: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })
                        }
                        className="input w-16 px-2 py-1 text-center text-sm disabled:bg-paper"
                        aria-label={`Maximum winners for ${p.name}`}
                      />
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-xs font-semibold text-ink">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-line accent-pine-600"
                        checked={p.sharedWinners}
                        onChange={(e) =>
                          updatePrize(p.type, {
                            sharedWinners: e.target.checked,
                            maxWinners: e.target.checked ? Math.max(2, p.maxWinners) : 1,
                          })
                        }
                      />
                      Share on same number
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-xs font-semibold text-ink">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-line accent-pine-600"
                        checked={p.enabled && p.mandatory}
                        disabled={!p.enabled}
                        onChange={(e) => updatePrize(p.type, { mandatory: e.target.checked })}
                      />
                      Required to finish round
                    </label>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 px-1 text-[11px] leading-relaxed text-ink-soft">
            A round ends automatically once every required prize has a winner (or when the host ends it). "Share on
            same number" lets several players win if they complete the prize on the same announcement, up to the
            winner limit.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
          {dirty && (
            <button
              type="button"
              onClick={() => setDraft(cloneConfig(config))}
              className="btn-ghost btn-sm"
              disabled={saving}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => void save()}
            disabled={!dirty || saving || disabled}
            className="btn-primary btn-sm"
          >
            <Save className="h-3.5 w-3.5" /> {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </fieldset>
      {disabled && <div className="border-t border-line bg-paper/60 px-4 py-2 text-[11px] text-ink-soft">Settings unlock between rounds.</div>}
    </section>
  );
}

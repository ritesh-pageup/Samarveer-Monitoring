'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { RotateCcw } from 'lucide-react';
import { saveSettingsAction } from '@/app/actions';
import { toast } from '@/components/Toaster';

// Settings form: one card per group; Save sends only what changed; "Use default" puts a setting back to the env
// file / built-in value.

const input = 'w-[140px] rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text tabular-nums focus:border-light-primary focus:outline-none';

function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[24px] w-[44px] shrink-0 items-center rounded-full transition-colors ${checked ? 'bg-light-primary' : 'bg-[#D0D5DD]'}`}>
      <span className={`inline-block h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[23px]' : 'translate-x-[3px]'}`} />
    </button>
  );
}

export default function SettingsForm({ settings }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const initial = useMemo(() => Object.fromEntries(settings.map((s) => [s.key, s.value])), [settings]);
  const [values, setValues] = useState(initial);
  const [resets, setResets] = useState(new Set());
  const changed = settings.filter((s) => values[s.key] !== initial[s.key] || resets.has(s.key));
  // Checked as you type (the server checks again on save): a whole number inside the setting's range.
  const problem = (s, v) => {
    if (s.type !== 'int') return null;
    const n = Number(v);
    return v === '' || !Number.isInteger(n) || n < s.min || n > s.max ? `Allowed: ${s.min}–${s.max}${s.unit ? ` ${s.unit}` : ''}` : null;
  };
  const invalid = changed.filter((s) => !resets.has(s.key) && problem(s, values[s.key]));
  const groups = [...new Set(settings.map((s) => s.group))];
  const set = (k, v) => { setValues((x) => ({ ...x, [k]: v })); setResets((r) => { const n = new Set(r); n.delete(k); return n; }); };
  const save = () => start(async () => {
    const changes = Object.fromEntries(changed.map((s) => [s.key, resets.has(s.key) ? null : values[s.key]]));
    const r = await saveSettingsAction(changes);
    toast(r.message, r.ok ? 'info' : 'error');
    if (r.ok) { setResets(new Set()); router.refresh(); }
  });
  return (
    // pb: room for the sticky save bar, so it never covers the last setting
    <div className="flex flex-col gap-lg pb-[96px]">
      {groups.map((g) => (
        <section key={g} className="bg-light-surface border border-light-border rounded-lg" aria-labelledby={`g-${g}`}>
          <h2 id={`g-${g}`} className="px-lg pt-lg pb-sm font-title text-[17px] font-semibold text-light-text">{g}</h2>
          <ul className="divide-y divide-light-border">
            {settings.filter((s) => s.group === g).map((s) => {
              const v = values[s.key];
              const willReset = resets.has(s.key);
              const err = willReset ? null : problem(s, v);
              return (
                <li key={s.key} className="px-lg py-md grid grid-cols-1 md:grid-cols-[1fr_auto] gap-md items-center">
                  <div className="min-w-0">
                    <p className="font-label text-label-lg text-light-text">{s.label}</p>
                    <p className="font-body text-body-sm text-light-text-muted">{s.help}</p>
                    <p className="mt-xs font-body text-[11px] text-light-text-muted">
                      {willReset ? `Goes back to ${s.fallback} when you save` : s.source === 'panel'
                        ? `${String(s.value) === String(s.fallback) ? 'Saved in the panel (same as the default)' : `Changed in the panel · default ${s.fallback}`}${s.updatedBy ? ` · by ${s.updatedBy}` : ''}${s.updatedAtText ? ` · ${s.updatedAtText}` : ''}`
                        : s.source === 'env' ? 'From the server settings (env file): change it here to override' : 'Default'}
                    </p>
                  </div>
                  <div className="flex items-center gap-sm md:justify-end">
                    {s.type === 'bool' ? <Toggle checked={v === 'true'} onChange={(c) => set(s.key, c ? 'true' : 'false')} label={s.label} />
                      : s.type === 'time' ? <input type="time" value={v} onChange={(e) => set(s.key, e.target.value)} aria-label={s.label} className={input} />
                        : (
                          <span className="inline-flex flex-col items-end gap-[2px]">
                            <span className="inline-flex items-center gap-sm">
                              <input type="number" value={v} min={s.min} max={s.max} step={1} onChange={(e) => set(s.key, e.target.value)}
                                aria-label={`${s.label} (${s.min}–${s.max}${s.unit ? ` ${s.unit}` : ''})`} aria-invalid={err ? true : undefined}
                                aria-describedby={`r-${s.key}`} className={`${input} ${err ? 'border-light-danger ring-1 ring-light-danger' : ''}`} />
                              <span className="font-body text-body-sm text-light-text-muted w-[56px]">{s.unit}</span>
                            </span>
                            <span id={`r-${s.key}`} className={`font-body text-[11px] ${err ? 'text-light-danger' : 'text-light-text-muted'}`}>{err ?? `${s.min}–${s.max}`}</span>
                          </span>
                        )}
                    {s.source === 'panel' && !willReset && (
                      <button type="button" title={`Use the default (${s.fallback})`} aria-label={`Use the default for ${s.label}`}
                        onClick={() => { setValues((x) => ({ ...x, [s.key]: s.fallback })); setResets((r) => new Set(r).add(s.key)); }}
                        className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md text-light-text-muted hover:bg-light-surface-muted"><RotateCcw className="w-base h-base" aria-hidden="true" /></button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <div className="fixed bottom-0 left-0 md:left-[248px] right-0 z-30 bg-light-surface/95 backdrop-blur border-t border-light-border px-base md:px-2xl py-md flex items-center justify-between gap-md no-print">
        <span className={`font-body text-body-md ${invalid.length ? 'text-light-danger' : 'text-light-text-muted'}`} role="status">
          {invalid.length ? `Fix ${invalid.length} value${invalid.length === 1 ? '' : 's'} outside the allowed range` : changed.length ? `${changed.length} unsaved change${changed.length === 1 ? '' : 's'}` : 'All changes saved'}
        </span>
        <div className="flex gap-sm">
          <button type="button" disabled={!changed.length || pending} onClick={() => { setValues(initial); setResets(new Set()); }}
            className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted disabled:opacity-50">Discard</button>
          <button type="button" disabled={!changed.length || invalid.length > 0 || pending} onClick={save}
            className="px-base py-sm rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90 disabled:bg-light-surface-muted disabled:text-light-text-muted disabled:border disabled:border-light-border disabled:cursor-not-allowed">{pending ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
    </div>
  );
}

'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, X } from 'lucide-react';
import { acknowledgeAlertAction, acknowledgePersonAlertAction, assignDeviceToEmployeeAction, unassignDeviceAction } from '@/app/actions';
import { toast } from '@/components/Toaster';
import SearchSelect from '@/components/SearchSelect';

// Employee -> Devices and Alerts & audit: dialogs, acknowledge, audit filters, range picker.

const btnLight = 'px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted disabled:opacity-50';
const btnDark = 'px-base py-sm rounded-md bg-light-text text-light-surface font-label text-label-md hover:opacity-90 disabled:opacity-50';
const segBox = 'inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]';
const segBtn = (on) => `px-md py-xs rounded-md font-label text-label-md whitespace-nowrap ${on ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`;

/**
 * [pending, run(fn, after)]: pending only while the server action runs. The page refresh after it happens in a
 * background transition: it can take a few seconds from the VPS and must not keep every button disabled.
 */
function useAction() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [, startRefresh] = useTransition();
  const run = async (fn, after) => {
    setPending(true);
    try {
      const r = await fn();
      toast(r.message, r.ok ? 'info' : 'error');
      if (r.ok) { after?.(); startRefresh(() => router.refresh()); }
      return r;
    } catch {
      toast('Something went wrong. Try again.', 'error');
      return null;
    } finally {
      setPending(false);
    }
  };
  return [pending, run];
}

function Dialog({ title, children, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector('textarea, input, button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-base" onMouseDown={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] bg-light-surface rounded-lg border border-light-border shadow-[0_24px_48px_rgba(16,24,40,0.2)] p-lg flex flex-col gap-base">
        <div className="flex items-center justify-between gap-sm">
          <h2 className="font-title text-[17px] font-semibold text-light-text">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex items-center justify-center w-2xl h-2xl rounded-md text-light-text-muted hover:bg-light-surface-muted"><X className="w-base h-base" aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function NoteField({ value, onChange, placeholder }) {
  return (
    <label className="flex flex-col gap-xs">
      <span className="font-label text-label-md text-light-text">Note <span className="font-body text-light-text-muted">(optional)</span></span>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={2} maxLength={300} placeholder={placeholder}
        className="rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text focus:border-light-primary focus:outline-none" />
    </label>
  );
}

/** "Assign another PC": pick any PC (moving it from whoever has it), optional note. */
export function AssignPcButton({ employeeId, name, pcs }) {
  const [open, setOpen] = useState(false);
  const [pc, setPc] = useState('');
  const [note, setNote] = useState('');
  const [pending, run] = useAction();
  const chosen = pcs.find((p) => p.id === pc);
  return (
    <>
      <button type="button" onClick={() => { setPc(''); setNote(''); setOpen(true); }} className={btnLight}>Assign another PC</button>
      {open && (
        <Dialog title={`Assign a PC to ${name}`} onClose={() => setOpen(false)}>
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-md text-light-text">PC</span>
            <SearchSelect ariaLabel="PC" allLabel="Choose a PC" placeholder="Search PC or employee" emptyText="No PC matches" value={pc} onChange={setPc}
              options={pcs.map((p) => ({ value: p.id, label: p.name, hint: p.assignee ? `now: ${p.assignee}` : 'not assigned' }))} />
          </label>
          {chosen?.assignee && <p className="font-body text-body-sm text-status-idle-text">{chosen.name} is assigned to {chosen.assignee} now: it moves to {name}, and its time from now on counts for {name}.</p>}
          <NoteField value={note} onChange={setNote} placeholder="e.g. New laptop issued" />
          <div className="flex justify-end gap-sm">
            <button type="button" onClick={() => setOpen(false)} className={btnLight}>Cancel</button>
            <button type="button" disabled={!pc || pending} onClick={() => run(() => assignDeviceToEmployeeAction(pc, employeeId, note), () => setOpen(false))} className={btnDark}>
              {pending ? 'Assigning…' : 'Assign'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function UnassignButton({ deviceId, pcName, name }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [pending, run] = useAction();
  return (
    <>
      <button type="button" onClick={() => { setNote(''); setOpen(true); }} className={btnLight}>Unassign</button>
      {open && (
        <Dialog title={`Unassign ${pcName}?`} onClose={() => setOpen(false)}>
          <p className="font-body text-body-md text-light-text">
            {pcName} keeps reporting whether it is online, but its time no longer counts for {name}, and screenshots and live view stop until it is assigned again. Past time stays with {name}.
          </p>
          <NoteField value={note} onChange={setNote} placeholder="e.g. Laptop returned to IT" />
          <div className="flex justify-end gap-sm">
            <button type="button" onClick={() => setOpen(false)} className={btnLight}>Cancel</button>
            <button type="button" disabled={pending} onClick={() => run(() => unassignDeviceAction(deviceId, note), () => setOpen(false))}
              className="px-base py-sm rounded-md bg-light-danger text-light-on-danger font-label text-label-md hover:opacity-90 disabled:opacity-50">
              {pending ? 'Unassigning…' : 'Unassign'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function CopyId({ value }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" title="Copy device ID" aria-label="Copy device ID"
      onClick={async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { toast('Could not copy', 'error'); } }}
      className="inline-flex items-center gap-xs font-mono text-[13px] text-light-text hover:text-light-primary">
      {value.slice(0, 4)}…{value.slice(-4)}{done ? <Check className="w-[14px] h-[14px] text-status-working-text" aria-hidden="true" /> : <Copy className="w-[14px] h-[14px] text-light-text-muted" aria-hidden="true" />}
    </button>
  );
}

/** Alerts: Open / All, Acknowledge (with an optional note for person alerts). rows are pre-formatted by the server. */
export function PersonAlertList({ employeeId, rows, subtitle = 'Raised by the rules for this person and their PCs · newest first' }) {
  const [tab, setTab] = useState(rows.some((r) => r.open) ? 'open' : 'all');
  const [acking, setAcking] = useState(null);
  const [note, setNote] = useState('');
  const [pending, run] = useAction();
  // Per alert: only the clicked one waits; once acknowledged it says so at once (before the refreshed list arrives).
  const [busy, setBusy] = useState(null);
  const [done, setDone] = useState(() => new Set());
  const keyOf = (r) => r.rowKey ?? r.key;
  const ackRow = async (r, fn, after) => {
    setBusy(keyOf(r));
    const res = await run(fn, after);
    setBusy(null);
    if (res?.ok) setDone((cur) => new Set(cur).add(keyOf(r)));
  };
  const list = tab === 'open' ? rows.filter((r) => r.open) : rows;
  const ack = (r) => {
    if (r.alertId) ackRow(r, () => acknowledgeAlertAction(r.alertId));
    else { setNote(''); setAcking(r); }
  };
  return (
    <section className="bg-light-surface border border-light-border rounded-lg p-lg flex flex-col gap-base" aria-labelledby="pa-h">
      <div className="flex flex-wrap items-start justify-between gap-sm">
        <div>
          <h2 id="pa-h" className="font-title text-[17px] font-semibold text-light-text">Alerts</h2>
          <p className="font-body text-body-sm text-light-text-muted">{subtitle}</p>
        </div>
        <div role="tablist" aria-label="Alerts filter" className={segBox}>
          {[['open', `Open ${rows.filter((r) => r.open).length}`], ['all', `All ${rows.length}`]].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segBtn(tab === k)}>{l}</button>
          ))}
        </div>
      </div>
      {list.length === 0 ? (
        <p className="py-lg text-center font-body text-body-md text-light-text-muted">{tab === 'open' ? 'Nothing open. All alerts in this period are acknowledged.' : 'No alerts in this period.'}</p>
      ) : (
        <ul className="flex flex-col">
          {list.map((r) => (
            <li key={r.rowKey ?? r.key} className={`grid grid-cols-[108px_1fr] md:grid-cols-[120px_1fr_auto] items-center gap-x-md gap-y-xs px-md py-md rounded-md border-b border-light-border last:border-b-0 ${r.open ? 'bg-light-surface-muted/70' : ''}`}>
              <span className="font-label text-label-md text-light-text tabular-nums">{r.when}</span>
              <span className="flex items-start gap-sm min-w-0">
                <span className={`mt-[6px] w-[8px] h-[8px] rounded-full shrink-0 ${r.tone === 'danger' ? 'bg-fill-offline' : 'bg-fill-idle'}`} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-label text-label-lg text-light-text">{r.title}</span>
                  <span className="block font-body text-body-sm text-light-text-muted">{r.sub}</span>
                </span>
              </span>
              <span className="col-span-2 md:col-span-1 md:justify-self-end">
                {r.open && done.has(keyOf(r)) ? (
                  <span className="inline-flex items-center gap-xs font-body text-body-sm text-light-text-muted"><Check className="w-[14px] h-[14px] text-status-working-text" aria-hidden="true" />Acknowledged just now</span>
                ) : r.open ? (
                  <button type="button" disabled={busy === keyOf(r)} onClick={() => ack(r)} className={`${btnDark} py-xs`}>{busy === keyOf(r) ? 'Acknowledging…' : 'Acknowledge'}</button>
                ) : r.ackText ? (
                  <span className="inline-flex items-center gap-xs font-body text-body-sm text-light-text-muted"><Check className="w-[14px] h-[14px] text-status-working-text" aria-hidden="true" />{r.ackText}</span>
                ) : <span className="font-body text-body-sm text-light-text-muted">{r.closedText}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {acking && (
        <Dialog title="Acknowledge alert" onClose={() => setAcking(null)}>
          <p className="font-body text-body-md text-light-text"><span className="font-label">{acking.title}</span> · {acking.when}</p>
          <NoteField value={note} onChange={setNote} placeholder="e.g. On leave, informed the manager" />
          <div className="flex justify-end gap-sm">
            <button type="button" onClick={() => setAcking(null)} className={btnLight}>Cancel</button>
            <button type="button" disabled={pending} onClick={() => ackRow(acking, () => acknowledgePersonAlertAction(acking.employeeId ?? employeeId, acking.key, note), () => setAcking(null))} className={btnDark}>
              {pending ? 'Acknowledging…' : 'Acknowledge'}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

const AUDIT_TABS = [['all', 'All actions'], ['live', 'Live view'], ['shots', 'Screenshots'], ['changes', 'Changes']];
const inTab = (r, t) => t === 'all' || (t === 'live' && r.category === 'Live view') || (t === 'shots' && r.category === 'Screenshot')
  || (t === 'changes' && ['Edit', 'Assignment', 'Enable/Disable', 'Uninstall'].includes(r.category));

/** Audit log with All / Live view / Screenshots / Changes and "Load more" (10 at a time). */
export function PersonAudit({ rows, rangeLabel, subtitle = 'Every admin action on this person’s record and PCs · newest first' }) {
  const [tab, setTab] = useState('all');
  const [shown, setShown] = useState(10);
  const list = useMemo(() => rows.filter((r) => inTab(r, tab)), [rows, tab]);
  const th = 'px-md py-sm text-left font-body text-body-sm text-light-text-muted font-normal whitespace-nowrap';
  return (
    <section className="bg-light-surface border border-light-border rounded-lg p-lg flex flex-col gap-base" aria-labelledby="au-h">
      <div className="flex flex-wrap items-start justify-between gap-sm">
        <div>
          <h2 id="au-h" className="font-title text-[17px] font-semibold text-light-text">Audit log</h2>
          <p className="font-body text-body-sm text-light-text-muted">{subtitle}</p>
        </div>
        <div role="tablist" aria-label="Audit filter" className={`${segBox} overflow-x-auto max-w-full`}>
          {AUDIT_TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setShown(10); }} className={segBtn(tab === k)}>{l}</button>)}
        </div>
      </div>
      <div className="overflow-x-auto rounded-md border border-light-border">
        <table className="w-full border-collapse min-w-[720px]">
          <thead className="bg-light-surface-muted/70"><tr>
            <th scope="col" className={th}>When</th><th scope="col" className={th}>Who</th><th scope="col" className={th}>Action</th>
            <th scope="col" className={th}>Details</th><th scope="col" className={th}>IP</th>
          </tr></thead>
          <tbody className="divide-y divide-light-border">
            {list.length === 0 && <tr><td colSpan={5} className="px-md py-lg text-center font-body text-body-md text-light-text-muted">No admin actions in this period.</td></tr>}
            {list.slice(0, shown).map((r) => (
              <tr key={r.id}>
                <td className="px-md py-md font-label text-label-md text-light-text tabular-nums whitespace-nowrap">{r.whenText}</td>
                <td className="px-md py-md font-body text-body-md text-light-text-muted whitespace-nowrap">{r.who}</td>
                <td className="px-md py-md"><span className={`inline-block px-sm py-[1px] rounded font-label text-label-sm whitespace-nowrap ${r.isDanger ? 'bg-status-offline-bg text-status-offline-text' : 'bg-light-surface-muted text-light-text border border-light-border'}`}>{r.action}</span></td>
                <td className="px-md py-md font-body text-body-md text-light-text">{r.deviceId ? <Link href={`/devices/${r.deviceId}`} className="hover:text-light-primary">{r.details}</Link> : r.details}</td>
                <td className="px-md py-md font-body text-body-md text-light-text-muted tabular-nums whitespace-nowrap">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <span className="font-body text-body-sm text-light-text-muted">{`Showing ${Math.min(shown, list.length)} of ${list.length} in ${rangeLabel}`}</span>
        {shown < list.length && <button type="button" onClick={() => setShown((n) => n + 25)} className="font-label text-label-md text-light-primary hover:underline">Load more</button>}
      </div>
    </section>
  );
}

/** Last 7 / 30 / 90 days, ‹ › to step back a whole window. URL: ?tab=alerts&ar=7|30|90&ao=<windows back> */
export function RangePicker({ days, offset, label, tab = 'alerts', defaultDays = 30 }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const go = (patch) => {
    const next = new URLSearchParams(sp.toString());
    if (tab) next.set('tab', tab);
    for (const [k, v] of Object.entries(patch)) { if (v && v !== '0' && !(k === 'ar' && v === String(defaultDays))) next.set(k, v); else next.delete(k); }
    router.push(`${pathname}?${next}`, { scroll: false });
  };
  const btn = 'inline-flex items-center justify-center w-[40px] h-[40px] text-light-text-muted hover:bg-light-surface-muted disabled:opacity-40 disabled:pointer-events-none';
  return (
    <div className="inline-flex items-stretch rounded-md border border-light-border bg-light-surface overflow-hidden no-print">
      <button type="button" aria-label="Earlier" onClick={() => go({ ao: String(offset + 1) })} className={btn}><ChevronLeft className="w-base h-base" aria-hidden="true" /></button>
      <label className="relative flex items-center gap-sm px-md border-x border-light-border font-label text-label-lg text-light-text cursor-pointer whitespace-nowrap">
        <CalendarDays className="w-base h-base text-light-text-muted" aria-hidden="true" />{label}
        <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" />
        <select aria-label="Period" value={String(days)} onChange={(e) => go({ ar: e.target.value, ao: '0' })} className="absolute inset-0 opacity-0 cursor-pointer">
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select>
      </label>
      <button type="button" aria-label="Later" disabled={offset === 0} onClick={() => go({ ao: String(offset - 1) })} className={btn}><ChevronRight className="w-base h-base" aria-hidden="true" /></button>
    </div>
  );
}

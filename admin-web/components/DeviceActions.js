'use client';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useMemo, useState, useTransition } from 'react';
import { AlertTriangle, Check, Copy, KeyRound, Search, X } from 'lucide-react';
import { archiveDeviceAction, requestScreenshotAction, restoreDeviceAction, saveDeviceAction, toggleDeviceAction } from '@/app/actions';
import { toast } from './Toaster';

// Device actions + dialogs shared by the Devices grid and the device detail page
// (design: UI-example DeviceModals.tsx, App.tsx handlers), wired to the real server actions.

const overlay = 'fixed inset-0 z-50 bg-dark-bg/60 flex items-center justify-center p-base';
const panel = 'bg-light-surface border border-light-border rounded-lg shadow-[0_12px_32px_rgba(16,24,40,0.18)] w-full overflow-hidden';
const input = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text focus:border-light-primary focus:outline-none focus:ring-1 focus:ring-light-primary';
const btnSecondary = 'px-base py-sm rounded bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted disabled:opacity-50';
const btnPrimary = 'px-base py-sm rounded bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-50';

function DialogHeader({ title, icon, onClose }) {
  return (
    <div className="px-xl py-base border-b border-light-border flex items-center justify-between">
      <div className="flex items-center gap-sm">{icon}<h2 className="font-title text-title-md text-light-text">{title}</h2></div>
      <button type="button" onClick={onClose} aria-label="Close" className="text-light-text-muted hover:text-light-text"><X className="w-lg h-lg" aria-hidden="true" /></button>
    </div>
  );
}

function EditDeviceModal({ device, employees, onClose, onSaved }) {
  const [query, setQuery] = useState('');
  const [employeeId, setEmployeeId] = useState(device.employeeId || '');
  const [location, setLocation] = useState(device.location || '');
  const [tagsText, setTagsText] = useState(device.tags.join(', '));
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const isUnassigned = !device.employeeId;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? employees.filter((e) => e.name.toLowerCase().includes(q) || (e.employeeNo || '').toLowerCase().includes(q)) : employees;
    const cur = employees.find((e) => e.id === employeeId);
    return cur && !list.includes(cur) ? [cur, ...list.slice(0, 199)] : list.slice(0, 200);
  }, [employees, query, employeeId]);
  const chosen = employees.find((e) => e.id === employeeId);

  const submit = (e) => {
    e.preventDefault();
    setError('');
    start(async () => {
      const r = await saveDeviceAction({ deviceId: device.id, employeeId: employeeId || null, location, tags: tagsText });
      if (!r.ok) { setError(r.message); return; }
      onSaved(r);
    });
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={`Edit ${device.pcName}`} className={overlay}>
      <div className={`${panel} max-w-[512px]`}>
        <DialogHeader title={isUnassigned ? `Assign ${device.pcName}` : `Edit ${device.pcName}`} onClose={onClose} />
        <form onSubmit={submit} className="p-xl flex flex-col gap-base">
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-sm text-light-text-muted">Employee</span>
            <div className="relative">
              <Search className="w-base h-base text-light-text-muted absolute left-md top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or employee no"
                aria-label="Search employees" className={`${input} w-full pl-3xl`} />
            </div>
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} size={6} aria-label="Employee" className={`${input} w-full`}>
              {!device.employeeId && <option value="">— Not assigned —</option>}
              {shown.map((e) => (
                <option key={e.id} value={e.id}>{e.name}{e.employeeNo ? ` (${e.employeeNo})` : ''}{e.designation ? ` · ${e.designation}` : ''}</option>
              ))}
            </select>
            <span className="font-body text-body-sm text-light-text-muted">
              {chosen ? `Department: ${chosen.designation || 'No designation'} (from Samarveer)` : 'Screenshots and live view start once an employee is assigned.'}
            </span>
          </div>
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-sm text-light-text-muted">Desk / location</span>
            <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} placeholder="e.g. Accounts desk, 2nd floor" className={input} />
          </label>
          <label className="flex flex-col gap-xs">
            <span className="font-label text-label-sm text-light-text-muted">Tags (comma separated)</span>
            <input type="text" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="Ground floor, Laptop" className={input} />
          </label>
          {error && <p role="alert" className="font-body text-body-sm text-light-danger">{error}</p>}
          <div className="flex items-center justify-end gap-sm pt-sm border-t border-light-border">
            <button type="button" onClick={onClose} className={btnSecondary}>Cancel</button>
            <button type="submit" disabled={pending} className={btnPrimary}>{pending ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UninstallCodeModal({ device, code, expiresAt, onClose }) {
  const [copied, setCopied] = useState(false);
  const until = new Date(expiresAt).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
  return (
    <div role="dialog" aria-modal="true" aria-label={`Uninstall code for ${device.pcName}`} className={overlay}>
      <div className={`${panel} max-w-[448px]`}>
        <DialogHeader title="Uninstall code" icon={<KeyRound className="w-base h-base text-light-primary" aria-hidden="true" />} onClose={onClose} />
        <div className="p-xl flex flex-col gap-base">
          <p className="font-body text-body-md text-light-text-muted">
            On <span className="font-label text-light-text">{device.pcName}</span>, run <span className="font-mono text-mono-sm">uninstall-agent.cmd</span> as
            administrator and enter this one-time code. It works once, only for this PC, until {until} IST.
          </p>
          <div className="bg-light-surface-muted border border-light-border rounded-md px-base py-lg flex items-center justify-between gap-base">
            <span className="font-mono text-headline-md tracking-widest text-light-text select-all">{code}</span>
            <button type="button" onClick={() => { navigator.clipboard?.writeText(code).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
              className="inline-flex items-center gap-xs px-md py-sm rounded bg-light-surface border border-light-border font-label text-label-sm text-light-text hover:bg-light-bg">
              {copied ? <><Check className="w-base h-base text-status-working-text" aria-hidden="true" /><span>Copied</span></>
                : <><Copy className="w-base h-base" aria-hidden="true" /><span>Copy</span></>}
            </button>
          </div>
          <div className="flex justify-end"><button type="button" onClick={onClose} className={btnPrimary}>Done</button></div>
        </div>
      </div>
    </div>
  );
}

function ConfirmDialog({ title, body, confirmLabel, danger, typeToConfirm, onConfirm, onClose }) {
  const [typed, setTyped] = useState('');
  const [pending, start] = useTransition();
  const ok = !typeToConfirm || typed.trim() === typeToConfirm;
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className={overlay}>
      <div className={`${panel} max-w-[448px]`}>
        <DialogHeader title={title} icon={danger ? <AlertTriangle className="w-base h-base text-light-danger" aria-hidden="true" /> : null} onClose={onClose} />
        <div className="p-xl flex flex-col gap-base">
          <div className="font-body text-body-md text-light-text-muted flex flex-col gap-sm">{body}</div>
          {typeToConfirm && (
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-sm text-light-text-muted">Type <span className="font-mono text-light-text">{typeToConfirm}</span> to confirm</span>
              <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} className={input} autoFocus />
            </label>
          )}
          <div className="flex items-center justify-end gap-sm pt-sm border-t border-light-border">
            <button type="button" onClick={onClose} className={btnSecondary}>Cancel</button>
            <button type="button" disabled={!ok || pending} onClick={() => start(async () => { await onConfirm(); onClose(); })}
              className={danger ? 'px-base py-sm rounded bg-light-danger text-light-on-danger font-label text-label-md hover:opacity-90 disabled:opacity-50' : btnPrimary}>
              {pending ? 'Working…' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Handlers for the actions menu and the dialogs they open. `afterArchive` lets the detail page leave the page. */
export function useDeviceActions({ employees, afterArchive } = {}) {
  const router = useRouter();
  const [editing, setEditing] = useState(null);
  const [uninstall, setUninstall] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [, start] = useTransition();
  const report = (r) => { toast(r.message, r.ok ? 'info' : 'error'); router.refresh(); return r; };

  const actions = {
    view: (d) => router.push(`/devices/${d.id}`),
    live: (d) => router.push(`/devices/${d.id}/live`),
    edit: (d) => setEditing(d),
    requestScreenshot: (d) => start(async () => report(await requestScreenshotAction(d.id))),
    toggleDisable: (d) => setConfirm({
      title: d.disabled ? `Enable ${d.pcName}?` : `Disable ${d.pcName}?`,
      body: d.disabled
        ? <p>The agent can report again from its next heartbeat.</p>
        : <p>The agent&apos;s token stops working: no heartbeats, events or screenshots are accepted until you enable it again.</p>,
      confirmLabel: d.disabled ? 'Enable' : 'Disable',
      danger: !d.disabled,
      onConfirm: async () => report(await toggleDeviceAction(d.id, !d.disabled)),
    }),
    uninstallCode: (d) => setConfirm({
      title: `Uninstall code for ${d.pcName}`,
      body: <p>Creates a one-time code (valid 60 minutes) that allows uninstalling the agent from this PC. Any earlier code for this PC stops working. This is recorded in the audit log.</p>,
      confirmLabel: 'Create code',
      onConfirm: async () => {
        const res = await fetch(`/api/devices/${d.id}/uninstall-code`, { method: 'POST' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.success) { toast(body.message || `Could not create the code (${res.status})`, 'error'); return; }
        setUninstall({ device: d, code: body.data.code, expiresAt: body.data.expiresAt });
        router.refresh();
      },
    }),
    restore: (d) => setConfirm({
      title: `Restore ${d.pcName}?`,
      body: d.archived ? (
        <>
          <p>The PC comes back in the Devices list, and its agent may register again.</p>
          <p>Archiving revoked its old token, so install the agent on the PC again (install-agent.cmd) to resume monitoring.{d.employeeName ? ` It is still assigned to ${d.employeeName}.` : ''}</p>
        </>
      ) : <p>Monitoring resumes: the agent can report again from its next heartbeat.{d.employeeName ? ` It is still assigned to ${d.employeeName}.` : ''}</p>,
      confirmLabel: 'Restore',
      onConfirm: async () => report(await restoreDeviceAction(d.id)),
    }),
    archive: (d) => setConfirm({
      title: `Archive ${d.pcName}?`,
      body: (
        <>
          <p>The PC moves to Devices → Archived &amp; disabled, and its agent can no longer report or register again until you restore it there.</p>
          <p>Its history stays for reports and the audit log. Uninstall the agent from the PC first (Uninstall code).</p>
        </>
      ),
      confirmLabel: 'Archive device',
      danger: true,
      typeToConfirm: d.pcName,
      onConfirm: async () => { const r = report(await archiveDeviceAction(d.id)); if (r.ok) afterArchive?.(); },
    }),
  };

  const modals = (
    <>
      {editing && (
        <EditDeviceModal device={editing} employees={employees || []} onClose={() => setEditing(null)}
          onSaved={(r) => { setEditing(null); report(r); }} />
      )}
      {uninstall && <UninstallCodeModal {...uninstall} onClose={() => setUninstall(null)} />}
      {confirm && <ConfirmDialog {...confirm} onClose={() => setConfirm(null)} />}
    </>
  );
  return { actions, modals };
}

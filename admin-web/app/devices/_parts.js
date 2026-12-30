'use client';
import { usePathname } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal, RotateCcw, Search } from 'lucide-react';
import { useDeviceActions } from '@/components/DeviceActions';
import { usePendingNav } from '@/components/PendingNav';

// Devices list: view switch, filters, sort, and the row / card actions (assign, "…" menu) on the existing device
// dialogs. Row buttons send a window event; one ActionsHost on the page opens the dialog.

const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
const EVENT = 'devices:action';

function usePush(params) {
  const router = useRouter();
  const pathname = usePathname();
  const nav = usePendingNav(); // inside the list: the list dims while the new one loads
  return (patch) => {
    const next = { ...params, ...patch };
    if (!('page' in patch)) delete next.page;
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    const href = qs.size ? `${pathname}?${qs}` : pathname;
    if (nav) nav.navigate(href); else router.push(href);
  };
}

export function ViewSwitch({ params, view }) {
  const push = usePush(params);
  return (
    <div role="tablist" aria-label="View" className="inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px] no-print">
      {[['cards', 'Cards'], ['table', 'Table']].map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => push({ view: k === 'cards' ? '' : k, page: params.page ?? '' })}
          className={`px-base py-xs rounded-md font-label text-label-md ${view === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>{l}</button>
      ))}
    </div>
  );
}

function Select({ label, value, onChange, options }) {
  const current = options.find(([v]) => v === value)?.[1] ?? 'All';
  return (
    <label className="relative inline-flex items-center">
      <span aria-hidden="true" className={`${box} pr-2xl whitespace-nowrap`}><span className="text-light-text-muted">{label}</span> <span className="font-semibold">{current}</span></span>
      <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="absolute inset-0 w-full opacity-0 cursor-pointer">
        {options.map(([v, l]) => <option key={v || 'all'} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

export function DeviceFilters({ params, departments, hasNoDepartment, branches, hasNoBranch, osList, agents }) {
  const push = usePush(params);
  const [q, setQ] = useState(params.q ?? '');
  const timer = useRef(null);
  useEffect(() => { setQ(params.q ?? ''); }, [params.q]);
  const filtered = ['q', 'dept', 'branch', 'os', 'agent'].some((k) => params[k]);
  return (
    <div className="flex flex-wrap items-center gap-sm">
      <label className="relative flex items-center w-full sm:w-[260px]">
        <Search className="absolute left-md w-base h-base text-light-text-muted pointer-events-none" aria-hidden="true" />
        <input type="search" value={q} placeholder="Search PC or employee" aria-label="Search PC or employee" className={`${box} w-full pl-2xl`}
          onChange={(e) => { const v = e.target.value; setQ(v); clearTimeout(timer.current); timer.current = setTimeout(() => push({ q: v.trim() }), 300); }} />
      </label>
      <Select label="Department" value={params.dept ?? ''} onChange={(v) => push({ dept: v })}
        options={[['', 'All'], ...departments.map((d) => [d.id, d.name]), ...(hasNoDepartment ? [['none', 'No department']] : [])]} />
      <Select label="Branch" value={params.branch ?? ''} onChange={(v) => push({ branch: v })}
        options={[['', 'All'], ...branches.map((b) => [b.id, b.name]), ...(hasNoBranch ? [['none', 'No branch']] : [])]} />
      <Select label="OS" value={params.os ?? ''} onChange={(v) => push({ os: v })} options={[['', 'All'], ...osList.map((o) => [o, o])]} />
      <Select label="Agent" value={params.agent ?? ''} onChange={(v) => push({ agent: v })}
        options={[['', 'All'], ['update', 'Update needed'], ...agents.map((a) => [a, `v${a}`])]} />
      {filtered && (
        <button type="button" onClick={() => { setQ(''); push({ q: '', dept: '', branch: '', os: '', agent: '' }); }}
          className="inline-flex items-center gap-xs px-md py-sm rounded-md font-label text-label-md text-light-text-muted hover:text-light-text hover:bg-light-surface-muted">
          <RotateCcw className="w-base h-base" aria-hidden="true" />Reset
        </button>
      )}
    </div>
  );
}

export function SortSelect({ params }) {
  const push = usePush(params);
  return (
    <Select label="Sort" value={params.sort ?? ''} onChange={(v) => push({ sort: v })}
      options={[['', 'Needs attention first'], ['name', 'PC name A–Z'], ['employee', 'Employee A–Z'], ['seen', 'Last seen: oldest first']]} />
  );
}

/** Opens the device dialogs for the buttons below. Put once on the page. */
export function ActionsHost({ employees }) {
  const { actions, modals } = useDeviceActions({ employees });
  useEffect(() => {
    const on = (e) => actions[e.detail.type]?.(e.detail.device);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  });
  return modals;
}

const fire = (type, device) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { type, device } }));

export function AssignLink({ device }) {
  return (
    <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); fire('edit', device); }}
      className="relative z-[1] font-label text-label-md text-light-primary hover:underline">Assign employee</button>
  );
}

/** "…" on a card: Open, Assign / Edit, Request screenshot, Uninstall code, Disable / Enable, Archive. */
export function CardMenu({ device, canRequest }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  const item = 'w-full text-left block px-md py-sm font-body text-body-md hover:bg-light-surface-muted';
  const go = (type) => (e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); fire(type, device); };
  return (
    <div ref={ref} className={`relative ${open ? 'z-30' : 'z-[2]'}`}>
      <button type="button" aria-label={`Actions for ${device.pcName}`} aria-haspopup="menu" aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
        className="inline-flex items-center justify-center w-2xl h-2xl rounded-md text-light-text-muted hover:bg-light-surface-muted">
        <MoreHorizontal className="w-base h-base" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-xs w-52 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-40">
          <button type="button" role="menuitem" className={`${item} text-light-text`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/devices/${device.id}`); }}>Open</button>
          {!device.disabled && <button type="button" role="menuitem" className={`${item} text-light-text`} onClick={go('edit')}>{device.employeeId ? 'Edit / change employee' : 'Assign employee'}</button>}
          {canRequest && <button type="button" role="menuitem" className={`${item} text-light-text`} onClick={go('requestScreenshot')}>Request screenshot</button>}
          <button type="button" role="menuitem" className={`${item} text-light-text`} onClick={go('uninstallCode')}>Uninstall code</button>
          <button type="button" role="menuitem" className={`${item} ${device.disabled ? 'text-light-text' : 'text-light-danger'}`} onClick={go('toggleDisable')}>{device.disabled ? 'Enable monitoring' : 'Disable monitoring'}</button>
          <div className="my-xs border-t border-light-border" />
          <button type="button" role="menuitem" className={`${item} text-light-danger`} onClick={go('archive')}>Archive device</button>
        </div>
      )}
    </div>
  );
}

/** "Restore" on a row of Archived & disabled: confirm, then back in the list. */
export function RestoreButton({ device }) {
  return (
    <button type="button" onClick={() => fire('restore', device)}
      className="inline-flex items-center gap-xs px-md py-xs rounded-md bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted">
      <RotateCcw className="w-[14px] h-[14px]" aria-hidden="true" />Restore
    </button>
  );
}

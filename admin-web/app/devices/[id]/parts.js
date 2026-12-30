'use client';
import Link from 'next/link';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, PlaySquare } from 'lucide-react';
import { useDeviceActions } from '@/components/DeviceActions';

// Devices -> PC: header buttons and the "…" menu, on the existing device dialogs (edit / assign, uninstall code,
// disable / enable, archive). "Assign" links elsewhere on the page open the same dialog through a window event.

const ASSIGN_EVENT = 'device:assign';
const btn = 'px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted disabled:opacity-50 disabled:cursor-not-allowed';

/** device: { id, pcName, employeeId, location, tags, disabled }; canLive / canRequest: buttons enabled. */
export function DeviceHeaderActions({ device, employees, canLive, liveTitle, canRequest, requestTitle }) {
  const router = useRouter();
  const { actions, modals } = useDeviceActions({ employees, afterArchive: () => router.push('/devices') });
  const [menu, setMenu] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const onAssign = () => actions.edit(device);
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setMenu(false); };
    window.addEventListener(ASSIGN_EVENT, onAssign);
    document.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener(ASSIGN_EVENT, onAssign); document.removeEventListener('mousedown', onDown); };
  });
  const item = 'w-full text-left block px-md py-sm font-body text-body-md hover:bg-light-surface-muted';
  return (
    <div className="flex flex-wrap items-center gap-sm">
      {canLive ? (
        <Link href={`/devices/${device.id}/live`} className="inline-flex items-center gap-sm px-base py-sm rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">
          <PlaySquare className="w-base h-base" aria-hidden="true" />Live view
        </Link>
      ) : (
        <span title={liveTitle} className="inline-flex items-center gap-sm px-base py-sm rounded-md bg-light-primary/40 text-light-on-primary font-label text-label-md cursor-not-allowed">
          <PlaySquare className="w-base h-base" aria-hidden="true" />Live view
        </span>
      )}
      <button type="button" disabled={!canRequest} title={canRequest ? undefined : requestTitle} onClick={() => actions.requestScreenshot(device)} className={btn}>Request screenshot</button>
      {!device.disabled && <button type="button" onClick={() => actions.edit(device)} className={btn}>{device.employeeId ? 'Change employee' : 'Assign employee'}</button>}
      <div ref={ref} className="relative">
        <button type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}
          className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md border border-light-border bg-light-surface text-light-text-muted hover:bg-light-surface-muted">
          <MoreHorizontal className="w-base h-base" aria-hidden="true" />
        </button>
        {menu && (
          <div role="menu" className="absolute right-0 mt-xs w-56 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-40">
            <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.edit(device); }} className={`${item} text-light-text`}>Edit details</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.uninstallCode(device); }} className={`${item} text-light-text`}>Uninstall code</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.toggleDisable(device); }} className={`${item} ${device.disabled ? 'text-light-text' : 'text-light-danger'}`}>{device.disabled ? 'Enable monitoring' : 'Disable monitoring'}</button>
            <div className="my-xs border-t border-light-border" />
            <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.archive(device); }} className={`${item} text-light-danger`}>Archive device</button>
          </div>
        )}
      </div>
      {modals}
    </div>
  );
}

/** A link / button that opens the assign dialog of DeviceHeaderActions. */
export function AssignTrigger({ className, children }) {
  return <button type="button" onClick={() => window.dispatchEvent(new Event(ASSIGN_EVENT))} className={className}>{children}</button>;
}

/** Edit button on the Device info tab (same dialog). */
export function EditTrigger({ className, children }) {
  return <AssignTrigger className={className}>{children}</AssignTrigger>;
}

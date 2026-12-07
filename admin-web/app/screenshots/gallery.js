'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

const fmt = (iso) => new Date(iso).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** Thumbnail grid + viewer (←/→ to move, Esc to close, F or the button for full screen). */
export default function Gallery({ items }) {
  const [open, setOpen] = useState(-1);
  const viewer = useRef(null);
  const close = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setOpen(-1);
  }, []);
  const step = useCallback((d) => setOpen((i) => Math.min(items.length - 1, Math.max(0, i + d))), [items.length]);
  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else viewer.current?.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    if (open < 0) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !document.fullscreenElement) close();
      else if (e.key === 'ArrowLeft') step(-1); // newer
      else if (e.key === 'ArrowRight') step(1); // older
      else if (e.key === 'f' || e.key === 'F') fullscreen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close, step, fullscreen]);

  const cur = items[open];
  return (
    <>
      <ul className="grid">
        {items.map((s, i) => (
          <li key={s.id}>
            <button type="button" className="thumb" onClick={() => setOpen(i)} aria-label={`Open screenshot of ${s.employee} at ${fmt(s.capturedAt)}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- pre-signed S3 URLs, not optimizable */}
              <img src={s.url} alt="" loading="lazy" width={s.width || 1280} height={s.height || 720} />
            </button>
            <div className="caption"><strong>{s.employee}</strong><span>{fmt(s.capturedAt)} · {s.machine}</span></div>
          </li>
        ))}
      </ul>

      {cur && (
        <div className="viewer" ref={viewer} role="dialog" aria-modal="true" aria-label="Screenshot viewer">
          <div className="viewer-bar">
            <span><strong>{cur.employee}</strong> · {cur.machine} · {fmt(cur.capturedAt)}</span>
            <span className="viewer-actions">
              <button type="button" onClick={() => step(-1)} disabled={open === 0}>‹ Newer</button>
              <span className="muted">{open + 1} / {items.length}</span>
              <button type="button" onClick={() => step(1)} disabled={open === items.length - 1}>Older ›</button>
              <button type="button" onClick={fullscreen}>Full screen</button>
              <button type="button" onClick={close} aria-label="Close">✕</button>
            </span>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={cur.url} alt={`Screenshot of ${cur.employee} at ${fmt(cur.capturedAt)}`} />
        </div>
      )}
    </>
  );
}

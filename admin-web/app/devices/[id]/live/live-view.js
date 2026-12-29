'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Maximize2, MonitorOff, Square } from 'lucide-react';
import { liveEndMessage, screenId } from '@/lib/screenId';

// Live view (design: UI-example LiveView.tsx) on the WebRTC viewer (self-hosted signaling + TURN, or Amazon KVS) (moved from app/live/[deviceId]/viewer.js).
// Signaling: JSON over the presigned WSS URL, payloads base64(JSON). As VIEWER we send SDP_OFFER / ICE_CANDIDATE.
const b64 = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
const unb64 = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const prose = (sec) => `${Math.floor(sec / 60)}m ${String(Math.floor(sec % 60)).padStart(2, '0')}s`;

export default function LiveView({ device, qualities, initialQuality, relayOnly, autoStart }) {
  const video = useRef(null);
  const box = useRef(null);
  const conn = useRef(null); // { pc, ws, sessionId, timer }
  const [state, setState] = useState('idle'); // idle | connecting | live | ended | error
  const [message, setMessage] = useState('');
  const [remaining, setRemaining] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [route, setRoute] = useState('');
  const [quality, setQuality] = useState(initialQuality);

  const teardown = useCallback((final, msg) => {
    const c = conn.current;
    conn.current = null;
    if (c) {
      clearInterval(c.timer);
      try { c.ws.close(); } catch { /* closed */ }
      try { c.pc.close(); } catch { /* closed */ }
    }
    if (video.current) video.current.srcObject = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setState(final);
    if (msg !== undefined) setMessage(msg);
    return c;
  }, []);

  const stop = useCallback(async (msg = 'stopped by you') => {
    const c = teardown('ended', msg);
    if (c?.sessionId) await fetch(`/api/live/${c.sessionId}/stop`, { method: 'POST' }).catch(() => {});
  }, [teardown]);

  // Change FPS/quality. Before a session starts it just picks what start() uses; during a session it tells the
  // server, and the PC re-encodes at the new rate within a few seconds without reconnecting.
  const changeQuality = useCallback(async (q) => {
    setQuality(q);
    const c = conn.current;
    if (c?.sessionId) {
      await fetch(`/api/live/${c.sessionId}/quality`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quality: q }),
      }).catch(() => { /* a later change retries */ });
    }
  }, []);

  const start = useCallback(async () => {
    setState('connecting'); setMessage('Requesting live view…'); setElapsed(0); setRoute('');
    let data;
    try {
      const res = await fetch('/api/live/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: device.id, quality, screenId: screenId() }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || `Could not start (${res.status})`);
      data = body.data;
    } catch (err) {
      teardown('error', err.message);
      return;
    }
    setRemaining(data.remainingSeconds);
    const sessionId = data.session.id;

    // The PC connects to the signaling server only when told to, in its next heartbeat (up to ~15 s): wait until it reports ready.
    setMessage('Waiting for the PC to connect (up to about 15 s)…');
    conn.current = { sessionId, timer: null, ws: { close() {} }, pc: { close() {} } };
    const waitStart = Date.now();
    for (;;) {
      if (conn.current?.sessionId !== sessionId) return;
      try {
        const res = await fetch(`/api/live/${sessionId}/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playing: false }) });
        const body = await res.json();
        if (body?.data?.stop) { teardown('ended', liveEndMessage(body.data.reason) || 'the session was ended'); return; }
        if (body?.data?.agentReady) break;
      } catch { /* retry */ }
      if (Date.now() - waitStart > 45000) {
        await stop('the PC did not respond (offline, locked or out of date)');
        setState('error');
        setMessage('The PC did not respond. It may be offline, locked or out of date. Try again shortly.');
        return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (conn.current?.sessionId !== sessionId) return;

    const pc = new RTCPeerConnection({ iceServers: data.viewer.iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all' });
    pc.addTransceiver('video', { direction: 'recvonly' });
    const ws = new WebSocket(data.viewer.signalingUrl);
    const c = { pc, ws, sessionId, timer: null };
    conn.current = c;

    pc.ontrack = (e) => { if (video.current) video.current.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: 'ICE_CANDIDATE', messagePayload: b64(e.candidate.toJSON()) }));
    };
    pc.onconnectionstatechange = async () => {
      if (conn.current !== c) return;
      if (pc.connectionState === 'connected') {
        try {
          const stats = await pc.getStats();
          stats.forEach((s) => {
            if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') {
              setRoute(stats.get(s.localCandidateId)?.candidateType === 'relay' ? 'via TURN relay' : 'Direct connection');
            }
          });
        } catch { /* informational */ }
      }
      if (['failed', 'closed'].includes(pc.connectionState)) stop('the connection to the PC was lost (locked, offline or network)');
    };
    ws.onopen = async () => {
      setMessage('Connecting to the PC…');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      ws.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ type: 'offer', sdp: offer.sdp }) }));
    };
    ws.onmessage = async (ev) => {
      if (!ev.data) return;
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.messageType === 'SDP_ANSWER') await pc.setRemoteDescription(unb64(m.messagePayload));
      else if (m.messageType === 'ICE_CANDIDATE') await pc.addIceCandidate(unb64(m.messagePayload)).catch(() => {});
    };
    ws.onerror = () => { if (conn.current === c) setMessage('Signaling connection failed.'); };

    // Heartbeat every 10 s (and at once when video starts): minutes count only while video plays; obeys stop.
    let lastTime = -1;
    const beat = async () => {
      if (conn.current !== c) return;
      const v = video.current;
      const playing = !!v && v.readyState >= 2 && v.currentTime > lastTime;
      if (v) lastTime = v.currentTime;
      if (playing) setState('live');
      try {
        const res = await fetch(`/api/live/${sessionId}/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playing }) });
        const body = await res.json();
        if (body?.data?.remainingSeconds !== null && body?.data?.remainingSeconds !== undefined) setRemaining(body.data.remainingSeconds);
        if (body?.data?.stop) teardown('ended', liveEndMessage(body.data.reason) || 'the session was ended');
      } catch { /* next beat */ }
    };
    c.timer = setInterval(beat, 10000);
    if (video.current) {
      video.current.onplaying = () => { if (conn.current !== c) return; setState('live'); lastTime = -1; beat(); };
    }
  }, [device.id, quality, relayOnly, stop, teardown]);

  useEffect(() => {
    if (state !== 'live') return undefined;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  // Closing the tab ends the session at once (frees this screen's slot and the PC's viewer slot).
  useEffect(() => {
    const bye = () => { const c = conn.current; if (c?.sessionId) navigator.sendBeacon(`/api/live/${c.sessionId}/stop?reason=tab_closed`); };
    window.addEventListener('pagehide', bye);
    return () => { window.removeEventListener('pagehide', bye); stop(); };
  }, [stop]);

  // Start once on open. Deferred one tick so React's development double-mount (mount, unmount, mount) cancels the
  // first timer instead of starting and stopping a real session; leaving the page stops it (cleanup above).
  useEffect(() => {
    if (!autoStart) return undefined;
    const t = setTimeout(() => start(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = state === 'connecting' || state === 'live';
  const q = qualities[quality];
  return (
    <div className="min-h-screen flex flex-col bg-dark-bg text-dark-text font-body antialiased">
      <header className="sticky top-0 z-30 bg-dark-surface border-b border-dark-border">
        <div className="max-w-[1600px] mx-auto px-base md:px-xl h-14 flex items-center justify-between gap-base">
          <div className="flex items-center gap-base min-w-0">
            <Link href={`/devices/${device.id}`} className="inline-flex items-center gap-sm text-dark-text hover:text-dark-primary whitespace-nowrap shrink-0">
              <ArrowLeft className="w-base h-base" aria-hidden="true" /><span className="font-title text-title-md">{device.pcName}</span>
            </Link>
            <span className="hidden sm:inline font-body text-body-md text-dark-text-muted truncate">{device.employeeName || 'Unassigned'}{device.department ? ` · ${device.department}` : ''}</span>
            {state === 'live' && (
              <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full bg-status-live-bg text-status-live-text font-label text-label-sm tabular-nums whitespace-nowrap shrink-0">
                <span className="w-sm h-sm rounded-full bg-status-live-text animate-pulse" aria-hidden="true" /><span>LIVE {mmss(elapsed)}</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-sm shrink-0">
            {/* Pick the FPS before starting (Option A) and switch it while watching (Option B). */}
            <select value={quality} onChange={(e) => changeQuality(e.target.value)} aria-label="Live view quality"
              className="hidden md:inline-flex rounded-full bg-dark-surface-muted border border-dark-border px-md py-xs font-label text-label-sm text-dark-text">
              <option value="standard">Standard · {qualities.standard.fps} FPS</option>
              <option value="hq">High quality · {qualities.hq.fps} FPS</option>
            </select>
            {route && <span className="hidden lg:inline-flex items-center px-md py-xs rounded-full bg-dark-surface-muted border border-dark-border font-label text-label-sm text-dark-text-muted whitespace-nowrap">{route}</span>}
            {remaining !== null && <span className="hidden lg:inline font-body text-body-sm text-dark-text-muted whitespace-nowrap tabular-nums">{Math.max(0, Math.floor(remaining / 60))} min left today</span>}
            <button type="button" disabled={!active} aria-label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())}
              className="inline-flex items-center justify-center w-2xl h-2xl rounded text-dark-text-muted hover:bg-dark-surface-muted disabled:opacity-40">
              <Maximize2 className="w-base h-base" aria-hidden="true" />
            </button>
            {active && (
              <button type="button" onClick={() => stop()} className="inline-flex items-center gap-xs px-base py-sm rounded bg-light-danger text-light-on-danger font-label text-label-lg hover:opacity-90 whitespace-nowrap">
                <Square className="w-md h-md fill-current" aria-hidden="true" /><span>Stop</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-base md:p-xl relative">
        <div ref={box} className="w-full max-w-6xl aspect-[16/10] bg-dark-surface border border-dark-border rounded-md overflow-hidden relative flex items-center justify-center">
          <video ref={video} autoPlay playsInline muted className="w-full h-full object-contain" />
          {state === 'connecting' && (
            <div className="absolute inset-0 bg-dark-bg/80 backdrop-blur-sm flex flex-col items-center justify-center gap-base p-xl text-center">
              <Loader2 className="w-2xl h-2xl text-dark-text-muted animate-spin" aria-hidden="true" />
              <p className="font-body text-body-md text-dark-text" role="status">{message || 'Connecting to the PC…'}</p>
            </div>
          )}
          {(state === 'idle' || state === 'ended' || state === 'error') && (
            <div className="absolute inset-0 bg-dark-bg/90 flex items-center justify-center p-xl">
              <div className="bg-dark-surface border border-dark-border rounded-lg p-xl max-w-[448px] w-full flex flex-col items-center text-center gap-base">
                <MonitorOff className="w-2xl h-2xl text-dark-text-muted" aria-hidden="true" />
                <div className="flex flex-col gap-xs">
                  <h1 className="font-title text-title-md text-dark-text">
                    {state === 'idle' ? 'Live view' : state === 'error' ? 'Live view could not start' : 'Live view ended'}
                  </h1>
                  <p className="font-body text-body-md text-dark-text-muted tabular-nums">
                    {state === 'idle' ? 'The employee sees a red banner while you watch. Every session is logged.'
                      : state === 'error' ? message : `${prose(elapsed)} · ${message}`}
                  </p>
                </div>
                <div className="flex items-center gap-sm w-full justify-center">
                  <Link href={`/devices/${device.id}`} className="px-base py-sm rounded bg-dark-surface-muted border border-dark-border font-label text-label-lg text-dark-text hover:opacity-90">Back to device</Link>
                  <button type="button" onClick={start} className="px-base py-sm rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:opacity-90">
                    {state === 'idle' ? 'Start live view' : state === 'error' ? 'Try again' : 'Start again'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        <p className="mt-base font-body text-body-sm text-dark-text-muted self-start max-w-6xl mx-auto w-full">
          Shown to the employee as a red banner on their screen. Video stops if the PC is locked or goes offline.
        </p>
      </main>
    </div>
  );
}

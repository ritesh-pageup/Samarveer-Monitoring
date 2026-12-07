'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

// KVS WebRTC signaling (same protocol the agent speaks): JSON over the presigned WSS URL,
// payloads base64(JSON). As VIEWER we send SDP_OFFER / ICE_CANDIDATE without a recipient.
const b64 = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
const unb64 = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export default function LiveViewer({ deviceId, label, relayOnly, qualities }) {
  const video = useRef(null);
  const box = useRef(null);
  const conn = useRef(null); // { pc, ws, sessionId, timer }
  const [state, setState] = useState('idle'); // idle | connecting | live | ended | error
  const [message, setMessage] = useState('');
  const [remaining, setRemaining] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [route, setRoute] = useState('');
  // Plan change C2: standard (10 FPS, ~0.9 Mbps) by default; high quality (15 FPS) on request.
  const [quality, setQuality] = useState('standard');
  const [activeQuality, setActiveQuality] = useState(null);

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

  const stop = useCallback(async (msg = 'Live view stopped.') => {
    const c = teardown('ended', msg);
    if (c?.sessionId) await fetch(`/api/live/${c.sessionId}/stop`, { method: 'POST' }).catch(() => {});
  }, [teardown]);

  const start = useCallback(async () => {
    setState('connecting'); setMessage('Requesting live view…'); setElapsed(0); setRoute('');
    let data;
    try {
      const res = await fetch('/api/live/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, quality }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || `Could not start (${res.status})`);
      data = body.data;
    } catch (err) {
      teardown('error', err.message);
      return;
    }
    setRemaining(data.remainingSeconds);
    setActiveQuality(data.session);
    const sessionId = data.session.id;

    // Plan change C1: the PC connects to KVS only when told to, in its next heartbeat (up to ~15 s).
    // Wait until it reports it is connected before sending the offer.
    setMessage('Waiting for the PC to connect (up to about 15 s)…');
    conn.current = { sessionId, timer: null, ws: { close() {} }, pc: { close() {} } };
    const waitStart = Date.now();
    for (;;) {
      if (conn.current?.sessionId !== sessionId) return; // stopped while waiting
      try {
        const res = await fetch(`/api/live/${sessionId}/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playing: false }) });
        const body = await res.json();
        if (body?.data?.stop) { teardown('ended', 'This live session was ended.'); return; }
        if (body?.data?.agentReady) break;
      } catch { /* retry */ }
      if (Date.now() - waitStart > 45000) {
        await stop('The PC did not respond. It may be offline, locked or out of date. Try again shortly.');
        return;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (conn.current?.sessionId !== sessionId) return;

    const pc = new RTCPeerConnection({ iceServers: data.viewer.iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all' });
    pc.addTransceiver('video', { direction: 'recvonly' });
    const ws = new WebSocket(data.viewer.signalingUrl);
    const c = { pc, ws, sessionId, timer: null, mediaSince: null };
    conn.current = c;

    pc.ontrack = (e) => { if (video.current) video.current.srcObject = e.streams[0] ?? new MediaStream([e.track]); };
    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: 'ICE_CANDIDATE', messagePayload: b64(e.candidate.toJSON()) }));
    };
    pc.onconnectionstatechange = async () => {
      if (conn.current !== c) return;
      if (pc.connectionState === 'connected') {
        setMessage('');
        try {
          const stats = await pc.getStats();
          stats.forEach((s) => {
            if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') {
              const local = stats.get(s.localCandidateId);
              setRoute(local?.candidateType === 'relay' ? 'via AWS TURN relay' : 'direct');
            }
          });
        } catch { /* stats are informational */ }
      }
      if (['failed', 'closed'].includes(pc.connectionState)) stop('The connection to the PC was lost (PC locked, offline, or network). Start again to retry.');
    };
    ws.onopen = async () => {
      setMessage('Connecting to the PC…');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      ws.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ type: 'offer', sdp: offer.sdp }) }));
    };
    ws.onmessage = async (ev) => {
      if (!ev.data) return; // keep-alive
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.messageType === 'SDP_ANSWER') await pc.setRemoteDescription(unb64(m.messagePayload));
      else if (m.messageType === 'ICE_CANDIDATE') await pc.addIceCandidate(unb64(m.messagePayload)).catch(() => {});
      else if (m.messageType === 'STATUS_RESPONSE') setMessage(`Signaling: ${JSON.stringify(unb64(m.messagePayload))}`);
    };
    ws.onerror = () => { if (conn.current === c && state !== 'live') setMessage('Signaling connection failed.'); };

    // Heartbeat every 10 s (and at once when video starts): counts minutes only while video is actually
    // playing; obeys stop (cap reached, or ended elsewhere).
    let lastTime = -1;
    const beat = async () => {
      if (conn.current !== c) return;
      const v = video.current;
      const playing = !!v && v.readyState >= 2 && v.currentTime > lastTime;
      if (v) lastTime = v.currentTime;
      if (playing) {
        c.mediaSince ??= Date.now();
        setState('live');
      }
      try {
        const res = await fetch(`/api/live/${sessionId}/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playing }) });
        const body = await res.json();
        if (body?.data?.remainingSeconds !== null && body?.data?.remainingSeconds !== undefined) setRemaining(body.data.remainingSeconds);
        if (body?.data?.stop) {
          teardown('ended', body.data.reason === 'daily_cap' ? "Today's live-view limit is used up. The session was stopped." : 'This live session was ended.');
        }
      } catch { /* next beat */ }
    };
    c.timer = setInterval(beat, 10000);
    if (video.current) {
      video.current.onplaying = () => {
        if (conn.current !== c) return;
        setState('live');
        lastTime = -1;
        beat(); // start counting from the first frame, not the next tick
      };
    }
  }, [deviceId, relayOnly, stop, teardown, state, quality]);

  // Elapsed clock while live.
  useEffect(() => {
    if (state !== 'live') return undefined;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  // Closing the tab ends the session (and frees the "one at a time" slot) right away.
  useEffect(() => {
    const bye = () => { const c = conn.current; if (c?.sessionId) navigator.sendBeacon(`/api/live/${c.sessionId}/stop?reason=tab_closed`); };
    window.addEventListener('pagehide', bye);
    return () => { window.removeEventListener('pagehide', bye); teardown('ended'); };
  }, [teardown]);

  const active = state === 'connecting' || state === 'live';
  return (
    <div className="live" ref={box}>
      <div className="live-bar">
        <span>
          <strong>{label}</strong>
          {route && <span className="muted"> · {route}</span>}
          {active && activeQuality && <span className="muted"> · {activeQuality.fps} FPS, ~{(activeQuality.targetKbps / 1000).toFixed(1)} Mbps</span>}
        </span>
        <span className="live-actions">
          {state === 'live' && <span className="pill s-offline">● LIVE {mmss(elapsed)}</span>}
          {remaining !== null && <span className="muted">Today left: {Math.max(0, Math.floor(remaining / 60))} min</span>}
          {!active && (
            <select value={quality} onChange={(e) => setQuality(e.target.value)} aria-label="Live view quality">
              <option value="standard">Standard · {qualities.standard.fps} FPS</option>
              <option value="hq">High quality · {qualities.hq.fps} FPS</option>
            </select>
          )}
          {!active && <button type="button" onClick={start}>Start live view</button>}
          {active && <button type="button" onClick={() => stop()}>Stop</button>}
          <button type="button" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())} disabled={!active}>Full screen</button>
        </span>
      </div>
      {message && <p className={state === 'error' ? 'login-error' : 'notice'} role="status">{message}</p>}
      <video ref={video} autoPlay playsInline muted className="live-video" />
    </div>
  );
}

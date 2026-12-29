'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { liveEndMessage, screenId } from '@/lib/screenId';

// Devices page · live cards: every card on the page (up to 9) shows a small live picture (240p, ~2 FPS) of its PC
// instead of the last screenshot. Independent of full live view (its own API, channel and publisher on the PC).
//
// Lifecycle (one "view" per page): start on load -> per card: wait until its PC is connected (page heartbeat says
// agentReady) -> WebRTC offer over the card's signaling URL -> video. A page switch, leaving the page, hiding the tab
// or unmounting tears every card down here (peer connections + sockets) and ends the view on the server, which tells
// each PC to stop on its next heartbeat. Rapid switching: a start for a page that is already gone is aborted, and the
// server refuses a late start older than this tab's open page (seq). If the tab just vanishes, the server ends the view
// when its heartbeats stop (~30 s), so nothing can stream on unseen.
// Status refreshes (every 30 s) and paging change the open view in place (/api/live/preview/update): only the PCs
// that came or went connect / disconnect; the others keep streaming.
// Several screens: each tab sends its own screenId, so other tabs, PCs and admins keep their live cards (up to 4 screens
// per admin; a 5th takes over from the oldest, which shows a "Resume live here" button). Cards of the same PC on
// different screens share the PC's one stream.

const LiveCardsContext = createContext(null);
const b64 = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
const unb64 = (s) => JSON.parse(decodeURIComponent(escape(atob(s))));
let seqCounter = 0;
const nextSeq = () => Date.now() * 1000 + (seqCounter++ % 1000); // increasing per page load, across remounts

const post = (url, body, opts = {}) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...opts,
}).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

/** Stop a view even while the page is going away (keepalive / beacon). */
function stopView(viewId, reason) {
  if (!viewId) return;
  const body = JSON.stringify({ viewId, reason });
  if (reason === 'page_hidden' || reason === 'page_unload') {
    if (navigator.sendBeacon?.('/api/live/preview/stop', new Blob([body], { type: 'text/plain' }))) return;
  }
  fetch('/api/live/preview/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
}

/**
 * Wraps the cards grid. deviceIds: the PCs on this page in order (<= 9). enabled: card live view is on (Settings).
 * Cards read their state with useLiveCard(deviceId).
 */
export function LiveCardsProvider({ deviceIds, enabled, children }) {
  const [cards, setCards] = useState({});           // deviceId -> { state, stream?, message? }
  const [notice, setNotice] = useState(null);       // page-level message (limit used up, off, error)
  const [canResume, setCanResume] = useState(false); // live moved to another screen: offer to take it back
  const [nonce, setNonce] = useState(0);            // bumped by "Resume live here" to start again
  const [visible, setVisible] = useState(true);
  const playing = useRef(new Set());                // previewIds whose <video> is showing frames
  const previewOf = useRef(new Map());              // deviceId -> previewId of this page's stream
  // The set of PCs (order ignored: a status refresh re-sorts them). A change is applied to the open view in place
  // (update), so the cards that stay keep streaming; only a new page visit / tab shown / resume starts a new view.
  const key = [...deviceIds].sort().join(',');
  const idsRef = useRef(deviceIds);
  idsRef.current = deviceIds;
  const runRef = useRef(null);
  const hasIds = deviceIds.length > 0;

  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible');
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const setCard = useCallback((id, patch) => setCards((c) => ({ ...c, [id]: { ...c[id], ...patch } })), []);

  useEffect(() => {
    const ids = idsRef.current;
    if (!enabled || !visible || ids.length === 0) { setCards({}); return undefined; }

    const run = { cancelled: false, viewId: null, peers: new Map(), timer: null, abort: new AbortController(), cardIds: new Set(), syncTimer: null, syncing: false, dirty: false, inBeat: false };
    runRef.current = run;
    setCards(Object.fromEntries(ids.map((id) => [id, { state: 'starting' }])));
    setNotice(null);
    setCanResume(false);
    playing.current = new Set();
    previewOf.current = new Map();

    const teardownPeer = (deviceId) => {
      const p = run.peers.get(deviceId);
      if (!p) return;
      run.peers.delete(deviceId);
      try { p.ws?.close(); } catch { /* closed */ }
      try { p.pc?.close(); } catch { /* closed */ }
      if (p.previewId) playing.current.delete(p.previewId);
      previewOf.current.delete(deviceId);
    };

    // Offer to a card's PC once it reports ready (KVS-compatible signaling, like full live view).
    const connect = (card) => {
      const p = run.peers.get(card.deviceId);
      if (!p || p.pc) return;
      const pc = new RTCPeerConnection({ iceServers: card.viewer.iceServers });
      pc.addTransceiver('video', { direction: 'recvonly' });
      const ws = new WebSocket(card.viewer.signalingUrl);
      Object.assign(p, { pc, ws, connectedAt: Date.now() });
      pc.ontrack = (e) => {
        if (run.cancelled) return;
        setCard(card.deviceId, { state: 'connecting', stream: e.streams[0] ?? new MediaStream([e.track]) });
      };
      pc.onicecandidate = (e) => {
        if (e.candidate && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: 'ICE_CANDIDATE', messagePayload: b64(e.candidate.toJSON()) }));
      };
      pc.onconnectionstatechange = () => {
        if (run.cancelled) return;
        if (['failed', 'closed'].includes(pc.connectionState)) {
          teardownPeer(card.deviceId);
          setCard(card.deviceId, { state: 'error', stream: null, message: 'Live picture unavailable' });
        }
      };
      ws.onopen = async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (!run.cancelled) ws.send(JSON.stringify({ action: 'SDP_OFFER', messagePayload: b64({ type: 'offer', sdp: offer.sdp }) }));
        } catch { /* torn down meanwhile */ }
      };
      ws.onmessage = async (ev) => {
        if (!ev.data || run.cancelled) return;
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        try {
          if (m.messageType === 'SDP_ANSWER') await pc.setRemoteDescription(unb64(m.messagePayload));
          else if (m.messageType === 'ICE_CANDIDATE') await pc.addIceCandidate(unb64(m.messagePayload)).catch(() => {});
        } catch { /* closed */ }
      };
    };

    // Page heartbeat: keeps the view alive, says which cards show video, learns which PCs are ready.
    const beat = async () => {
      if (run.cancelled || !run.viewId || run.inBeat) return;
      run.inBeat = true;
      clearTimeout(run.timer);
      let res;
      try {
        res = await post('/api/live/preview/heartbeat', { viewId: run.viewId, playing: [...playing.current] }, { signal: run.abort.signal });
      } catch { res = null; }
      run.inBeat = false;
      if (run.cancelled) return;
      const data = res?.json?.data;
      if (data?.stop) {
        for (const id of [...run.peers.keys()]) teardownPeer(id);
        setCards({});
        setNotice(data.reason === 'daily_cap' ? "Today's live card time is used up: cards show screenshots."
          : liveEndMessage(data.reason) ? `${liveEndMessage(data.reason)} Cards show screenshots.` : null);
        setCanResume(data.reason === 'screen_limit');
        run.viewId = null;
        return;
      }
      let waiting = false;
      for (const c of data?.cards ?? []) {
        const p = run.peers.get(c.deviceId);
        if (!p || p.previewId !== c.previewId) continue; // an older card of the same PC (removed, then back)
        if (c.status === 'failed' || c.status === 'ended') {
          teardownPeer(c.deviceId);
          setCard(c.deviceId, { state: 'error', stream: null, message: c.endReason === 'agent_no_response' ? 'PC did not answer' : 'Live picture unavailable' });
        } else if (c.agentReady) {
          connect(p.card);
          if (!playing.current.has(c.previewId) && p.connectedAt && Date.now() - p.connectedAt > 20000) setCard(c.deviceId, { slow: true });
        } else waiting = true;
      }
      // Faster while PCs are still connecting (they pick the request up on their next check-in).
      run.timer = setTimeout(beat, waiting ? 2500 : 10000);
    };

    (async () => {
      // A short pause first: clicking through pages quickly never starts the pages you skip.
      await new Promise((r) => { run.timer = setTimeout(r, 350); });
      if (run.cancelled) return;
      let res;
      try {
        res = await post('/api/live/preview/start', { deviceIds: ids, seq: nextSeq(), screenId: screenId() }, { signal: run.abort.signal });
      } catch {
        if (!run.cancelled) { setCards({}); setNotice('Live cards could not start: showing screenshots.'); }
        return;
      }
      const data = res.json?.data;
      if (run.cancelled) { stopView(data?.viewId, 'cancelled'); return; }
      if (res.status !== 200 || !data) {
        setCards({});
        if (res.status !== 409) setNotice(res.json?.message || 'Live cards could not start: showing screenshots.');
        return;
      }
      run.viewId = data.viewId;
      const next = {};
      for (const c of data.cards) {
        next[c.deviceId] = { state: c.state === 'starting' ? 'starting' : c.state };
        if (c.state === 'starting') {
          run.peers.set(c.deviceId, { card: c, previewId: c.previewId });
          previewOf.current.set(c.deviceId, c.previewId);
        }
      }
      run.cardIds = new Set(data.cards.map((c) => c.deviceId));
      setCards(next);
      beat();
      if (run.dirty) doSync(); // the PCs changed while the view was starting
    })();

    // The page's PCs changed: change the open view in place (cards that stay keep their stream).
    const doSync = async () => {
      if (run.cancelled) return;
      if (!run.viewId || run.syncing) { run.dirty = true; return; }
      const want = idsRef.current;
      if ([...want].sort().join(',') === [...run.cardIds].sort().join(',')) { run.dirty = false; return; }
      run.syncing = true; run.dirty = false;
      let res;
      try { res = await post('/api/live/preview/update', { viewId: run.viewId, deviceIds: want }, { signal: run.abort.signal }); } catch { res = null; }
      run.syncing = false;
      if (run.cancelled) return;
      const data = res?.json?.data;
      if (res?.status !== 200 || !data) { run.dirty = true; run.syncTimer = setTimeout(doSync, 5000); return; } // try again shortly
      if (data.stop) { setNonce((n) => n + 1); return; } // the view ended meanwhile: start a new one
      const now = new Set(data.cards.map((c) => c.deviceId));
      for (const id of [...run.peers.keys()]) if (!now.has(id)) teardownPeer(id);
      for (const c of data.cards) {
        if (c.state !== 'starting') continue;
        teardownPeer(c.deviceId);
        run.peers.set(c.deviceId, { card: c, previewId: c.previewId });
        previewOf.current.set(c.deviceId, c.previewId);
      }
      setCards((cur) => Object.fromEntries(data.cards.map((c) => [c.deviceId,
        c.state === 'kept' ? (cur[c.deviceId] ?? { state: 'starting' }) : { state: c.state }])));
      run.cardIds = now;
      if (data.cards.some((c) => c.state === 'starting')) { clearTimeout(run.timer); run.timer = setTimeout(beat, 300); }
      if (run.dirty) doSync();
    };
    run.sync = () => { clearTimeout(run.syncTimer); run.syncTimer = setTimeout(doSync, 350); };

    const onUnload = () => { if (run.viewId) stopView(run.viewId, 'page_unload'); run.viewId = null; };
    window.addEventListener('pagehide', onUnload);

    return () => {
      run.cancelled = true;
      if (runRef.current === run) runRef.current = null;
      clearTimeout(run.timer);
      clearTimeout(run.syncTimer);
      run.abort.abort();
      window.removeEventListener('pagehide', onUnload);
      for (const id of [...run.peers.keys()]) teardownPeer(id);
      stopView(run.viewId, document.visibilityState === 'hidden' ? 'page_hidden' : 'page_switch');
      run.viewId = null;
    };
  }, [hasIds, enabled, visible, setCard, nonce]);

  // A status refresh / page change altered the set of PCs: update the open view (debounced), never restart it.
  useEffect(() => { runRef.current?.sync?.(); }, [key]);

  const reportPlaying = useCallback((deviceId, on) => {
    const previewId = previewOf.current.get(deviceId);
    if (previewId) { if (on) playing.current.add(previewId); else playing.current.delete(previewId); }
    setCards((c) => {
      const card = c[deviceId];
      if (!card) return c;
      return { ...c, [deviceId]: { ...card, state: on ? 'live' : card.state === 'live' ? 'connecting' : card.state, slow: on ? false : card.slow } };
    });
  }, []);

  return (
    <LiveCardsContext.Provider value={{ cards, reportPlaying }}>
      {notice && (
        <p role="status" className="mx-lg mb-sm px-md py-sm rounded-md bg-light-surface-muted border border-light-border font-body text-body-sm text-light-text-muted flex flex-wrap items-center gap-sm">
          <span>{notice}</span>
          {canResume && (
            <button type="button" onClick={() => setNonce((n) => n + 1)}
              className="px-sm py-[2px] rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:opacity-90">Resume live here</button>
          )}
        </p>
      )}
      {children}
    </LiveCardsContext.Provider>
  );
}

const LABELS = {
  starting: 'Connecting live…',
  connecting: 'Connecting live…',
  busy: 'Live on another screen (update this PC\'s agent to share)',
  full: 'Too many people watching this PC',
  update_agent: 'Update the agent for live cards',
  limit: 'Too many live cards right now',
  error: null,
};

/**
 * Over a card's screenshot: the live picture once it plays, plus a small status chip. The screenshot (or the
 * offline / not-assigned placeholder rendered by the page) stays underneath as the fallback.
 */
export function LiveCard({ deviceId }) {
  const ctx = useContext(LiveCardsContext);
  const video = useRef(null);
  const card = ctx?.cards?.[deviceId];
  const stream = card?.stream ?? null;
  const reportPlaying = ctx?.reportPlaying;

  useEffect(() => {
    const v = video.current;
    if (!v) return undefined;
    v.srcObject = stream;
    if (!stream) return undefined;
    let last = -1;
    let on = false;
    const tick = setInterval(() => {
      const now = v.readyState >= 2 && v.currentTime > last;
      last = v.currentTime;
      if (now !== on) { on = now; reportPlaying(deviceId, now); }
    }, 1000);
    v.play?.().catch(() => {});
    return () => { clearInterval(tick); if (on) reportPlaying(deviceId, false); };
  }, [stream, deviceId, reportPlaying]);

  if (!card) return null;
  const live = card.state === 'live';
  const label = card.slow && !live ? 'Slow connection…' : card.state === 'error' ? card.message : LABELS[card.state];
  return (
    <>
      <video ref={video} muted playsInline autoPlay aria-label="Live picture"
        className={`absolute inset-0 w-full h-full object-cover object-top bg-black pointer-events-none transition-opacity duration-300 ${live ? 'opacity-100' : 'opacity-0'}`} />
      {live ? (
        <span className="absolute bottom-sm left-sm inline-flex items-center gap-xs px-sm py-[1px] rounded bg-black/70 text-white font-label text-[11px] pointer-events-none">
          <span className="w-[6px] h-[6px] rounded-full bg-[#F04438] animate-pulse" aria-hidden="true" />Live
        </span>
      ) : label ? (
        <span className="absolute bottom-sm right-sm max-w-[85%] truncate px-sm py-[1px] rounded bg-black/60 text-white font-body text-[11px] pointer-events-none">{label}</span>
      ) : null}
    </>
  );
}

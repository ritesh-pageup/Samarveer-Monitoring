using System.Text.Json.Nodes;
using Samarveer.Monitoring.Shared;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// Sits on the device's signaling channel as MASTER. Each viewer (an admin's browser tab) sends an SDP offer; we
/// answer, exchange ICE candidates and stream the screen as VP8 (SIPSorcery + libvpx) until that viewer leaves, its
/// peer fails, or the desktop stops being interactive (lock / UAC / logoff).
/// Several viewers at once (0.5.6): the screen is captured and encoded ONCE per frame and the same VP8 frame is sent
/// to every connected viewer, so extra viewers cost upload bandwidth, not CPU. A viewer that reconnects (same client
/// id) replaces its old peer; past <see cref="MaxViewers"/> the oldest viewer is dropped.
/// </summary>
public sealed class LivePublisher(Action<string> log)
{
    public const int MaxViewers = 10;
    private static readonly TimeSpan KeyframeInterval = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan MinKeyframeGap = TimeSpan.FromMilliseconds(500); // limit request storms

    private readonly Lock _gate = new();                 // guards _peers, _loop*, _wasStreaming
    private readonly Dictionary<string, PeerSession> _peers = new();
    private bool _wasStreaming;
    private LiveMasterConfig? _config;                   // encoder settings for the next frame loop
    private CancellationTokenSource? _loopCts;
    private Task? _loop;
    private volatile int _pendingFps;
    private volatile int _pendingKbps;
    private volatile bool _reconfigure;
    private volatile int _currentFps;                    // what the running frame loop encodes at (0 = no loop)
    private volatile int _currentKbps;
    private int _keyframeRequested = 1;
    private int _requestedKeyframes;

    public event Action<bool>? StreamingChanged;
    public bool IsStreaming { get { lock (_gate) return _peers.Values.Any(p => p.Streaming); } }
    public bool SignalingConnected { get; private set; }

    /// <summary>Connect with this config and serve viewers until the socket closes (GO_AWAY / expiry) or ct.
    /// <paramref name="connected"/> runs once the signaling socket is open.</summary>
    public async Task RunAsync(LiveMasterConfig config, CancellationToken ct, Action? connected = null)
    {
        _config = config;
        await using var signaling = new KvsSignaling(log);
        await signaling.ConnectAsync(config.SignalingUrl, ct);
        SignalingConnected = true;
        connected?.Invoke();
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var msg = await signaling.ReceiveAsync(ct);
                if (msg is null) { log("signaling closed"); break; }
                switch (msg.Type)
                {
                    case "SDP_OFFER" when msg.SenderClientId is not null && msg.Payload is not null:
                        await StartPeerAsync(signaling, config, msg.SenderClientId, msg.Payload, ct);
                        break;
                    case "ICE_CANDIDATE" when msg.Payload is not null && msg.SenderClientId is not null:
                        PeerSession? peer;
                        lock (_gate) _peers.TryGetValue(msg.SenderClientId, out peer);
                        peer?.AddRemoteCandidate(msg.Payload);
                        break;
                    case "GO_AWAY":
                    case "RECONNECT_ICE_SERVER":
                        log($"signaling {msg.Type}: reconnecting");
                        return;
                    case "STATUS_RESPONSE":
                        log($"signaling status: {msg.Payload?.ToJsonString()}");
                        break;
                }
            }
        }
        finally
        {
            SignalingConnected = false;
            // Peer connections keep streaming without signaling; only stop them when we are shutting down.
            if (ct.IsCancellationRequested) StopSession("publisher stopping");
        }
    }

    /// <summary>Stop streaming to every viewer.</summary>
    public void StopSession(string why)
    {
        PeerSession[] all;
        lock (_gate)
        {
            all = [.. _peers.Values];
            _peers.Clear();
            _loopCts?.Cancel();
        }
        if (all.Length > 0) log($"stopping stream to {all.Length} viewer(s): {why}");
        foreach (var p in all) p.Dispose();
        UpdateStreaming();
    }

    /// <summary>Change the encoder's FPS / bitrate mid-stream (quality switch) for every viewer, without reconnecting.</summary>
    public void Reconfigure(int fps, int targetKbps)
    {
        fps = Math.Clamp(fps, 1, 30);
        targetKbps = Math.Clamp(targetKbps, 100, 8000);
        // The server repeats the quality in every live heartbeat: only a real change re-creates the encoder.
        if (_reconfigure ? fps == _pendingFps && targetKbps == _pendingKbps : fps == _currentFps && targetKbps == _currentKbps) return;
        if (_currentFps != 0) log($"live: quality change requested -> {fps} FPS, {targetKbps} kbps");
        _pendingFps = fps;
        _pendingKbps = targetKbps;
        _reconfigure = true;
    }

    private async Task StartPeerAsync(KvsSignaling signaling, LiveMasterConfig config, string viewerId, JsonNode offer, CancellationToken ct)
    {
        var peer = new PeerSession(viewerId, config, signaling, log, ct);
        PeerSession? replaced, evicted = null;
        int count;
        lock (_gate)
        {
            _peers.Remove(viewerId, out replaced);
            if (_peers.Count >= MaxViewers)
            {
                evicted = _peers.Values.MinBy(p => p.CreatedAt);
                if (evicted is not null) _peers.Remove(evicted.ViewerId);
            }
            _peers[viewerId] = peer;
            count = _peers.Count;
        }
        if (replaced is not null) { log($"viewer {viewerId} reconnected: replacing its old peer"); replaced.Dispose(); }
        if (evicted is not null) { log($"too many viewers: dropping the oldest ({evicted.ViewerId})"); evicted.Dispose(); }
        log($"offer from viewer {viewerId} ({count} viewer(s))");
        peer.Connected += () => { Interlocked.Exchange(ref _keyframeRequested, 1); UpdateStreaming(); EnsureLoop(); };
        peer.KeyframeRequested += () => Interlocked.Exchange(ref _keyframeRequested, 1);
        peer.Ended += why => RemovePeer(peer, why);
        await peer.AnswerAsync(offer);
    }

    private void RemovePeer(PeerSession peer, string why)
    {
        bool removed;
        lock (_gate)
        {
            removed = _peers.TryGetValue(peer.ViewerId, out var cur) && ReferenceEquals(cur, peer) && _peers.Remove(peer.ViewerId);
        }
        if (removed) log($"viewer {peer.ViewerId} left: {why}");
        peer.Dispose();
        UpdateStreaming();
    }

    /// <summary>Raise StreamingChanged when the first viewer starts receiving video or the last one stops.</summary>
    private void UpdateStreaming()
    {
        bool now, changed;
        lock (_gate)
        {
            now = _peers.Values.Any(p => p.Streaming);
            changed = now != _wasStreaming;
            _wasStreaming = now;
        }
        if (changed) StreamingChanged?.Invoke(now);
    }

    private void EnsureLoop()
    {
        lock (_gate)
        {
            if (_loop is not null) return;
            var cts = new CancellationTokenSource();
            _loopCts = cts;
            _loop = Task.Run(() => FrameLoopAsync(cts));
        }
    }

    /// <summary>Capture + encode once per frame, send to every connected viewer. Runs while any viewer is connected.</summary>
    private async Task FrameLoopAsync(CancellationTokenSource cts)
    {
        var ct = cts.Token;
        var cfg = _config;
        var fps = Math.Clamp(cfg?.Fps ?? 10, 1, 30);
        var kbps = cfg?.TargetKbps ?? 900;
        var maxWidth = cfg?.MaxWidth ?? 1280;
        if (_reconfigure) { _reconfigure = false; fps = _pendingFps; kbps = _pendingKbps; }
        _currentFps = fps;
        _currentKbps = kbps;
        var encoder = new Vp8Encoder(kbps, fps); // owned by this loop only: created and freed on this task
        var rtpUnits = (uint)(90000 / fps);      // VP8 RTP clock is 90 kHz
        var frames = 0;
        var lastKey = DateTime.MinValue;
        Interlocked.Exchange(ref _keyframeRequested, 1);
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(1000.0 / fps));
            do
            {
                PeerSession[] targets;
                lock (_gate)
                {
                    targets = _peers.Values.Where(p => p.Streaming).ToArray();
                    if (targets.Length == 0) return; // finally clears _loop under the gate
                }
                var frame = ScreenCapture.CaptureBgra(maxWidth);
                if (frame is null) { StopSession("desktop not interactive (locked / secure desktop)"); return; }
                if (_reconfigure)
                {
                    _reconfigure = false;
                    fps = _pendingFps;
                    kbps = _pendingKbps;
                    _currentFps = fps;
                    _currentKbps = kbps;
                    encoder.Dispose();
                    encoder = new Vp8Encoder(kbps, fps);
                    rtpUnits = (uint)(90000 / fps);
                    timer.Period = TimeSpan.FromMilliseconds(1000.0 / fps);
                    lastKey = DateTime.MinValue; // a fresh encoder starts with a keyframe
                    log($"live: now {fps} FPS, {kbps} kbps");
                }
                var sinceKey = DateTime.UtcNow - lastKey;
                var requested = Volatile.Read(ref _keyframeRequested) == 1 && sinceKey >= MinKeyframeGap;
                if (requested || sinceKey >= KeyframeInterval)
                {
                    if (requested) { Interlocked.Exchange(ref _keyframeRequested, 0); _requestedKeyframes++; }
                    encoder.ForceKeyFrame();
                    lastKey = DateTime.UtcNow;
                }
                var encoded = encoder.Encode(frame.Width, frame.Height, frame.Pixels);
                if (encoded is { Length: > 0 } && !ct.IsCancellationRequested)
                    foreach (var p in targets) p.Send(rtpUnits, encoded);
                if (++frames % 100 == 0)
                    log($"sent {frames} frames ({frame.Width}x{frame.Height}) to {targets.Length} viewer(s), keyframes on request: {_requestedKeyframes}");
            }
            while (await timer.WaitForNextTickAsync(ct));
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { StopSession($"capture failed: {ex.Message}"); }
        finally
        {
            encoder.Dispose();
            bool restart;
            lock (_gate)
            {
                if (ReferenceEquals(_loopCts, cts)) { _loop = null; _loopCts = null; _currentFps = 0; _currentKbps = 0; }
                // A viewer connected while this loop was finishing (or right after a stop): start a fresh one for it.
                restart = _loop is null && _peers.Values.Any(p => p.Streaming);
            }
            cts.Dispose();
            if (restart) EnsureLoop();
        }
    }

    /// <summary>One viewer's peer connection. Sends what the shared frame loop encodes.</summary>
    private sealed class PeerSession : IDisposable
    {
        private readonly RTCPeerConnection _pc;
        private readonly KvsSignaling _signaling;
        private readonly Action<string> _log;
        private readonly CancellationTokenSource _cts;
        private int _ended;

        public string ViewerId { get; }
        public DateTime CreatedAt { get; } = DateTime.UtcNow;
        public bool Streaming { get; private set; }
        public event Action<string>? Ended;
        public event Action? Connected;
        public event Action? KeyframeRequested;

        public PeerSession(string viewerId, LiveMasterConfig config, KvsSignaling signaling, Action<string> log, CancellationToken outer)
        {
            ViewerId = viewerId;
            _signaling = signaling;
            _log = log;
            _cts = CancellationTokenSource.CreateLinkedTokenSource(outer);

            var rtcConfig = new RTCConfiguration { iceServers = [] };
            foreach (var s in config.IceServers)
            foreach (var url in s.Urls)
            {
                // SIPSorcery's TURN client speaks UDP/TCP; skip "turns:" over UDP (DTLS), which it can't use.
                if (url.StartsWith("turns:", StringComparison.OrdinalIgnoreCase) && url.Contains("transport=udp")) continue;
                rtcConfig.iceServers.Add(new RTCIceServer { urls = url, username = s.Username, credential = s.Credential });
            }
            _pc = new RTCPeerConnection(rtcConfig);
            _pc.addTrack(new MediaStreamTrack(Vp8Encoder.SdpFormat, MediaStreamStatusEnum.SendOnly));
            // A keyframe when the viewer asks for one (RTCP PLI/FIR, e.g. after packet loss or when its decoder starts).
            _pc.OnReceiveReport += (_, media, rtcp) =>
            {
                if (media != SDPMediaTypesEnum.video || rtcp?.FeedbackMessages is not { Count: > 0 } fbs) return;
                foreach (var fb in fbs)
                    if (fb.Header.PacketType == RTCPReportTypesEnum.PSFB &&
                        fb.Header.PayloadFeedbackMessageType is PSFBFeedbackTypesEnum.PLI or PSFBFeedbackTypesEnum.FIR)
                        KeyframeRequested?.Invoke();
            };
            _pc.onicecandidate += c =>
            {
                if (c is null || _cts.IsCancellationRequested) return;
                _log($"[{Short}] local candidate {c.type} {c.protocol} {c.address}:{c.port}");
                var line = "candidate:" + c.candidate?.Replace("candidate:", "");
                _signaling.SendAsync("ICE_CANDIDATE", ViewerId, new { candidate = line, sdpMid = c.sdpMid ?? "0", sdpMLineIndex = (int)c.sdpMLineIndex }, _cts.Token)
                    .ContinueWith(t => _log("ICE_CANDIDATE send failed: " + t.Exception?.GetBaseException().Message), TaskContinuationOptions.OnlyOnFaulted);
            };
            _pc.onconnectionstatechange += state =>
            {
                _log($"[{Short}] peer {state}");
                if (state == RTCPeerConnectionState.connected && !Streaming)
                {
                    Streaming = true;
                    Connected?.Invoke();
                }
                else if (state is RTCPeerConnectionState.failed or RTCPeerConnectionState.closed or RTCPeerConnectionState.disconnected)
                {
                    End($"peer {state}");
                }
            };
        }

        private string Short => ViewerId.Length > 8 ? ViewerId[..8] : ViewerId;

        public async Task AnswerAsync(JsonNode offer)
        {
            var result = _pc.setRemoteDescription(new RTCSessionDescriptionInit
            {
                type = RTCSdpType.offer,
                sdp = offer["sdp"]?.GetValue<string>() ?? throw new InvalidDataException("offer without sdp"),
            });
            if (result != SetDescriptionResultEnum.OK) { End($"bad offer: {result}"); return; }
            // Let ICE gathering finish (STUN srflx + TURN relay usually take < 1 s) so the answer SDP itself carries
            // every candidate: relay-only viewers then connect even if trickled candidates get lost.
            // RunContinuationsAsynchronously: SIPSorcery raises "complete" inside its own gathering task, and createAnswer
            // below waits for that task. Continuing inline on its thread deadlocked until its 30 s gather timeout.
            var gathered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _pc.onicegatheringstatechange += st => { if (st == RTCIceGatheringState.complete) gathered.TrySetResult(); };
            if (_pc.iceGatheringState != RTCIceGatheringState.complete)
                await Task.WhenAny(gathered.Task, Task.Delay(TimeSpan.FromSeconds(3)));
            if (_ended == 1) return;
            var answer = _pc.createAnswer(null);
            var types = System.Text.RegularExpressions.Regex.Matches(answer.sdp, @"typ (\w+)").Select(m => m.Groups[1].Value);
            _log($"[{Short}] answer candidates: " + string.Join(",", types.GroupBy(t => t).Select(g => $"{g.Key}x{g.Count()}")));
            await _pc.setLocalDescription(answer);
            await _signaling.SendAsync("SDP_ANSWER", ViewerId, new { type = "answer", sdp = answer.sdp }, _cts.Token);
            _log($"[{Short}] answer sent");
        }

        public void AddRemoteCandidate(JsonNode c)
        {
            var cand = c["candidate"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(cand) || _ended == 1) return;
            _pc.addIceCandidate(new RTCIceCandidateInit
            {
                candidate = cand,
                sdpMid = c["sdpMid"]?.GetValue<string>() ?? "0",
                sdpMLineIndex = (ushort)(c["sdpMLineIndex"]?.GetValue<int>() ?? 0),
            });
        }

        public void Send(uint rtpUnits, byte[] encoded)
        {
            if (_ended == 1) return;
            try { _pc.SendVideo(rtpUnits, encoded); }
            catch (Exception ex) { End($"send failed: {ex.Message}"); }
        }

        private void End(string why)
        {
            if (Interlocked.Exchange(ref _ended, 1) == 1) return;
            Ended?.Invoke(why);
        }

        public void Dispose()
        {
            _ended = 1;
            Streaming = false;
            _cts.Cancel();
            try { _pc.close(); } catch { /* already closed */ }
        }
    }
}

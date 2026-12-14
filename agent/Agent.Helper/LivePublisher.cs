using System.Text.Json.Nodes;
using Samarveer.Monitoring.Shared;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// Sits on the device's KVS signaling channel as MASTER. A viewer (admin browser) sends an SDP offer; we
/// answer, exchange ICE candidates and stream the screen as VP8 (SIPSorcery + libvpx) until the viewer
/// leaves, the peer fails, or the desktop stops being interactive (lock / UAC / logoff).
/// One viewer at a time: a new offer replaces the current viewer.
/// </summary>
public sealed class LivePublisher(Action<string> log)
{
    private PeerSession? _session;
    public event Action<bool>? StreamingChanged;
    public bool IsStreaming => _session?.Streaming == true;
    public bool SignalingConnected { get; private set; }

    /// <summary>Connect with this config and serve viewers until the socket closes (KVS GO_AWAY / expiry) or ct.
    /// <paramref name="connected"/> runs once the signaling socket is open.</summary>
    public async Task RunAsync(LiveMasterConfig config, CancellationToken ct, Action? connected = null)
    {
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
                        await StartSessionAsync(signaling, config, msg.SenderClientId, msg.Payload, ct);
                        break;
                    case "ICE_CANDIDATE" when msg.Payload is not null:
                        var current = _session;
                        if (current is not null && current.ViewerId == msg.SenderClientId) current.AddRemoteCandidate(msg.Payload);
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
            // The peer connection keeps streaming without signaling; only stop it when we are shutting down.
            if (ct.IsCancellationRequested) StopSession("publisher stopping");
        }
    }

    public void StopSession(string why)
    {
        var s = Interlocked.Exchange(ref _session, null);
        if (s is null) return;
        log($"stopping stream: {why}");
        s.Dispose();
        StreamingChanged?.Invoke(false);
    }

    /// <summary>Change the live encoder's FPS / bitrate mid-session (quality switch), without reconnecting.</summary>
    public void Reconfigure(int fps, int targetKbps) => _session?.Reconfigure(fps, targetKbps);

    private async Task StartSessionAsync(KvsSignaling signaling, LiveMasterConfig config, string viewerId, JsonNode offer, CancellationToken ct)
    {
        StopSession("new viewer");
        log($"offer from viewer {viewerId}");
        var session = new PeerSession(viewerId, config, signaling, log, ct);
        session.Ended += why => { if (ReferenceEquals(_session, session)) StopSession(why); };
        session.Started += () => StreamingChanged?.Invoke(true);
        _session = session;
        await session.AnswerAsync(offer);
    }

    private sealed class PeerSession : IDisposable
    {
        private readonly RTCPeerConnection _pc;
        private Vp8Encoder _encoder; // swapped on a mid-session quality change (under _encoderLock)
        private volatile int _currentFps;
        private volatile int _currentKbps;
        private volatile int _pendingFps;
        private volatile int _pendingKbps;
        private volatile bool _reconfigure;
        // libvpx is not thread-safe and must never be freed while a frame is being encoded: Stop/peer-close
        // arrive on other threads while the frame loop is mid-encode (that crashed the helper in vpxmd.dll).
        // Encoding and disposal therefore share this lock, and the loop checks _encoderDisposed inside it.
        private readonly Lock _encoderLock = new();
        private bool _encoderDisposed;
        private readonly KvsSignaling _signaling;
        private readonly LiveMasterConfig _config;
        private readonly Action<string> _log;
        private readonly CancellationTokenSource _cts;
        private int _ended;
        private int _keyframeRequested = 1; // first frame is a keyframe
        private static readonly TimeSpan KeyframeInterval = TimeSpan.FromSeconds(10);
        private static readonly TimeSpan MinKeyframeGap = TimeSpan.FromMilliseconds(500); // limit request storms
        private int _requestedKeyframes;

        public string ViewerId { get; }
        public bool Streaming { get; private set; }
        public event Action<string>? Ended;
        public event Action? Started;

        public PeerSession(string viewerId, LiveMasterConfig config, KvsSignaling signaling, Action<string> log, CancellationToken outer)
        {
            ViewerId = viewerId;
            _config = config;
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
            _currentFps = Math.Clamp(config.Fps, 1, 30);
            _currentKbps = config.TargetKbps;
            _encoder = new Vp8Encoder(_currentKbps, _currentFps);
            _pc = new RTCPeerConnection(rtcConfig);
            _pc.addTrack(new MediaStreamTrack(Vp8Encoder.SdpFormat, MediaStreamStatusEnum.SendOnly));
            // Plan change C3: a keyframe when the viewer asks for one (RTCP PLI/FIR, e.g. after packet loss or
            // when its decoder starts), in addition to the regular one every KeyframeInterval.
            _pc.OnReceiveReport += (_, media, rtcp) =>
            {
                if (media != SDPMediaTypesEnum.video || rtcp?.FeedbackMessages is not { Count: > 0 } fbs) return;
                foreach (var fb in fbs)
                    if (fb.Header.PacketType == RTCPReportTypesEnum.PSFB &&
                        fb.Header.PayloadFeedbackMessageType is PSFBFeedbackTypesEnum.PLI or PSFBFeedbackTypesEnum.FIR)
                        Interlocked.Exchange(ref _keyframeRequested, 1);
            };
            _pc.onicecandidate += c =>
            {
                if (c is null || _cts.IsCancellationRequested) return;
                _log($"local candidate {c.type} {c.protocol} {c.address}:{c.port}");
                var line = "candidate:" + c.candidate?.Replace("candidate:", "");
                _log("send " + line);
                _signaling.SendAsync("ICE_CANDIDATE", ViewerId, new { candidate = line, sdpMid = c.sdpMid ?? "0", sdpMLineIndex = (int)c.sdpMLineIndex }, _cts.Token)
                    .ContinueWith(t => _log("ICE_CANDIDATE send failed: " + t.Exception?.GetBaseException().Message), TaskContinuationOptions.OnlyOnFaulted);
            };
            _pc.onconnectionstatechange += state =>
            {
                _log($"peer {state}");
                if (state == RTCPeerConnectionState.connected && !Streaming)
                {
                    Streaming = true;
                    Started?.Invoke();
                    _ = Task.Run(() => FrameLoopAsync(_cts.Token));
                }
                else if (state is RTCPeerConnectionState.failed or RTCPeerConnectionState.closed or RTCPeerConnectionState.disconnected)
                {
                    End($"peer {state}");
                }
            };
        }

        public async Task AnswerAsync(JsonNode offer)
        {
            var result = _pc.setRemoteDescription(new RTCSessionDescriptionInit
            {
                type = RTCSdpType.offer,
                sdp = offer["sdp"]?.GetValue<string>() ?? throw new InvalidDataException("offer without sdp"),
            });
            if (result != SetDescriptionResultEnum.OK) { End($"bad offer: {result}"); return; }
            // Let ICE gathering finish (STUN srflx + TURN relay usually take < 1 s) so the answer SDP itself
            // carries every candidate. Candidates trickled after the answer were observed not to reach a
            // browser viewer through KVS; with them in the SDP, relay-only viewers still connect.
            var gathered = new TaskCompletionSource();
            _pc.onicegatheringstatechange += st => { if (st == RTCIceGatheringState.complete) gathered.TrySetResult(); };
            if (_pc.iceGatheringState != RTCIceGatheringState.complete)
                await Task.WhenAny(gathered.Task, Task.Delay(TimeSpan.FromSeconds(3)));
            var answer = _pc.createAnswer(null);
            var types = System.Text.RegularExpressions.Regex.Matches(answer.sdp, @"typ (\w+)").Select(m => m.Groups[1].Value);
            _log("answer candidates: " + string.Join(",", types.GroupBy(t => t).Select(g => $"{g.Key}x{g.Count()}")));
            await _pc.setLocalDescription(answer);
            await _signaling.SendAsync("SDP_ANSWER", ViewerId, new { type = "answer", sdp = answer.sdp }, _cts.Token);
            _log("answer sent");
        }

        public void AddRemoteCandidate(JsonNode c)
        {
            var cand = c["candidate"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(cand)) return;
            _log("remote candidate " + System.Text.RegularExpressions.Regex.Match(cand, @"typ (\w+)").Groups[1].Value + " " + cand.Split(' ').ElementAtOrDefault(2));
            _pc.addIceCandidate(new RTCIceCandidateInit
            {
                candidate = cand,
                sdpMid = c["sdpMid"]?.GetValue<string>() ?? "0",
                sdpMLineIndex = (ushort)(c["sdpMLineIndex"]?.GetValue<int>() ?? 0),
            });
        }

        /// <summary>Queue a mid-session change of the encoder's FPS / bitrate; the frame loop applies it on its next tick.</summary>
        public void Reconfigure(int fps, int targetKbps)
        {
            fps = Math.Clamp(fps, 1, 30);
            targetKbps = Math.Clamp(targetKbps, 100, 8000);
            if (fps == _currentFps && targetKbps == _currentKbps) return;
            _pendingFps = fps;
            _pendingKbps = targetKbps;
            _reconfigure = true;
            _log($"live: quality change requested -> {fps} FPS, {targetKbps} kbps");
        }

        private async Task FrameLoopAsync(CancellationToken ct)
        {
            var fps = _currentFps;
            var interval = TimeSpan.FromMilliseconds(1000.0 / fps);
            var rtpUnits = (uint)(90000 / fps); // VP8 RTP clock is 90 kHz
            using var timer = new PeriodicTimer(interval);
            var frames = 0;
            var lastKey = DateTime.MinValue;
            try
            {
                do
                {
                    var frame = ScreenCapture.CaptureBgra(_config.MaxWidth);
                    if (frame is null) { End("desktop not interactive (locked / secure desktop)"); return; }
                    byte[]? encoded;
                    lock (_encoderLock)
                    {
                        if (_encoderDisposed || ct.IsCancellationRequested) return;
                        if (_reconfigure)
                        {
                            _reconfigure = false;
                            _currentFps = _pendingFps;
                            _currentKbps = _pendingKbps;
                            _encoder.Dispose();
                            _encoder = new Vp8Encoder(_currentKbps, _currentFps);
                            fps = _currentFps;
                            interval = TimeSpan.FromMilliseconds(1000.0 / fps);
                            rtpUnits = (uint)(90000 / fps);
                            timer.Period = interval; // PeriodicTimer.Period is settable (.NET 8+)
                            lastKey = DateTime.MinValue; // a fresh encoder starts with a keyframe
                            _log($"live: now {fps} FPS, {_currentKbps} kbps");
                        }
                        var sinceKey = DateTime.UtcNow - lastKey;
                        var requested = Volatile.Read(ref _keyframeRequested) == 1 && sinceKey >= MinKeyframeGap;
                        if (requested || sinceKey >= KeyframeInterval)
                        {
                            if (requested) { Interlocked.Exchange(ref _keyframeRequested, 0); _requestedKeyframes++; }
                            _encoder.ForceKeyFrame();
                            lastKey = DateTime.UtcNow;
                        }
                        encoded = _encoder.Encode(frame.Width, frame.Height, frame.Pixels);
                    }
                    if (encoded is { Length: > 0 } && !ct.IsCancellationRequested) _pc.SendVideo(rtpUnits, encoded);
                    if (++frames % 100 == 0) _log($"sent {frames} frames ({frame.Width}x{frame.Height}), keyframes on request: {_requestedKeyframes}");
                }
                while (await timer.WaitForNextTickAsync(ct));
            }
            catch (OperationCanceledException) { }
            catch (Exception ex) { End($"capture failed: {ex.Message}"); }
        }

        private void End(string why)
        {
            if (Interlocked.Exchange(ref _ended, 1) == 1) return;
            Ended?.Invoke(why);
        }

        public void Dispose()
        {
            _ended = 1;
            _cts.Cancel();
            try { _pc.close(); } catch { /* already closed */ }
            lock (_encoderLock) // waits for an in-progress encode (~16 ms) to finish
            {
                if (_encoderDisposed) return;
                _encoderDisposed = true;
                _encoder.Dispose();
            }
            // _cts is not disposed: the frame loop may still be awaiting its token; it holds no timers.
        }
    }
}

// DEV: LiveViewerProbe <viewer.json> <seconds> [--relay]
// Joins the KVS channel as VIEWER, offers to receive video, and reports frames received.
using System.Text.Json;
using System.Text.Json.Nodes;
using Samarveer.Monitoring.Helper;
using SIPSorcery.Net;
using Microsoft.Extensions.Logging;
using SIPSorceryMedia.Abstractions;

var cfg = JsonNode.Parse(File.ReadAllText(args[0]))!;
var seconds = int.Parse(args[1]);
var relay = args.Contains("--relay");
var turnOnly = args.Contains("--turn-only");
if (args.Contains("--debug"))
    SIPSorcery.LogFactory.Set(Microsoft.Extensions.Logging.LoggerFactory.Create(b => b
        .AddSimpleConsole(o => { o.SingleLine = true; o.TimestampFormat = "HH:mm:ss.fff "; })
        .SetMinimumLevel(args.Contains("--trace") ? Microsoft.Extensions.Logging.LogLevel.Trace : Microsoft.Extensions.Logging.LogLevel.Debug)));
void Log(string m) => Console.WriteLine($"{DateTime.Now:HH:mm:ss.fff} {m}");

var rtc = new RTCConfiguration { iceServers = [], iceTransportPolicy = relay ? RTCIceTransportPolicy.relay : RTCIceTransportPolicy.all };
foreach (var s in cfg["iceServers"]!.AsArray())
foreach (var u in s!["urls"]!.AsArray())
{
    var url = u!.GetValue<string>();
    if (url.StartsWith("turns:") && url.Contains("transport=udp")) continue;
    if (turnOnly && (!url.StartsWith("turn:") || rtc.iceServers.Count > 0)) continue; // exactly one TURN/UDP server
    rtc.iceServers.Add(new RTCIceServer { urls = url, username = s["username"]?.GetValue<string>(), credential = s["credential"]?.GetValue<string>() });
}
var pc = new RTCPeerConnection(rtc);
pc.addTrack(new MediaStreamTrack(new VideoFormat(VideoCodecsEnum.VP8, 96), MediaStreamStatusEnum.RecvOnly));
long frames = 0, bytes = 0;
DateTime? firstFrame = null;
pc.OnVideoFrameReceived += (ep, ts, frame, fmt) =>
{
    firstFrame ??= DateTime.Now;
    Interlocked.Increment(ref frames);
    Interlocked.Add(ref bytes, frame.Length);
};
pc.onconnectionstatechange += st => Log($"peer {st}");
pc.oniceconnectionstatechange += st => Log($"ice {st}");
pc.onicegatheringstatechange += st => Log($"gathering {st}");
Log("ice servers: " + string.Join(" | ", rtc.iceServers.Select(s => s.urls)));

using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
await using var sig = new KvsSignaling(Log);
await sig.ConnectAsync(cfg["signalingUrl"]!.GetValue<string>(), cts.Token);
pc.onicecandidate += c =>
{
    if (c is null) return;
    Log($"local candidate {c.type} {c.protocol} {c.address}:{c.port}");
    if (relay && c.type != RTCIceCandidateType.relay) return;
    _ = sig.SendAsync("ICE_CANDIDATE", null, new { candidate = "candidate:" + c.candidate?.Replace("candidate:", ""), sdpMid = c.sdpMid ?? "0", sdpMLineIndex = (int)c.sdpMLineIndex }, cts.Token);
};
var offer = pc.createOffer(null);
await pc.setLocalDescription(offer);
await sig.SendAsync("SDP_OFFER", null, new { type = "offer", sdp = offer.sdp }, cts.Token);
Log($"offer sent (relay only: {relay})");

var reporter = Task.Run(async () =>
{
    while (!cts.IsCancellationRequested)
    {
        await Task.Delay(3000, cts.Token).ContinueWith(_ => { });
        Log($"frames {Interlocked.Read(ref frames)}, {Interlocked.Read(ref bytes) / 1024} KB, ice {pc.iceConnectionState}");
    }
});
try
{
    while (!cts.IsCancellationRequested)
    {
        var m = await sig.ReceiveAsync(cts.Token);
        if (m is null) break;
        if (m.Type == "SDP_ANSWER")
        {
            var r = pc.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.answer, sdp = m.Payload!["sdp"]!.GetValue<string>() });
            Log($"answer applied: {r}");
        }
        else if (m.Type == "ICE_CANDIDATE" && m.Payload?["candidate"] is { } c)
        {
            Log("remote " + c.GetValue<string>());
            pc.addIceCandidate(new RTCIceCandidateInit { candidate = c.GetValue<string>(), sdpMid = m.Payload["sdpMid"]?.GetValue<string>() ?? "0", sdpMLineIndex = (ushort)(m.Payload["sdpMLineIndex"]?.GetValue<int>() ?? 0) });
        }
        else Log($"signaling {m.Type} {m.Payload?.ToJsonString()}");
    }
}
catch (OperationCanceledException) { }
var nominated = pc.iceConnectionState;
pc.close();
var secs = firstFrame is null ? 0 : (DateTime.Now - firstFrame.Value).TotalSeconds;
Log($"RESULT frames={frames} kb={bytes / 1024} fps={(secs > 0 ? frames / secs : 0):F1} ice={nominated} relay={relay}");
return frames > 0 ? 0 : 1;

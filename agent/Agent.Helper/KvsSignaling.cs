using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// Kinesis Video Streams WebRTC signaling over a presigned WSS URL.
/// In:  { "messageType": "SDP_OFFER" | "ICE_CANDIDATE" | "GO_AWAY" | "RECONNECT_ICE_SERVER" | "STATUS_RESPONSE",
///        "messagePayload": base64(JSON), "senderClientId": "..." }
/// Out: { "action": "SDP_ANSWER" | "ICE_CANDIDATE", "recipientClientId": "...", "messagePayload": base64(JSON) }
/// </summary>
public sealed class KvsSignaling(Action<string> log) : IAsyncDisposable
{
    private readonly ClientWebSocket _ws = new();
    // Own connection handler: IPv6 / IPv4 race (FastConnect), like the agent's HTTP calls. Lives as long as the socket.
    private readonly HttpMessageInvoker _invoker = new(FastConnect.Handler(TimeSpan.FromSeconds(15)));
    private readonly SemaphoreSlim _sendGate = new(1, 1);
    private long _seq;

    public sealed record Message(string Type, string? SenderClientId, JsonNode? Payload);

    public async Task ConnectAsync(string presignedUrl, CancellationToken ct)
    {
        _ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(30);
        await _ws.ConnectAsync(new Uri(presignedUrl), _invoker, ct);
        log("signaling connected");
    }

    /// <summary>Next message, or null when the socket closed.</summary>
    public async Task<Message?> ReceiveAsync(CancellationToken ct)
    {
        var buffer = new byte[64 * 1024];
        while (_ws.State == WebSocketState.Open)
        {
            using var ms = new MemoryStream();
            WebSocketReceiveResult r;
            do
            {
                r = await _ws.ReceiveAsync(buffer, ct);
                if (r.MessageType == WebSocketMessageType.Close) return null;
                ms.Write(buffer, 0, r.Count);
            } while (!r.EndOfMessage);
            if (ms.Length == 0) continue; // KVS sends empty frames as keep-alives
            var node = JsonNode.Parse(ms.ToArray());
            var type = node?["messageType"]?.GetValue<string>() ?? "";
            var payloadB64 = node?["messagePayload"]?.GetValue<string>();
            JsonNode? payload = null;
            if (!string.IsNullOrEmpty(payloadB64))
            {
                var json = Encoding.UTF8.GetString(Convert.FromBase64String(payloadB64));
                try { payload = JsonNode.Parse(json); } catch (JsonException) { payload = JsonValue.Create(json); }
            }
            return new Message(type, node?["senderClientId"]?.GetValue<string>(), payload);
        }
        return null;
    }

    /// <param name="recipientClientId">The viewer, when sending as master; null when a viewer sends to the master.</param>
    public Task SendAsync(string action, string? recipientClientId, object payload, CancellationToken ct)
    {
        var msg = new JsonObject
        {
            ["action"] = action,
            ["messagePayload"] = Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload))),
        };
        if (recipientClientId is not null) msg["recipientClientId"] = recipientClientId;
        // With a correlationId, KVS answers a rejected message with a STATUS_RESPONSE saying why.
        msg["correlationId"] = $"{action}-{Interlocked.Increment(ref _seq)}";
        return SendRawAsync(msg.ToJsonString(), ct);
    }

    private async Task SendRawAsync(string text, CancellationToken ct)
    {
        await _sendGate.WaitAsync(ct);
        try { await _ws.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, ct); }
        finally { _sendGate.Release(); }
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            if (_ws.State == WebSocketState.Open)
                await _ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", new CancellationTokenSource(2000).Token);
        }
        catch { /* closing anyway */ }
        _ws.Dispose();
        _invoker.Dispose();
    }
}

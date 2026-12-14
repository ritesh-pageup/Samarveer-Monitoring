using System.Text.Json.Serialization;

namespace Samarveer.Monitoring.Shared;

/// <summary>ICE server as returned by the monitoring server (browser RTCIceServer shape).</summary>
public sealed record IceServerConfig(
    [property: JsonPropertyName("urls")] string[] Urls,
    [property: JsonPropertyName("username")] string? Username,
    [property: JsonPropertyName("credential")] string? Credential);

/// <summary>What the publisher needs to sit on its KVS signaling channel as MASTER (presigned, ~5 min to connect).</summary>
public sealed record LiveMasterConfig(
    [property: JsonPropertyName("signalingUrl")] string SignalingUrl,
    [property: JsonPropertyName("iceServers")] IceServerConfig[] IceServers,
    [property: JsonPropertyName("maxWidth")] int MaxWidth = 1280,
    [property: JsonPropertyName("fps")] int Fps = 10,
    [property: JsonPropertyName("targetKbps")] int TargetKbps = 900,
    [property: JsonPropertyName("sessionId")] string? SessionId = null);

using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Samarveer.Monitoring.Shared;

public sealed class ApiException(HttpStatusCode status, string message) : Exception(message)
{
    public HttpStatusCode Status { get; } = status;
    public bool IsUnauthorized => Status == HttpStatusCode.Unauthorized;
    /// <summary>4xx other than 401/408/429: the request itself is wrong, retrying won't help.</summary>
    public bool IsPermanent => (int)Status is >= 400 and < 500 && Status is not (HttpStatusCode.Unauthorized or HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests);
}

/// <summary>Client for the monitoring server's /api/agent/* routes (admin-web).</summary>
public sealed class MonitoringApiClient(HttpClient http)
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>
    /// Connections are recycled every 2 minutes and closed after 30 s idle, so a connection from before sleep /
    /// hibernate or a network change is never reused for long, and the server's name is looked up again regularly.
    /// </summary>
    public static HttpClient CreateHttp(string serverUrl, TimeSpan? timeout = null) => new(new SocketsHttpHandler
    {
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(30),
        ConnectTimeout = TimeSpan.FromSeconds(10),
        ConnectCallback = FastConnect.ConnectAsync, // IPv6 / IPv4 race: a half-working IPv6 can't stall every connect
    })
    {
        BaseAddress = new Uri(serverUrl.TrimEnd('/') + "/"),
        Timeout = timeout ?? TimeSpan.FromSeconds(20),
        DefaultRequestHeaders = { UserAgent = { new ProductInfoHeaderValue("SamarveerMonitoringAgent", DeviceInfo.AgentVersion) } },
    };

    public async Task<RegisterResult> RegisterAsync(string enrollmentKey, RegisterRequest body, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "api/agent/register") { Content = JsonContent.Create(body, options: Json) };
        req.Headers.Add("X-Enrollment-Key", enrollmentKey);
        var env = await SendAsync<Envelope<RegisterResult>>(req, ct);
        return env.Data ?? throw new ApiException(HttpStatusCode.BadGateway, "Empty register response");
    }

    /// <summary>Heartbeat. Reports the live session and the card preview being served; returns settings and any
    /// start/stop command for either.</summary>
    public async Task<HeartbeatResult> HeartbeatAsync(string token, string? windowsUser, string state, string? liveSessionId, CancellationToken ct = default,
        string? livePreviewId = null)
    {
        var data = await PostAsync(token, "api/agent/heartbeat", new { windowsUser, agentVersion = DeviceInfo.AgentVersion, state, liveSessionId, livePreviewId }, ct);
        if (data.ValueKind != JsonValueKind.Object) return new HeartbeatResult(null, null, null, null);
        string? startId = null, startJson = null, stopId = null;
        if (data.TryGetProperty("startLive", out var start) && start.ValueKind == JsonValueKind.Object)
        {
            startId = start.TryGetProperty("sessionId", out var sid) ? sid.GetString() : null;
            startJson = start.GetRawText();
        }
        if (data.TryGetProperty("stopLive", out var stop) && stop.ValueKind == JsonValueKind.Object && stop.TryGetProperty("sessionId", out var stid))
            stopId = stid.GetString();
        var captureNow = data.TryGetProperty("captureNow", out var cn) && cn.ValueKind == JsonValueKind.True;
        string? reconfigId = null; int reconfigFps = 0, reconfigKbps = 0;
        if (data.TryGetProperty("liveReconfigure", out var rc) && rc.ValueKind == JsonValueKind.Object)
        {
            reconfigId = rc.TryGetProperty("sessionId", out var rsid) ? rsid.GetString() : null;
            if (rc.TryGetProperty("fps", out var rfps) && rfps.ValueKind == JsonValueKind.Number) reconfigFps = rfps.GetInt32();
            if (rc.TryGetProperty("targetKbps", out var rk) && rk.ValueKind == JsonValueKind.Number) reconfigKbps = rk.GetInt32();
        }
        string? previewId = null, previewJson = null, stopPreviewId = null;
        if (data.TryGetProperty("startPreview", out var sp) && sp.ValueKind == JsonValueKind.Object)
        {
            previewId = sp.TryGetProperty("previewId", out var pid) ? pid.GetString() : null;
            previewJson = sp.GetRawText();
        }
        if (data.TryGetProperty("stopPreview", out var xp) && xp.ValueKind == JsonValueKind.Object && xp.TryGetProperty("previewId", out var xpid))
            stopPreviewId = xpid.GetString();
        return new HeartbeatResult(data.Deserialize<AgentSettings>(Json), startId, startJson, stopId, captureNow, reconfigId, reconfigFps, reconfigKbps,
            previewId, previewJson, stopPreviewId);
    }

    /// <summary>Tell the server this PC is connected to its card-preview channel (the card's viewer may now offer).</summary>
    public Task PreviewReadyAsync(string token, string previewId, CancellationToken ct = default) =>
        PostAsync(token, "api/agent/live/preview-ready", new { previewId }, ct);

    /// <summary>Tell the server this PC is connected to the live session's KVS channel (the viewer may now offer).</summary>
    public Task LiveReadyAsync(string token, string sessionId, CancellationToken ct = default) =>
        PostAsync(token, "api/agent/live/ready", new { sessionId }, ct);

    public async Task<PresignResult> PresignScreenshotAsync(string token, PresignRequest body, CancellationToken ct = default)
    {
        var data = await PostAsync(token, "api/agent/screenshots/presign", body, ct);
        return data.Deserialize<PresignResult>(Json) ?? throw new ApiException(HttpStatusCode.BadGateway, "Empty presign response");
    }

    /// <summary>PUT the JPEG straight to S3 with the pre-signed URL (no auth header: the URL is the credential).</summary>
    public async Task UploadAsync(PresignResult presign, byte[] jpeg, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Put, presign.UploadUrl) { Content = new ByteArrayContent(jpeg) };
        req.Content.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        using var res = await http.SendAsync(req, ct);
        if (!res.IsSuccessStatusCode)
        {
            var text = await res.Content.ReadAsStringAsync(ct);
            // 403 = URL expired/signature mismatch: presign again rather than drop the screenshot.
            throw new ApiException(res.StatusCode == HttpStatusCode.Forbidden ? HttpStatusCode.RequestTimeout : res.StatusCode,
                $"S3 upload failed: {(int)res.StatusCode} {text[..Math.Min(text.Length, 300)]}");
        }
    }

    public Task SendEventsAsync(string token, IReadOnlyList<AgentEvent> events, CancellationToken ct = default) =>
        PostAsync(token, "api/agent/events", new { events }, ct);

    /// <summary>Uninstall check (no device token: the admin's one-time code is the credential). Throws ApiException 403
    /// for a wrong, expired or used code.</summary>
    public async Task VerifyUninstallAsync(string machineGuid, string code, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "api/agent/uninstall/verify") { Content = JsonContent.Create(new { machineGuid, code }, options: Json) };
        await SendAsync<Envelope<JsonElement>>(req, ct);
    }

    private async Task<JsonElement> PostAsync(string token, string path, object body, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body, options: Json) };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return (await SendAsync<Envelope<JsonElement>>(req, ct)).Data;
    }

    private async Task<T> SendAsync<T>(HttpRequestMessage req, CancellationToken ct)
    {
        using var res = await http.SendAsync(req, ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
        {
            string message = text;
            try { message = JsonSerializer.Deserialize<Envelope<JsonElement>>(text, Json)?.Message ?? text; } catch (JsonException) { }
            throw new ApiException(res.StatusCode, $"{(int)res.StatusCode} {message}".Trim());
        }
        return JsonSerializer.Deserialize<T>(text, Json)!;
    }

    private sealed record Envelope<TData>(bool Success, string? Message, TData? Data);
}

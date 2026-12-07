using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace PageUp.Monitoring.Shared;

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

    public static HttpClient CreateHttp(string serverUrl, TimeSpan? timeout = null) => new()
    {
        BaseAddress = new Uri(serverUrl.TrimEnd('/') + "/"),
        Timeout = timeout ?? TimeSpan.FromSeconds(20),
        DefaultRequestHeaders = { UserAgent = { new ProductInfoHeaderValue("PageUpMonitoringAgent", DeviceInfo.AgentVersion) } },
    };

    public async Task<RegisterResult> RegisterAsync(string enrollmentKey, RegisterRequest body, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "api/agent/register") { Content = JsonContent.Create(body, options: Json) };
        req.Headers.Add("X-Enrollment-Key", enrollmentKey);
        var env = await SendAsync<Envelope<RegisterResult>>(req, ct);
        return env.Data ?? throw new ApiException(HttpStatusCode.BadGateway, "Empty register response");
    }

    /// <summary>Heartbeat. Reports the live session being served; returns settings and any start/stop live command.</summary>
    public async Task<HeartbeatResult> HeartbeatAsync(string token, string? windowsUser, string state, string? liveSessionId, CancellationToken ct = default)
    {
        var data = await PostAsync(token, "api/agent/heartbeat", new { windowsUser, agentVersion = DeviceInfo.AgentVersion, state, liveSessionId }, ct);
        if (data.ValueKind != JsonValueKind.Object) return new HeartbeatResult(null, null, null, null);
        string? startId = null, startJson = null, stopId = null;
        if (data.TryGetProperty("startLive", out var start) && start.ValueKind == JsonValueKind.Object)
        {
            startId = start.TryGetProperty("sessionId", out var sid) ? sid.GetString() : null;
            startJson = start.GetRawText();
        }
        if (data.TryGetProperty("stopLive", out var stop) && stop.ValueKind == JsonValueKind.Object && stop.TryGetProperty("sessionId", out var stid))
            stopId = stid.GetString();
        return new HeartbeatResult(data.Deserialize<AgentSettings>(Json), startId, startJson, stopId);
    }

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

using System.Text;
using System.Text.Json;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Plan change C1: live view is driven only by the heartbeat response. startLive -> the helper connects to
/// the device's KVS channel (presigned URL from the server; no AWS credentials on the PC) and, once
/// connected, the server is told "ready" so the admin's viewer sends its offer. stopLive -> the helper
/// stops streaming and disconnects. The session being served is reported in every heartbeat; if the helper
/// loses its connection (and no viewer is receiving), the session is dropped so the next heartbeat's
/// startLive reconnects with a fresh URL.
/// </summary>
public sealed class LiveCoordinator(HelperHost helper, DeviceRegistrar registrar, ILogger<LiveCoordinator> log) : BackgroundService
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private volatile string? _current;
    private int _helperVersion = -1;
    private int _appliedFps;
    private int _appliedKbps;
    private CancellationToken _stopping;

    /// <summary>The live session this PC is serving (reported in each heartbeat), or null.</summary>
    public string? CurrentSessionId => _current;

    /// <summary>Act on a heartbeat result (returns at once; the work is serialized in the background).</summary>
    public void Handle(HeartbeatResult r)
    {
        if (r.StopLiveSessionId is not null) _ = Task.Run(() => StopAsync(r.StopLiveSessionId, "server: session ended"));
        if (r.StartLiveSessionId is not null && r.StartLiveJson is not null) _ = Task.Run(() => StartAsync(r.StartLiveSessionId, r.StartLiveJson));
        if (r.ReconfigureLiveSessionId is not null && r.ReconfigureLiveSessionId == _current
            && (r.ReconfigureFps != _appliedFps || r.ReconfigureKbps != _appliedKbps))
            _ = Task.Run(() => ReconfigureAsync(r.ReconfigureLiveSessionId, r.ReconfigureFps, r.ReconfigureKbps));
    }

    /// <summary>Apply a mid-session quality change (new FPS / bitrate) to the running session, without reconnecting.</summary>
    private async Task ReconfigureAsync(string sessionId, int fps, int kbps)
    {
        await _gate.WaitAsync(_stopping);
        try
        {
            if (_current != sessionId || (fps == _appliedFps && kbps == _appliedKbps)) return;
            await helper.ReconfigureLiveAsync(fps, kbps, _stopping);
            _appliedFps = fps;
            _appliedKbps = kbps;
            log.LogInformation("Live session {Session}: encoder set to {Fps} FPS, {Kbps} kbps", sessionId, fps, kbps);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning("Live reconfigure failed: {Error}", ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task StartAsync(string sessionId, string json)
    {
        await _gate.WaitAsync(_stopping);
        try
        {
            if (_current == sessionId) return;
            log.LogInformation("Live session {Session} requested: connecting", sessionId);
            var r = await helper.StartLiveAsync(Encoding.UTF8.GetBytes(json), _stopping);
            if (r is null || r.Status != HelperProtocol.StatusOk || (r.IdleMilliseconds & HelperProtocol.LiveFlagSignaling) == 0)
            {
                log.LogWarning("Live session {Session}: helper could not connect (see %TEMP%\\Samarveer.Monitoring.Helper.log); will retry on the next heartbeat", sessionId);
                return;
            }
            var client = registrar.CreateClient(TimeSpan.FromSeconds(15));
            try
            {
                await client.LiveReadyAsync(await registrar.GetTokenAsync(_stopping), sessionId, _stopping);
            }
            catch (ApiException ex) when (ex.IsPermanent)
            {
                log.LogInformation("Live session {Session} is no longer active: disconnecting", sessionId);
                await helper.StopLiveAsync(_stopping);
                return;
            }
            _current = sessionId;
            _helperVersion = helper.ConnectionVersion;
            try
            {
                var cfg = JsonSerializer.Deserialize<LiveMasterConfig>(json);
                if (cfg is not null) { _appliedFps = cfg.Fps; _appliedKbps = cfg.TargetKbps; }
            }
            catch (JsonException) { /* the quality heartbeat will reconcile it */ }
            log.LogInformation("Live session {Session}: connected, waiting for the viewer", sessionId);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning("Live session {Session} start failed: {Error}", sessionId, ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task StopAsync(string sessionId, string why)
    {
        await _gate.WaitAsync(_stopping);
        try
        {
            await helper.StopLiveAsync(_stopping);
            if (_current == sessionId || _current is null) _current = null;
            log.LogInformation("Live session {Session} ended ({Why})", sessionId, why);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning("Live stop failed: {Error}", ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>While serving a session, check every 5 s that the helper is still connected or streaming.</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _stopping = stoppingToken;
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken).ContinueWith(_ => { }, TaskScheduler.Default);
            var current = _current;
            if (current is null) continue;
            try
            {
                var lost = helper.ConnectionVersion != _helperVersion;
                if (!lost)
                {
                    var r = await helper.LiveStatusAsync(stoppingToken);
                    lost = r is null || r.IdleMilliseconds == 0;
                }
                if (lost && _current == current)
                {
                    log.LogInformation("Live session {Session}: helper no longer connected; reconnecting on the next heartbeat", current);
                    _current = null;
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { log.LogDebug("Live status check failed: {Error}", ex.Message); }
        }
    }
}

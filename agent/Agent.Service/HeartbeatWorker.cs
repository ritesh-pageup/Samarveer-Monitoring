using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Liveness ping every HeartbeatSeconds (server-set: 15 s normally, 5 s during a live session). On stop: 'stopping'
/// when Windows shuts down (no alert), 'service_stopping' when the service is stopped while Windows keeps running
/// (an upgrade or authorized uninstall is fine; otherwise the server raises an 'agent stopped' tamper alert). The response carries settings and live commands
/// (startLive / stopLive), handed to the LiveCoordinator.
/// </summary>
public sealed class HeartbeatWorker(DeviceRegistrar registrar, AgentSettingsStore settings, LiveCoordinator live, PreviewCoordinator preview, SessionTracker session, ScreenshotTrigger screenshots, NetworkWatcher network, ILogger<HeartbeatWorker> log)
    : BackgroundService
{
    // One client for the process: the final 'stopping' ping reuses the warm connection (shutdown time is short).
    private MonitoringApiClient? _client;
    private MonitoringApiClient Client => _client ??= registrar.CreateClient(TimeSpan.FromSeconds(10));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var client = Client;
        var failures = 0;
        do
        {
            try
            {
                await SendAsync(client, "running", stoppingToken);
                if (failures > 0) log.LogInformation("Connection to the server restored after {Failures} failed heartbeats", failures);
                failures = 0;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                network.OnFailure(ex);
                if (failures++ % 20 == 0) log.LogWarning("Heartbeat failed ({Failures}x): {Error}", failures, NetworkWatcher.Describe(ex));
                // After a few failures start over with fresh connections (a pooled one may be dead after sleep).
                if (failures % 3 == 0) { _client = null; client = Client; }
            }
        }
        // Waits the heartbeat interval, or less when the PC resumes / the network comes back.
        while (await network.WaitAsync(TimeSpan.FromSeconds(Math.Clamp(settings.Current.HeartbeatSeconds, 5, 300)), stoppingToken));
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(TimeSpan.FromSeconds(3));
            await SendAsync(Client, session.SystemShuttingDown ? "stopping" : "service_stopping", cts.Token);
        }
        catch (Exception ex)
        {
            log.LogInformation("Could not send stopping heartbeat: {Error}", ex.Message);
        }
    }

    private async Task SendAsync(MonitoringApiClient client, string state, CancellationToken ct)
    {
        var token = await registrar.GetTokenAsync(ct);
        HeartbeatResult r;
        try
        {
            r = await client.HeartbeatAsync(token, ActiveUser.Current(), state, live.CurrentSessionId, ct, preview.CurrentPreviewId);
        }
        catch (ApiException ex) when (ex.IsUnauthorized)
        {
            token = await registrar.ReregisterAsync(token, ct);
            r = await client.HeartbeatAsync(token, ActiveUser.Current(), state, live.CurrentSessionId, ct, preview.CurrentPreviewId);
        }
        settings.Update(r.Settings);
        if (state is not ("stopping" or "service_stopping"))
        {
            live.Handle(r);
            preview.Handle(r);
            if (r.CaptureNow) screenshots.Request();
        }
    }
}

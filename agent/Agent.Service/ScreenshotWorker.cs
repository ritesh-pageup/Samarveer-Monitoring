namespace PageUp.Monitoring.Agent;

/// <summary>
/// Every ScreenshotIntervalSeconds (server setting, default 2 min, floor 1 min) asks the helper for a
/// screenshot and spools it. Nothing is captured while locked, at a UAC/secure desktop, or logged out.
/// </summary>
public sealed class ScreenshotWorker(
    HelperHost helper, ScreenshotSpool spool, SessionTracker session, AgentSettingsStore settings,
    ILogger<ScreenshotWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Give the helper a moment to start and connect after boot/logon.
        await Delay(TimeSpan.FromSeconds(20), stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            var s = settings.Current;
            if (s.ScreenshotsEnabled && !session.IsLocked)
            {
                try
                {
                    var shot = await helper.CaptureAsync(s.ScreenshotMaxWidth, s.ScreenshotJpegQuality, stoppingToken);
                    switch (shot?.Status)
                    {
                        case null:
                            log.LogDebug("No helper connected; screenshot skipped");
                            break;
                        case Shared.HelperProtocol.StatusOk:
                            spool.Add(session.SessionId, shot);
                            log.LogDebug("Screenshot {W}x{H}, {Bytes} bytes", shot.Width, shot.Height, shot.Jpeg.Length);
                            break;
                        case Shared.HelperProtocol.StatusNotInteractive:
                            log.LogDebug("Desktop not interactive (locked/secure desktop); screenshot skipped");
                            break;
                        default:
                            log.LogWarning("Helper failed to capture");
                            break;
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                catch (Exception ex) { log.LogError(ex, "Screenshot failed"); }
            }
            await Delay(TimeSpan.FromSeconds(Math.Max(60, s.ScreenshotIntervalSeconds)), stoppingToken);
        }
    }

    private static Task Delay(TimeSpan t, CancellationToken ct) => Task.Delay(t, ct).ContinueWith(_ => { }, TaskScheduler.Default);
}

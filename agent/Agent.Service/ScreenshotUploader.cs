using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Uploads spooled screenshots oldest-first: presign → PUT to S3 → queue the 'screenshot' event in the
/// outbox (the server writes the row only from that event, i.e. after the image is in S3) → remove from
/// spool. A crash between steps just repeats them: same key, same event id, deduped on the server.
/// </summary>
public sealed class ScreenshotUploader(ScreenshotSpool spool, Outbox outbox, DeviceRegistrar registrar, NetworkWatcher network, ILogger<ScreenshotUploader> log)
    : BackgroundService
{
    private static readonly TimeSpan MaxBackoff = TimeSpan.FromMinutes(2);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var client = registrar.CreateClient(TimeSpan.FromSeconds(60));
        var backoff = TimeSpan.FromSeconds(5);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                foreach (var item in spool.List())
                {
                    stoppingToken.ThrowIfCancellationRequested();
                    await UploadAsync(client, item, stoppingToken);
                }
                backoff = TimeSpan.FromSeconds(5);
                await spool.WaitAsync(TimeSpan.FromSeconds(30), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                network.OnFailure(ex);
                log.LogWarning("Screenshot upload failed ({Pending} pending), retrying in {Delay}s or when the network is back: {Error}",
                    spool.List().Count, (int)backoff.TotalSeconds, NetworkWatcher.Describe(ex));
                await network.WaitAsync(backoff, stoppingToken);
                backoff = TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxBackoff.Ticks));
            }
        }
    }

    private async Task UploadAsync(MonitoringApiClient client, ScreenshotSpool.Item item, CancellationToken ct)
    {
        var jpeg = spool.ReadJpeg(item);
        var token = await registrar.GetTokenAsync(ct);
        var request = new PresignRequest(item.Id, item.CapturedAt, jpeg.Length);
        PresignResult presign;
        try
        {
            presign = await client.PresignScreenshotAsync(token, request, ct);
        }
        catch (ApiException ex) when (ex.IsUnauthorized)
        {
            token = await registrar.ReregisterAsync(token, ct);
            presign = await client.PresignScreenshotAsync(token, request, ct);
        }
        catch (ApiException ex) when (ex.IsPermanent)
        {
            // e.g. past the 24 h retention window: it would be deleted anyway.
            log.LogWarning("Server refused screenshot {Id}, dropping it: {Error}", item.Id, ex.Message);
            spool.Remove(item);
            return;
        }

        await client.UploadAsync(presign, jpeg, ct);
        outbox.Enqueue(new AgentEvent(item.Id, EventTypes.Screenshot, item.CapturedAt, item.SessionId, new()
        {
            ["bytes"] = jpeg.Length,
            ["width"] = item.Width,
            ["height"] = item.Height,
        }));
        spool.Remove(item);
    }
}

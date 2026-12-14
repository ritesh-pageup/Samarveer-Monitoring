using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>Drains the outbox to POST /api/agent/events in batches of up to 100, with backoff on failure.</summary>
public sealed class EventSender(Outbox outbox, DeviceRegistrar registrar, NetworkWatcher network, ILogger<EventSender> log) : BackgroundService
{
    private const int BatchSize = 100;
    private static readonly TimeSpan IdlePoll = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan MaxBackoff = TimeSpan.FromMinutes(2);

    private MonitoringApiClient? _client;
    private MonitoringApiClient Client => _client ??= registrar.CreateClient();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var client = Client;
        var backoff = TimeSpan.FromSeconds(5);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await FlushAsync(client, stoppingToken);
                backoff = TimeSpan.FromSeconds(5);
                await outbox.WaitAsync(IdlePoll, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                network.OnFailure(ex);
                log.LogWarning("Sending events failed ({Pending} pending), retrying in {Delay}s or when the network is back: {Error}",
                    outbox.Count(), (int)backoff.TotalSeconds, NetworkWatcher.Describe(ex));
                if (!await network.WaitAsync(backoff, stoppingToken)) break;
                backoff = TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxBackoff.Ticks));
            }
        }
    }

    /// <summary>On stop (incl. OS shutdown) try once, briefly, to deliver session_end; anything left goes next start.</summary>
    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(TimeSpan.FromSeconds(3));
            await FlushAsync(Client, cts.Token);
        }
        catch (Exception ex)
        {
            log.LogInformation("Final flush skipped ({Pending} events kept for next start): {Error}", outbox.Count(), ex.Message);
        }
    }

    private async Task FlushAsync(MonitoringApiClient client, CancellationToken ct)
    {
        while (true)
        {
            var batch = outbox.Peek(BatchSize);
            if (batch.Count == 0) return;
            var token = await registrar.GetTokenAsync(ct);
            try
            {
                await client.SendEventsAsync(token, batch.Select(b => b.Event).ToList(), ct);
            }
            catch (ApiException ex) when (ex.IsUnauthorized)
            {
                await registrar.ReregisterAsync(token, ct);
                continue;
            }
            catch (ApiException ex) when (ex.IsPermanent)
            {
                // The server will never accept this batch (e.g. validation); drop it rather than block the queue.
                log.LogError("Server rejected {Count} events, dropping them: {Error}", batch.Count, ex.Message);
            }
            outbox.Delete(batch.Select(b => b.Seq));
        }
    }
}

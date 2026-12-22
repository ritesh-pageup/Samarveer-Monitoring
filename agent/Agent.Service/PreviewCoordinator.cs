using System.Text;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// The Devices page's card stream (240p, ~2 FPS): a second, independent live stream next to the full live view
/// (LiveCoordinator), driven the same way by the heartbeat response. startPreview -> the helper's preview publisher
/// connects to this PC's preview channel ("&lt;deviceId&gt;.p") and the server is told "ready" so the card's viewer
/// offers; stopPreview -> it stops and disconnects. The preview being served is reported in every heartbeat, so the
/// server is the source of truth: a card on a page that was closed or switched is stopped on the next heartbeat (5 s).
/// It never touches the full live session: separate helper commands, publisher and signaling connection.
/// </summary>
public sealed class PreviewCoordinator(HelperHost helper, DeviceRegistrar registrar, ILogger<PreviewCoordinator> log) : BackgroundService
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private volatile string? _current;
    private int _helperVersion = -1;
    private CancellationToken _stopping;

    /// <summary>The card preview this PC is serving (reported in each heartbeat), or null.</summary>
    public string? CurrentPreviewId => _current;

    /// <summary>Act on a heartbeat result (returns at once; the work is serialized in the background). Stop before start.</summary>
    public void Handle(HeartbeatResult r)
    {
        if (r.StopPreviewId is null && (r.StartPreviewId is null || r.StartPreviewJson is null)) return;
        _ = Task.Run(async () =>
        {
            if (r.StopPreviewId is not null) await StopAsync(r.StopPreviewId, "server: card closed");
            if (r.StartPreviewId is not null && r.StartPreviewJson is not null) await StartAsync(r.StartPreviewId, r.StartPreviewJson);
        });
    }

    private async Task StartAsync(string previewId, string json)
    {
        await _gate.WaitAsync(_stopping);
        try
        {
            if (_current == previewId) return;
            log.LogInformation("Card preview {Preview} requested: connecting", previewId);
            var r = await helper.StartPreviewAsync(Encoding.UTF8.GetBytes(json), _stopping);
            if (r is null || r.Status != HelperProtocol.StatusOk || (r.IdleMilliseconds & HelperProtocol.LiveFlagSignaling) == 0)
            {
                log.LogWarning("Card preview {Preview}: helper could not connect; will retry on the next heartbeat", previewId);
                return;
            }
            var client = registrar.CreateClient(TimeSpan.FromSeconds(15));
            try
            {
                await client.PreviewReadyAsync(await registrar.GetTokenAsync(_stopping), previewId, _stopping);
            }
            catch (ApiException ex) when (ex.IsPermanent)
            {
                log.LogInformation("Card preview {Preview} is no longer wanted: disconnecting", previewId);
                await helper.StopPreviewAsync(_stopping);
                return;
            }
            _current = previewId;
            _helperVersion = helper.ConnectionVersion;
            log.LogInformation("Card preview {Preview}: connected, waiting for the card", previewId);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning("Card preview {Preview} start failed: {Error}", previewId, ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task StopAsync(string previewId, string why)
    {
        await _gate.WaitAsync(_stopping);
        try
        {
            await helper.StopPreviewAsync(_stopping);
            if (_current == previewId || _current is null) _current = null;
            log.LogInformation("Card preview {Preview} ended ({Why})", previewId, why);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogWarning("Card preview stop failed: {Error}", ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>While serving a card, check every 5 s that the helper's preview publisher is still connected.</summary>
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
                    var r = await helper.PreviewStatusAsync(stoppingToken);
                    lost = r is null || r.IdleMilliseconds == 0;
                }
                if (lost && _current == current)
                {
                    log.LogInformation("Card preview {Preview}: helper no longer connected; reconnecting on the next heartbeat", current);
                    _current = null;
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { log.LogDebug("Card preview status check failed: {Error}", ex.Message); }
        }
    }

    /// <summary>On service stop, close the card stream too (the helper is closed right after).</summary>
    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        var current = _current;
        if (current is not null)
        {
            try { await helper.StopPreviewAsync(cancellationToken); } catch { /* helper closing anyway */ }
            _current = null;
        }
        await base.StopAsync(cancellationToken);
    }
}

using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// Plan change C1: connects to the device's KVS channel as MASTER only for a live session (Start) and
/// disconnects when the session ends (Stop). Shows the on-screen notice while a viewer receives video.
/// </summary>
public sealed class LiveHost
{
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(15);
    private readonly LivePublisher _publisher;
    private readonly Action<string> _log;
    private CancellationTokenSource? _cts;
    private Task? _run;

    public LiveHost(Action<string> log, LiveIndicator? indicator)
    {
        _log = log;
        _publisher = new LivePublisher(log);
        if (indicator is not null) _publisher.StreamingChanged += indicator.Set;
    }

    public string? SessionId { get; private set; }

    /// <summary>LiveFlag* bits: connected to KVS, streaming to a viewer.</summary>
    public long Flags =>
        (_publisher.SignalingConnected ? HelperProtocol.LiveFlagSignaling : 0) | (_publisher.IsStreaming ? HelperProtocol.LiveFlagStreaming : 0);

    /// <summary>Connect for this session (ending any other). True once connected to KVS as master.</summary>
    public async Task<bool> StartAsync(LiveMasterConfig config)
    {
        await StopAsync("new live session");
        var cts = new CancellationTokenSource();
        var connected = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        _cts = cts;
        SessionId = config.SessionId;
        _log($"live session {config.SessionId}: connecting to KVS ({config.Fps} FPS, {config.TargetKbps} kbps, max {config.MaxWidth}px)");
        _run = Task.Run(async () =>
        {
            try { await _publisher.RunAsync(config, cts.Token, () => connected.TrySetResult(true)); }
            catch (OperationCanceledException) { }
            catch (Exception ex) { _log($"live signaling error: {ex.Message}"); }
            finally { connected.TrySetResult(false); }
        });
        try { return await connected.Task.WaitAsync(ConnectTimeout); }
        catch (TimeoutException) { _log("live: KVS connect timed out"); await StopAsync("connect timeout"); return false; }
    }

    /// <summary>Change the encoder's FPS / bitrate on the running session (quality switch), without reconnecting.</summary>
    public void Reconfigure(int fps, int targetKbps) => _publisher.Reconfigure(fps, targetKbps);

    /// <summary>End the session: stop streaming, hide the notice and disconnect from KVS.</summary>
    public async Task StopAsync(string why)
    {
        var cts = Interlocked.Exchange(ref _cts, null);
        if (cts is null) return;
        _log($"live session {SessionId}: ending ({why})");
        cts.Cancel();
        try { if (_run is not null) await _run.WaitAsync(TimeSpan.FromSeconds(5)); } catch { /* best effort */ }
        _publisher.StopSession(why);
        SessionId = null;
        cts.Dispose();
    }
}

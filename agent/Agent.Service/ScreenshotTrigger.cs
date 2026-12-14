namespace Samarveer.Monitoring.Agent;

/// <summary>
/// "Request screenshot" from the panel (heartbeat captureNow): wakes the ScreenshotWorker so it captures at once
/// instead of waiting for the next interval. Several requests before the capture collapse into one.
/// </summary>
public sealed class ScreenshotTrigger
{
    private readonly SemaphoreSlim _signal = new(0, 1);

    public void Request()
    {
        try { _signal.Release(); } catch (SemaphoreFullException) { /* already requested */ }
    }

    /// <summary>Waits for the interval or a request, whichever comes first. True = requested.</summary>
    public async Task<bool> WaitAsync(TimeSpan interval, CancellationToken ct)
    {
        try { return await _signal.WaitAsync(interval, ct); }
        catch (OperationCanceledException) { return false; }
    }
}

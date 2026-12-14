using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Edge-triggered idle detection. Every few seconds asks the helper how long ago the last keyboard/mouse
/// input was (GetLastInputInfo works only in the user's session):
///   no input for IdleThresholdSeconds (server setting, default 2 min)  -> 'idle', At = the last input
///   input again                                                         -> 'active', At = that input
/// Back-dating to the last input makes a 10-minute break count as 10 idle minutes, and the poll interval
/// doesn't affect accuracy. Idle never starts before the latest lock/unlock/sleep/resume change, and any
/// such change restarts detection from "active" (the server treats unlock/resume as active too).
/// Nothing is sent while locked or at a secure desktop.
/// </summary>
public sealed class IdleMonitor(HelperHost helper, SessionTracker session, AgentSettingsStore settings, ILogger<IdleMonitor> log)
    : BackgroundService
{
    private static readonly TimeSpan Poll = TimeSpan.FromSeconds(5);

    private bool _idle;
    private DateTimeOffset _idleSince;
    private int _seenVersion = -1;
    private DateTimeOffset _floor;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _floor = session.StartedAt;
        using var timer = new PeriodicTimer(Poll);
        while (await timer.WaitForNextTickAsync(stoppingToken).AsTask().ContinueWith(t => !t.IsCanceled && t.Result))
        {
            try
            {
                await TickAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { log.LogWarning("Idle check failed: {Error}", ex.Message); }
        }
    }

    private async Task TickAsync(CancellationToken ct)
    {
        var version = session.StateVersion;
        if (version != _seenVersion)
        {
            // Lock/unlock/sleep/resume/logon/logoff happened: start over from "active".
            _seenVersion = version;
            _idle = false;
            _floor = Max(session.StartedAt, session.StateChangedAt);
        }
        if (session.IsLocked) return;

        var r = await helper.QueryIdleAsync(ct);
        if (r is null || r.Status != HelperProtocol.StatusOk) return; // no helper / locked / UAC prompt

        var now = DateTimeOffset.UtcNow;
        var lastInput = now - TimeSpan.FromMilliseconds(r.IdleMilliseconds);
        var threshold = TimeSpan.FromSeconds(Math.Max(30, settings.Current.IdleThresholdSeconds));

        if (!_idle && r.IdleMilliseconds >= threshold.TotalMilliseconds)
        {
            _idle = true;
            _idleSince = Max(lastInput, _floor);
            session.Record(EventTypes.Idle, new() { ["thresholdSeconds"] = (int)threshold.TotalSeconds }, _idleSince);
            log.LogDebug("Idle since {Since:HH:mm:ss}", _idleSince.ToLocalTime());
        }
        else if (_idle && r.IdleMilliseconds < threshold.TotalMilliseconds)
        {
            _idle = false;
            var at = Max(lastInput, _idleSince);
            session.Record(EventTypes.Active, new() { ["idleSeconds"] = (int)(at - _idleSince).TotalSeconds }, at);
            log.LogDebug("Active again at {At:HH:mm:ss} after {Idle:F0}s idle", at.ToLocalTime(), (at - _idleSince).TotalSeconds);
        }
    }

    private static DateTimeOffset Max(DateTimeOffset a, DateTimeOffset b) => a > b ? a : b;
}

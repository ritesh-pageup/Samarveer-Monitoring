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
///
/// A call / meeting (microphone or camera in use) or a video (an app keeps the screen on) counts as input: the
/// user is busy without touching keyboard or mouse. While it lasts the PC stays active, and once it ends idle is
/// measured from then (not back-dated over the meeting to the last key press). See Helper/MediaActivity.
/// </summary>
public sealed class IdleMonitor(HelperHost helper, SessionTracker session, AgentSettingsStore settings, ILogger<IdleMonitor> log)
    : BackgroundService
{
    private static readonly TimeSpan Poll = TimeSpan.FromSeconds(5);

    private bool _idle;
    private DateTimeOffset _idleSince;
    private int _seenVersion = -1;
    private DateTimeOffset _floor;
    private DateTimeOffset _lastBusy = DateTimeOffset.MinValue;
    private int _lastMedia;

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
        var (idleMs, media) = HelperProtocol.UnpackIdle(r.IdleMilliseconds);
        if (media != 0) _lastBusy = now;
        if (media != _lastMedia)
        {
            log.LogDebug("Meeting / video: {Media}", Describe(media) ?? "none");
            _lastMedia = media;
        }
        var keyboardInput = now - TimeSpan.FromMilliseconds(idleMs);
        var lastInput = Max(keyboardInput, _lastBusy); // a meeting or video counts as input
        var idleFor = now - lastInput;
        var threshold = TimeSpan.FromSeconds(Math.Max(30, settings.Current.IdleThresholdSeconds));

        if (!_idle && idleFor >= threshold)
        {
            _idle = true;
            _idleSince = Max(lastInput, _floor);
            session.Record(EventTypes.Idle, new() { ["thresholdSeconds"] = (int)threshold.TotalSeconds }, _idleSince);
            log.LogDebug("Idle since {Since:HH:mm:ss}", _idleSince.ToLocalTime());
        }
        else if (_idle && idleFor < threshold)
        {
            _idle = false;
            var at = Max(lastInput, _idleSince);
            var data = new Dictionary<string, object?> { ["idleSeconds"] = (int)(at - _idleSince).TotalSeconds };
            // Back without keyboard/mouse: say what brought the user back (meeting / video).
            if (media != 0 && now - keyboardInput >= threshold) data["via"] = Describe(media);
            session.Record(EventTypes.Active, data, at);
            log.LogDebug("Active again at {At:HH:mm:ss} after {Idle:F0}s idle", at.ToLocalTime(), (at - _idleSince).TotalSeconds);
        }
    }

    /// <summary>"meeting" (microphone or camera in use), "video" (screen kept on), or null.</summary>
    private static string? Describe(int media) =>
        (media & (HelperProtocol.MediaMicrophone | HelperProtocol.MediaCamera)) != 0 ? "meeting"
        : (media & HelperProtocol.MediaDisplay) != 0 ? "video" : null;

    private static DateTimeOffset Max(DateTimeOffset a, DateTimeOffset b) => a > b ? a : b;
}

using System.Text.Json;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Owns the current session (one per service start, i.e. per boot) and turns signals into outbox events.
/// A state file records whether the previous session ended cleanly; if not (power cut, crash, BSOD) the
/// new session_start says so and the server closes the old session as 'unclean'.
/// </summary>
public sealed class SessionTracker(Outbox outbox, AgentFiles files, ILogger<SessionTracker> log) : IHostedService
{
    private int _asleep;

    public Guid SessionId { get; } = Guid.NewGuid();
    public DateTimeOffset StartedAt { get; private set; } = DateTimeOffset.UtcNow;

    private int _stateVersion;
    private long _stateChangedAtTicks = DateTimeOffset.UtcNow.UtcTicks;
    /// <summary>Bumped by lock/unlock/logon/logoff/sleep/resume, so idle detection can restart from "active".</summary>
    public int StateVersion => Volatile.Read(ref _stateVersion);
    public DateTimeOffset StateChangedAt => new(Interlocked.Read(ref _stateChangedAtTicks), TimeSpan.Zero);
    /// <summary>From session-change events (service mode). The helper separately refuses to capture a non-user desktop.</summary>
    public volatile bool IsLocked;
    /// <summary>The Windows session whose lock set IsLocked (-1 after a sign-out). Used by LockReconciler.</summary>
    public volatile int LockedWindowsSessionId = -1;
    public volatile bool SystemShuttingDown;

    public Task StartAsync(CancellationToken ct)
    {
        var previous = ReadState();
        var unclean = previous is { CleanStop: false };
        StartedAt = DateTimeOffset.UtcNow;
        WriteState(new SessionState(SessionId, CleanStop: false));

        // The same instant is the idle-detection floor, so an idle back-dated to the start ties exactly.
        Record(EventTypes.SessionStart, at: StartedAt, data: new()
        {
            ["bootTime"] = DeviceInfo.BootTime.ToString("O"),
            ["agentVersion"] = DeviceInfo.AgentVersion,
            ["windowsUser"] = ActiveUser.Current(),
            ["previousSessionId"] = previous?.SessionId,
            ["previousSessionUnclean"] = unclean,
        });
        log.LogInformation("Session {SessionId} started (previous unclean: {Unclean})", SessionId, unclean);
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken ct)
    {
        var reason = SystemShuttingDown ? "shutdown" : "service_stop";
        Record(EventTypes.SessionEnd, new() { ["reason"] = reason });
        WriteState(new SessionState(SessionId, CleanStop: true));
        log.LogInformation("Session {SessionId} ended ({Reason})", SessionId, reason);
        return Task.CompletedTask;
    }

    public void Record(string type, Dictionary<string, object?>? data = null, DateTimeOffset? at = null)
    {
        var when = at ?? DateTimeOffset.UtcNow;
        if (type is EventTypes.Lock or EventTypes.Unlock or EventTypes.Logon or EventTypes.Logoff or EventTypes.Sleep or EventTypes.Resume)
        {
            Interlocked.Exchange(ref _stateChangedAtTicks, when.UtcTicks);
            Interlocked.Increment(ref _stateVersion);
        }
        if (type == EventTypes.Sleep) Interlocked.Exchange(ref _asleep, 1);
        if (type is EventTypes.Lock or EventTypes.Logoff) IsLocked = true;
        else if (type is EventTypes.Unlock or EventTypes.Logon) IsLocked = false;
        try
        {
            outbox.Enqueue(new AgentEvent(Guid.NewGuid(), type, when, SessionId, data));
        }
        catch (Exception ex)
        {
            log.LogError(ex, "Failed to queue {Type} event", type);
        }
    }

    /// <summary>Windows sends both ResumeAutomatic and ResumeSuspend after one sleep; record one resume.</summary>
    public void RecordResumeOnce()
    {
        if (Interlocked.Exchange(ref _asleep, 0) == 1) Record(EventTypes.Resume);
    }

    private SessionState? ReadState()
    {
        try
        {
            return File.Exists(files.StateFile)
                ? JsonSerializer.Deserialize<SessionState>(File.ReadAllText(files.StateFile), MonitoringApiClient.Json)
                : null;
        }
        catch (Exception ex)
        {
            log.LogWarning(ex, "Unreadable state file; treating previous session as unknown");
            return null;
        }
    }

    private void WriteState(SessionState state)
    {
        var tmp = files.StateFile + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(state, MonitoringApiClient.Json));
        File.Move(tmp, files.StateFile, overwrite: true);
    }

    private sealed record SessionState(Guid SessionId, bool CleanStop);
}

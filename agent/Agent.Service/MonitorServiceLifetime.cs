using System.ServiceProcess;
using Microsoft.Extensions.Hosting.WindowsServices;
using Microsoft.Extensions.Options;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// WindowsServiceLifetime that also reports OS shutdown, session changes and power events. Handlers only
/// queue events to the local outbox (fast, no network) because the SCM expects these calls to return quickly.
/// </summary>
public sealed class MonitorServiceLifetime : WindowsServiceLifetime
{
    private readonly SessionTracker _tracker;
    private readonly NetworkWatcher _network;

    public MonitorServiceLifetime(
        IHostEnvironment environment,
        IHostApplicationLifetime applicationLifetime,
        ILoggerFactory loggerFactory,
        IOptions<HostOptions> optionsAccessor,
        IOptions<WindowsServiceLifetimeOptions> windowsServiceOptionsAccessor,
        SessionTracker tracker,
        NetworkWatcher network)
        : base(environment, applicationLifetime, loggerFactory, optionsAccessor, windowsServiceOptionsAccessor)
    {
        _tracker = tracker;
        _network = network;
        CanShutdown = true;
        CanHandleSessionChangeEvent = true;
        CanHandlePowerEvent = true;
    }

    protected override void OnShutdown()
    {
        _tracker.SystemShuttingDown = true;
        base.OnShutdown(); // stops the host -> SessionTracker.StopAsync records session_end(shutdown)
    }

    protected override void OnSessionChange(SessionChangeDescription change)
    {
        var type = change.Reason switch
        {
            SessionChangeReason.SessionLock => EventTypes.Lock,
            SessionChangeReason.SessionUnlock => EventTypes.Unlock,
            SessionChangeReason.SessionLogon => EventTypes.Logon,
            SessionChangeReason.SessionLogoff => EventTypes.Logoff,
            _ => null,
        };
        if (type is not null)
        {
            if (type == EventTypes.Lock) _tracker.LockedWindowsSessionId = change.SessionId;
            else if (type == EventTypes.Logoff) _tracker.LockedWindowsSessionId = -1;
            _tracker.Record(type, new() { ["windowsSessionId"] = change.SessionId, ["windowsUser"] = ActiveUser.ForSession(change.SessionId) });
        }
        base.OnSessionChange(change);
    }

    protected override bool OnPowerEvent(PowerBroadcastStatus status)
    {
        switch (status)
        {
            case PowerBroadcastStatus.Suspend:
                _tracker.Record(EventTypes.Sleep);
                break;
            case PowerBroadcastStatus.ResumeSuspend:
            case PowerBroadcastStatus.ResumeAutomatic:
                _tracker.RecordResumeOnce();
                _network.OnResume(); // clear stale DNS and retry the server at once
                break;
        }
        return base.OnPowerEvent(status);
    }
}

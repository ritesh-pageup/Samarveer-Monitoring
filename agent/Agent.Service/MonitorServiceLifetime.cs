using System.ServiceProcess;
using Microsoft.Extensions.Hosting.WindowsServices;
using Microsoft.Extensions.Options;
using PageUp.Monitoring.Shared;

namespace PageUp.Monitoring.Agent;

/// <summary>
/// WindowsServiceLifetime that also reports OS shutdown, session changes and power events. Handlers only
/// queue events to the local outbox (fast, no network) because the SCM expects these calls to return quickly.
/// </summary>
public sealed class MonitorServiceLifetime : WindowsServiceLifetime
{
    private readonly SessionTracker _tracker;

    public MonitorServiceLifetime(
        IHostEnvironment environment,
        IHostApplicationLifetime applicationLifetime,
        ILoggerFactory loggerFactory,
        IOptions<HostOptions> optionsAccessor,
        IOptions<WindowsServiceLifetimeOptions> windowsServiceOptionsAccessor,
        SessionTracker tracker)
        : base(environment, applicationLifetime, loggerFactory, optionsAccessor, windowsServiceOptionsAccessor)
    {
        _tracker = tracker;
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
                break;
        }
        return base.OnPowerEvent(status);
    }
}

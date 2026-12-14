using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>Latest settings from the server (refreshed by every heartbeat). Defaults until the first one.</summary>
public sealed class AgentSettingsStore(ILogger<AgentSettingsStore> log)
{
    private volatile AgentSettings _current = new();

    public AgentSettings Current => _current;

    public void Update(AgentSettings? next)
    {
        if (next is null || next == _current) return;
        log.LogInformation("Settings: screenshots {Enabled}, every {Interval}s, {Width}px, quality {Quality}; idle after {Idle}s; live view {Live}",
            next.ScreenshotsEnabled ? "on" : "off", next.ScreenshotIntervalSeconds, next.ScreenshotMaxWidth, next.ScreenshotJpegQuality,
            next.IdleThresholdSeconds, next.LiveEnabled ? "on" : "off");
        _current = next;
    }
}

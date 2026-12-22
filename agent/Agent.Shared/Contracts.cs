namespace Samarveer.Monitoring.Shared;

/// <summary>Event wire format; must match server-core/src/events.js.</summary>
public sealed record AgentEvent(Guid EventId, string Type, DateTimeOffset At, Guid SessionId, Dictionary<string, object?>? Data = null);

public static class EventTypes
{
    public const string AgentStart = "agent_start";
    public const string SessionStart = "session_start";
    public const string SessionEnd = "session_end";
    public const string Lock = "lock";
    public const string Unlock = "unlock";
    public const string Logon = "logon";
    public const string Logoff = "logoff";
    public const string Sleep = "sleep";
    public const string Resume = "resume";
    /// <summary>No input for the idle threshold; At = the last input (the whole gap counts as idle).</summary>
    public const string Idle = "idle";
    /// <summary>Input again after idle; At = the first new input.</summary>
    public const string Active = "active";
    /// <summary>Sent after the JPEG is in S3; EventId = screenshot id, At = capture time.</summary>
    public const string Screenshot = "screenshot";
}

/// <summary>Settings returned by every heartbeat, so changes reach agents without a re-install.</summary>
public sealed record AgentSettings(
    int HeartbeatSeconds = 15,
    bool ScreenshotsEnabled = true,
    int ScreenshotIntervalSeconds = 120,
    int ScreenshotMaxWidth = 1280,
    int ScreenshotJpegQuality = 70,
    int IdleThresholdSeconds = 120,
    bool LiveEnabled = false);

/// <summary>Heartbeat response: settings plus live commands (plan change C1: commands come only this way).</summary>
/// CaptureNow: an admin pressed "Request screenshot" in the panel - take one screenshot now.
/// StartPreview / StopPreview: the Devices page's card stream (240p), independent of the full live session.
public sealed record HeartbeatResult(AgentSettings? Settings, string? StartLiveSessionId, string? StartLiveJson, string? StopLiveSessionId, bool CaptureNow = false,
    string? ReconfigureLiveSessionId = null, int ReconfigureFps = 0, int ReconfigureKbps = 0,
    string? StartPreviewId = null, string? StartPreviewJson = null, string? StopPreviewId = null);

public sealed record PresignRequest(Guid ScreenshotId, DateTimeOffset CapturedAt, int Bytes);
public sealed record PresignResult(string UploadUrl, string Key, int ExpiresIn, Dictionary<string, string>? Headers);

public sealed record RegisterRequest(string MachineGuid, string MachineName, string OsVersion, string AgentVersion, string? WindowsUser, string? EmployeeId);
public sealed record RegisteredEmployee(string Id, string Name, string? EmployeeNo, string? Designation, string? Branch);
public sealed record RegisterResult(string DeviceId, string DeviceToken, bool Created, RegisteredEmployee? Employee);

/// <summary>Row of Samarveer GET /api/public/employees. employee_no / designation are present once the
/// Samarveer endpoint returns them; older versions return only id + name.</summary>

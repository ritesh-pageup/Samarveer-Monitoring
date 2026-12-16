using System.Runtime.InteropServices;

namespace Samarveer.Monitoring.Agent;

/// <summary>The interactive (console) user, resolved from Session 0 via WTS. Null when nobody is logged on.</summary>
public static partial class ActiveUser
{
    public static string? Current() => ForSession(WTSGetActiveConsoleSessionId());

    public static string? ForSession(int sessionId)
    {
        if (sessionId < 0 || sessionId == unchecked((int)0xFFFFFFFF)) return null;
        var user = Query(sessionId, WtsUserName);
        if (string.IsNullOrEmpty(user)) return null;
        var domain = Query(sessionId, WtsDomainName);
        return string.IsNullOrEmpty(domain) ? user : $"{domain}\\{user}";
    }

    /// <summary>The session the physical screen and keyboard belong to, or -1 when there is none (e.g. mid switch).</summary>
    public static int ConsoleSessionId()
    {
        var id = WTSGetActiveConsoleSessionId();
        return id == unchecked((int)0xFFFFFFFF) ? -1 : id;
    }

    /// <summary>
    /// What Windows says right now about a session: connected and in use (WTSActive) and its lock flag.
    /// Locked is null when Windows doesn't know (the session is gone, or the query fails).
    /// </summary>
    public static (bool Active, bool? Locked) LockState(int sessionId)
    {
        if (sessionId < 0) return (false, null);
        if (!WTSQuerySessionInformationW(IntPtr.Zero, sessionId, WtsSessionInfoEx, out var buffer, out _)) return (false, null);
        try
        {
            // WTSINFOEXW: DWORD Level, then (8-byte aligned) WTSINFOEX_LEVEL1_W: SessionId, SessionState, SessionFlags.
            if (Marshal.ReadInt32(buffer, 0) != 1) return (false, null);
            var state = Marshal.ReadInt32(buffer, 12);
            var flags = Marshal.ReadInt32(buffer, 16);
            bool? locked = flags switch { WtsSessionStateLock => true, WtsSessionStateUnlock => false, _ => null };
            return (state == WtsActive, locked);
        }
        finally { WTSFreeMemory(buffer); }
    }

    private const int WtsUserName = 5;
    private const int WtsDomainName = 7;
    private const int WtsSessionInfoEx = 25;
    private const int WtsActive = 0;
    private const int WtsSessionStateLock = 0;
    private const int WtsSessionStateUnlock = 1;

    private static string? Query(int sessionId, int infoClass)
    {
        if (!WTSQuerySessionInformationW(IntPtr.Zero, sessionId, infoClass, out var buffer, out _)) return null;
        try { return Marshal.PtrToStringUni(buffer); }
        finally { WTSFreeMemory(buffer); }
    }

    [LibraryImport("kernel32.dll")]
    private static partial int WTSGetActiveConsoleSessionId();

    [LibraryImport("wtsapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool WTSQuerySessionInformationW(IntPtr server, int sessionId, int infoClass, out IntPtr buffer, out int bytes);

    [LibraryImport("wtsapi32.dll")]
    private static partial void WTSFreeMemory(IntPtr memory);
}

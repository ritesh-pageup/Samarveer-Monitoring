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

    private const int WtsUserName = 5;
    private const int WtsDomainName = 7;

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

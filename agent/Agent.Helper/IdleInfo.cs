using System.Runtime.InteropServices;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// Time since the last keyboard/mouse input in THIS session (GetLastInputInfo only works inside the user's
/// session, which is why the service asks the helper).
/// </summary>
public static partial class IdleInfo
{
    public static IdleResponse Query()
    {
        if (!ScreenCapture.IsUserDesktopActive()) return new(HelperProtocol.StatusNotInteractive, 0);
        var info = new LastInputInfo { cbSize = (uint)Marshal.SizeOf<LastInputInfo>() };
        if (!GetLastInputInfo(ref info)) return new(HelperProtocol.StatusFailed, 0);
        // Both are 32-bit millisecond tick counts; unsigned subtraction handles the ~49.7-day wrap.
        var idle = unchecked((uint)Environment.TickCount - info.dwTime);
        // The top byte also says whether a meeting or video keeps the user busy (see MediaActivity).
        return new(HelperProtocol.StatusOk, HelperProtocol.PackIdle(idle, MediaActivity.Query()));
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LastInputInfo { public uint cbSize; public uint dwTime; }

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GetLastInputInfo(ref LastInputInfo info);
}

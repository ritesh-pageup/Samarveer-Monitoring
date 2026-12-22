using System.Runtime.InteropServices;
using Microsoft.Win32;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// Is the user busy without touching keyboard or mouse: in a call / meeting (microphone or camera in use), or
/// watching a video / presenting (an app asks Windows to keep the screen on)? Checked with every idle query.
///
/// Microphone / camera: Windows records each app's use under the user's CapabilityAccessManager ConsentStore
/// (what drives the taskbar's "in use" icon); an app is using it right now when LastUsedTimeStop is 0.
/// Screen: the system execution state has ES_DISPLAY_REQUIRED while any app holds a display request
/// (PowerSetRequest, used by browsers and players while a video plays, or SetThreadExecutionState).
/// </summary>
public static partial class MediaActivity
{
    private const string ConsentStore = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\";
    private const uint EsDisplayRequired = 0x2;

    public static int Query()
    {
        var media = 0;
        if (InUse("microphone")) media |= HelperProtocol.MediaMicrophone;
        if (InUse("webcam")) media |= HelperProtocol.MediaCamera;
        if (DisplayRequired()) media |= HelperProtocol.MediaDisplay;
        return media;
    }

    /// <summary>Any app (packaged: one level; desktop apps: under NonPackaged) using the device right now.</summary>
    private static bool InUse(string capability)
    {
        try
        {
            using var root = Registry.CurrentUser.OpenSubKey(ConsentStore + capability);
            return root is not null && AnyInUse(root, depth: 0);
        }
        catch (Exception e) when (e is System.Security.SecurityException or UnauthorizedAccessException or IOException)
        {
            return false;
        }
    }

    private static bool AnyInUse(RegistryKey key, int depth)
    {
        foreach (var name in key.GetSubKeyNames())
        {
            using var sub = key.OpenSubKey(name);
            if (sub is null) continue;
            if (sub.GetValue("LastUsedTimeStop") is long stop && stop == 0
                && sub.GetValue("LastUsedTimeStart") is long start && start > 0) return true;
            if (depth == 0 && name == "NonPackaged" && AnyInUse(sub, depth + 1)) return true;
        }
        return false;
    }

    private static bool DisplayRequired()
    {
        // SystemExecutionState (16): a ULONG with the ES_* flags currently requested by any process.
        return CallNtPowerInformation(16, IntPtr.Zero, 0, out var state, sizeof(uint)) == 0 && (state & EsDisplayRequired) != 0;
    }

    [LibraryImport("powrprof.dll")]
    private static partial uint CallNtPowerInformation(int level, IntPtr input, int inputLength, out uint output, int outputLength);
}

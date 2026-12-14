using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace Samarveer.Monitoring.Shared;

public static class DeviceInfo
{
    /// <summary>
    /// Stable per-Windows-install id (HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid). Re-installing the agent
    /// on the same PC re-uses the same device row. Note: cloned VM/disk images share it — sysprep before cloning.
    /// </summary>
    public static string MachineGuid()
    {
        using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
            .OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
        return key?.GetValue("MachineGuid") as string
            ?? throw new InvalidOperationException("MachineGuid not found in the registry");
    }

    public static string MachineName => Environment.MachineName;

    public static string OsVersion()
    {
        using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
            .OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
        var build = Environment.OSVersion.Version.Build;
        // ProductName still says "Windows 10" on Windows 11; the build number tells them apart.
        var product = (key?.GetValue("ProductName") as string ?? "Windows").Replace("Windows 10", build >= 22000 ? "Windows 11" : "Windows 10");
        var display = key?.GetValue("DisplayVersion") as string;
        return $"{product} {display} (build {build}, {RuntimeInformation.OSArchitecture})".Replace("  ", " ");
    }

    public static string AgentVersion =>
        Assembly.GetEntryAssembly()?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
            .Split('+')[0] ?? "0.0.0";

    public static DateTimeOffset BootTime => DateTimeOffset.UtcNow - TimeSpan.FromMilliseconds(Environment.TickCount64);
}

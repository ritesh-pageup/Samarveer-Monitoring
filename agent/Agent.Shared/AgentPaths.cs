namespace Samarveer.Monitoring.Shared;

public static class AgentPaths
{
    public const string ServiceName = "SamarveerMonitoringAgent";
    public const string ServiceDisplayName = "Samarveer Monitoring Agent";
    public const string ServiceExe = "Samarveer.Monitoring.Agent.exe";

    /// <summary>C:\ProgramData\Samarveer\Monitoring — config, outbox and state. ACL: SYSTEM + Administrators only.</summary>
    public static string DataDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Samarveer", "Monitoring");

    /// <summary>C:\Program Files\Samarveer\Monitoring — binaries.</summary>
    public static string InstallDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Samarveer", "Monitoring");

    public static string ConfigFile => Path.Combine(DataDir, "agent.json");
    public static string OutboxFile => Path.Combine(DataDir, "outbox.db");
    public static string StateFile => Path.Combine(DataDir, "state.json");
    public static string LogDir => Path.Combine(DataDir, "logs");
}

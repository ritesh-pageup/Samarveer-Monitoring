namespace PageUp.Monitoring.Shared;

public static class AgentPaths
{
    public const string ServiceName = "PageUpMonitoringAgent";
    public const string ServiceDisplayName = "PageUp Monitoring Agent";
    public const string ServiceExe = "PageUp.Monitoring.Agent.exe";

    /// <summary>C:\ProgramData\PageUp\Monitoring — config, outbox and state. ACL: SYSTEM + Administrators only.</summary>
    public static string DataDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "PageUp", "Monitoring");

    /// <summary>C:\Program Files\PageUp\Monitoring — binaries.</summary>
    public static string InstallDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "PageUp", "Monitoring");

    public static string ConfigFile => Path.Combine(DataDir, "agent.json");
    public static string OutboxFile => Path.Combine(DataDir, "outbox.db");
    public static string StateFile => Path.Combine(DataDir, "state.json");
    public static string LogDir => Path.Combine(DataDir, "logs");
}

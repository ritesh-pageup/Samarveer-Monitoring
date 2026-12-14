namespace Samarveer.Monitoring.Agent;

public sealed record AgentFiles(string DataDir)
{
    public string ConfigFile => Path.Combine(DataDir, "agent.json");
    public string OutboxFile => Path.Combine(DataDir, "outbox.db");
    public string StateFile => Path.Combine(DataDir, "state.json");
}

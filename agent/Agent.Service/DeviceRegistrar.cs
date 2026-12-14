using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Holds the device token. Agent.Setup registers at install; if the server later rejects the token
/// (device re-registered elsewhere, DB restored), this re-registers with the stored enrollment key and
/// the employee picked at install, and saves the new token.
/// </summary>
public sealed class DeviceRegistrar(AgentFiles files, ILogger<DeviceRegistrar> log)
{
    private readonly SemaphoreSlim _gate = new(1, 1);
    private AgentConfig? _config;

    public AgentConfig Config => _config ??= AgentConfig.Load(files.ConfigFile)
        ?? throw new InvalidOperationException($"Agent is not configured: {files.ConfigFile} is missing. Run Samarveer.Monitoring.Setup.exe.");

    public MonitoringApiClient CreateClient(TimeSpan? timeout = null) =>
        new(MonitoringApiClient.CreateHttp(Config.ServerUrl, timeout));

    public async Task<string> GetTokenAsync(CancellationToken ct)
    {
        var token = Config.DeviceToken;
        return string.IsNullOrEmpty(token) ? await ReregisterAsync(null, ct) : token;
    }

    /// <param name="rejectedToken">The token the server refused; skips re-registering if another caller already replaced it.</param>
    public async Task<string> ReregisterAsync(string? rejectedToken, CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            var current = Config.DeviceToken;
            if (!string.IsNullOrEmpty(current) && current != rejectedToken) return current;

            var key = Config.EnrollmentKey ?? throw new InvalidOperationException("No enrollment key stored; re-run Setup.");
            log.LogWarning("Registering device with the server");
            var result = await CreateClient().RegisterAsync(key, new RegisterRequest(
                DeviceInfo.MachineGuid(), DeviceInfo.MachineName, DeviceInfo.OsVersion(), DeviceInfo.AgentVersion,
                ActiveUser.Current(), null), ct); // the server keeps the admin's assignment

            Config.DeviceId = result.DeviceId;
            Config.DeviceToken = result.DeviceToken;
            Config.Save(files.ConfigFile);
            log.LogInformation("Registered as device {DeviceId} ({Employee})", result.DeviceId, result.Employee?.Name ?? "not assigned yet");
            return result.DeviceToken;
        }
        finally
        {
            _gate.Release();
        }
    }
}

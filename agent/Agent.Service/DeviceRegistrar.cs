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

            // Setup may have re-registered this PC meanwhile (an upgrade, or a move to another server): the file then
            // holds a newer token, and maybe a new server address. Never overwrite that with this process's old copy.
            var onDisk = AgentConfig.Load(files.ConfigFile);
            if (onDisk is not null && !string.IsNullOrEmpty(onDisk.DeviceToken) && onDisk.DeviceToken != rejectedToken)
            {
                if (!string.Equals(onDisk.ServerUrl?.TrimEnd('/'), Config.ServerUrl?.TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
                {
                    // Every client in this process is bound to the old address: restart to use the new one. The service's
                    // recovery actions restart it on a non-zero exit (Setup configures them); queued events stay on disk.
                    log.LogWarning("This PC was moved to {Server}: restarting the agent to use it", onDisk.ServerUrl);
                    Environment.Exit(3);
                }
                _config = onDisk;
                log.LogInformation("Using the device token Setup saved (no new registration needed)");
                return onDisk.DeviceToken;
            }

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

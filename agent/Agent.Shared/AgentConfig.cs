using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Samarveer.Monitoring.Shared;

/// <summary>
/// Written by Agent.Setup at install time, read by the service. Secrets (device token, enrollment key) are
/// DPAPI-protected with LocalMachine scope and the file sits in an admin/SYSTEM-only folder.
/// </summary>
public sealed class AgentConfig
{
    public string ServerUrl { get; set; } = "";
    public string? SamarveerUrl { get; set; }
    public string EmployeeId { get; set; } = "";
    public string? EmployeeName { get; set; }
    public string? EmployeeNo { get; set; }
    public string? DeviceId { get; set; }
    public string? DeviceTokenProtected { get; set; }
    public string? EnrollmentKeyProtected { get; set; }
    public int HeartbeatSeconds { get; set; } = 15;
    public DateTimeOffset InstalledAt { get; set; } = DateTimeOffset.UtcNow;

    [JsonIgnore]
    public string? DeviceToken
    {
        get => Unprotect(DeviceTokenProtected);
        set => DeviceTokenProtected = Protect(value);
    }

    [JsonIgnore]
    public string? EnrollmentKey
    {
        get => Unprotect(EnrollmentKeyProtected);
        set => EnrollmentKeyProtected = Protect(value);
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Samarveer.Monitoring.v1");

    public static AgentConfig? Load(string? path = null)
    {
        path ??= AgentPaths.ConfigFile;
        return File.Exists(path) ? JsonSerializer.Deserialize<AgentConfig>(File.ReadAllText(path), Json) : null;
    }

    /// <summary>Atomic write: temp file then replace, so a crash never leaves a half-written config.</summary>
    public void Save(string? path = null)
    {
        path ??= AgentPaths.ConfigFile;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
        File.Move(tmp, path, overwrite: true);
    }

    private static string? Protect(string? value) => value is null ? null :
        Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(value), Entropy, DataProtectionScope.LocalMachine));

    private static string? Unprotect(string? value) => value is null ? null :
        Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(value), Entropy, DataProtectionScope.LocalMachine));
}

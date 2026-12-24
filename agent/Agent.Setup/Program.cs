using System.Diagnostics;
using System.Net;
using System.Text.Json;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using Samarveer.Monitoring.Shared;

// Samarveer.Monitoring.Setup.exe — install-time employee mapping + service install.
//
//   Interactive:  Samarveer.Monitoring.Setup.exe --server https://monitor.example.com --enrollment-key KEY
//   Silent (GPO/Intune/RMM):  ... --yes
//   The PC registers unassigned; an admin assigns its employee in the panel (Devices).
//   Re-run with no flags to upgrade / repair (reuses the saved server and key, keeps the registration).
//   --status   show current config and service state
//   --uninstall   stop and remove the service, binaries and local data
//   --no-service  register + write config only (dev: run the agent as a console app instead)
//   --data-dir <dir>  with --no-service: write config there instead of ProgramData (dev/testing; no admin needed)
//   --register-only   register + write the locked-down config, no file copy / service install (used by the MSI)
//   --remove-data     delete C:\ProgramData\Samarveer\Monitoring (used by the MSI on uninstall)
//   --configure-service  set recovery actions + service DACL on the installed service (used by the MSI)

return await Setup.RunAsync(args);

internal static class Setup
{
    // Event Viewer: Windows Logs > Application, source "Samarveer Monitoring Setup". Under msiexec this is the only
    // place the real reason of a failed registration survives (the MSI log only says "Error 1722").
    private const string EventSource = "Samarveer Monitoring Setup";
    private static string _context = "";

    public static async Task<int> RunAsync(string[] args)
    {
        var opt = Options.Parse(args);
        _context = string.Join(Environment.NewLine, new[]
        {
            $"Setup version: {DeviceInfo.AgentVersion}",
            $"Mode: {(opt.Has("verify-uninstall") ? "verify-uninstall (MSI)" : opt.Has("register-only") ? "register-only (MSI)" : opt.Has("configure-service") ? "configure-service (MSI)" : opt.Has("remove-data") ? "remove-data (MSI)" : opt.Has("uninstall") ? "uninstall" : opt.Has("status") ? "status" : "install")}",
            $"Server: {opt.Get("server") ?? "(saved config)"}",
            $"PC: {Environment.MachineName}   Account: {WindowsIdentity.GetCurrent().Name}",
        });
        try
        {
            if (opt.Get("data-dir") is not null && !opt.Has("no-service"))
                return Fail("--data-dir is only for --no-service (dev) runs.");
            var devRun = opt.Has("no-service") && opt.Get("data-dir") is not null;
            if (!devRun && !new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator))
                return Fail("Run Setup as Administrator.");
            if (opt.Has("help") || opt.Has("?")) { PrintUsage(); return 0; }
            if (opt.Has("remove-data"))
            {
                TryDelete(AgentPaths.DataDir);
                // ...and the empty company folder (C:\ProgramData\Samarveer), so an uninstall leaves nothing behind.
                var parent = Path.GetDirectoryName(AgentPaths.DataDir)!;
                try { if (Directory.Exists(parent) && !Directory.EnumerateFileSystemEntries(parent).Any()) Directory.Delete(parent); } catch (IOException) { }
                return 0;
            }
            if (opt.Has("configure-service")) { ConfigureService(); return 0; }
            if (opt.Has("register-only")) opt.Set("no-service");
            if (opt.Has("status")) return Status();
            if (opt.Has("verify-uninstall")) return await VerifyUninstallAsync(opt);
            if (opt.Has("uninstall"))
            {
                // Same protection as the MSI: no removal without the admin's one-time code.
                var verified = await VerifyUninstallAsync(opt);
                return verified != 0 ? verified : Uninstall();
            }
            return await InstallAsync(opt);
        }
        catch (Exception ex)
        {
            return Fail(Explain(ex));
        }
    }

    /// <summary>The whole exception chain, e.g. "HttpRequestException: The SSL connection could not be established
    /// -> AuthenticationException: ... PartialChain": the inner exceptions carry the actual cause.</summary>
    private static string Explain(Exception ex)
    {
        var parts = new List<string>();
        for (var e = ex; e is not null && parts.Count < 6; e = e.InnerException)
            parts.Add(e is ApiException api
                ? (api.Message.StartsWith(((int)api.Status).ToString(), StringComparison.Ordinal) ? $"HTTP {api.Message}" : $"HTTP {(int)api.Status}: {api.Message}")
                : $"{e.GetType().Name}: {e.Message}");
        return string.Join(" -> ", parts);
    }

    /// <summary>Network trouble and server errors are worth another try (a fresh PC's first TLS connection can fail
    /// while Windows fetches certificates); a definite answer (bad key, unknown employee) is not.</summary>
    private static bool IsTransient(Exception ex) => ex switch
    {
        ApiException api => (int)api.Status >= 500 || api.Status is HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests,
        HttpRequestException or TaskCanceledException or System.TimeoutException or IOException or JsonException => true,
        _ => false,
    };

    private static async Task<T> WithRetryAsync<T>(string what, Func<Task<T>> action)
    {
        const int attempts = 3;
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await action();
            }
            catch (Exception ex) when (attempt < attempts && IsTransient(ex))
            {
                var wait = TimeSpan.FromSeconds(5 * attempt);
                Console.WriteLine($"   {what} failed (attempt {attempt} of {attempts}): {Explain(ex)}");
                Console.WriteLine($"   retrying in {wait.TotalSeconds:0} s ...");
                LogEvent($"{what} failed (attempt {attempt} of {attempts}), retrying in {wait.TotalSeconds:0} s:{Environment.NewLine}{Explain(ex)}", EventLogEntryType.Warning, 2001);
                await Task.Delay(wait);
            }
        }
    }

    private static void LogEvent(string message, EventLogEntryType type, int eventId)
    {
        try
        {
            if (!EventLog.SourceExists(EventSource)) EventLog.CreateEventSource(EventSource, "Application");
            EventLog.WriteEntry(EventSource, $"{message}{Environment.NewLine}{Environment.NewLine}{_context}", type, eventId);
        }
        catch (Exception)
        {
            // Not elevated (dev runs) or no access to the event log: the console output still has the message.
        }
    }

    /// <summary>
    /// Uninstall protection: only with a one-time code an admin created for this PC in the panel (Devices -> Uninstall
    /// code). Checked by the server against this PC's machine GUID, so it works even if the local config is damaged.
    /// Exit 0 = allowed. Anything else makes the MSI uninstall fail and roll back (nothing is removed).
    /// </summary>
    private static async Task<int> VerifyUninstallAsync(Options opt)
    {
        var code = opt.Get("code");
        if (code is null)
            return Fail("Uninstalling needs a one-time uninstall code: an admin creates it in the panel (Devices -> Uninstall code). " +
                        "Then run uninstall-agent.cmd, or: msiexec /x <product> UNINSTALLKEY=<code>");
        var server = opt.Get("server") ?? AgentConfig.Load()?.ServerUrl;
        if (string.IsNullOrWhiteSpace(server)) return Fail("The agent's server address is unknown: add SERVER=<url> to the uninstall command.");
        var client = new MonitoringApiClient(MonitoringApiClient.CreateHttp(server));
        Console.WriteLine($"Checking the uninstall code with {server} ...");
        await WithRetryAsync("Checking the uninstall code", async () => { await client.VerifyUninstallAsync(DeviceInfo.MachineGuid(), code); return true; });
        Console.WriteLine("   Uninstall code accepted.");
        LogEvent("Uninstall authorized with a one-time code from the panel.", EventLogEntryType.Information, 1003);
        return 0;
    }

    private static async Task<int> InstallAsync(Options opt)
    {
        var dataDir = opt.Get("data-dir") ?? AgentPaths.DataDir;
        var configFile = Path.Combine(dataDir, "agent.json");
        var existing = AgentConfig.Load(configFile);
        var server = opt.Get("server") ?? existing?.ServerUrl;
        // Saved secrets are DPAPI-encrypted for this PC. They can be unreadable (encrypted under the old PageUp name,
        // another Windows install, a copied data folder): then treat them as absent and register again.
        var savedToken = Readable(() => existing?.DeviceToken);
        var key = opt.Get("enrollment-key") ?? Readable(() => existing?.EnrollmentKey);
        if (string.IsNullOrWhiteSpace(server) || string.IsNullOrWhiteSpace(key))
        {
            PrintUsage();
            return Fail("--server and --enrollment-key are required on first install.");
        }
        // Employees are assigned by admins in the panel (Devices), never at install time.
        foreach (var old in new[] { "employee-no", "employee-id", "samarveer" })
            if (opt.Get(old) is not null) Console.WriteLine($"Note: --{old} is ignored: the employee is assigned in the panel (Devices).");

        // Upgrade / repair: already registered with this server -> keep the registration (and the employee an
        // admin assigned) exactly as it is. Re-registering only happens for a new server.
        var sameServer = existing is not null && string.Equals(existing.ServerUrl.TrimEnd('/'), server.TrimEnd('/'), StringComparison.OrdinalIgnoreCase);
        if (sameServer && existing!.DeviceId is not null && !string.IsNullOrEmpty(existing.DeviceTokenProtected) && savedToken is null)
        {
            Console.WriteLine($"The saved registration of device {existing.DeviceId} can't be read on this PC: registering again (same device).");
            LogEvent($"Saved device token of {existing.DeviceId} unreadable (DPAPI): re-registering.", EventLogEntryType.Warning, 1003);
        }
        else if (sameServer && existing!.DeviceId is not null && !string.IsNullOrEmpty(existing.DeviceTokenProtected))
        {
            Console.WriteLine($"Already registered as device {existing.DeviceId}: keeping the registration.");
            LogEvent($"Upgrade/repair: kept the existing registration of device {existing.DeviceId}.", EventLogEntryType.Information, 1002);
            if (opt.Has("no-service")) return 0;
            StopServiceIfRunning();
            InstallService(CopyBinaries());
            Console.WriteLine($"Done. '{AgentPaths.ServiceDisplayName}' is running and starts automatically with Windows.");
            return 0;
        }

        Console.WriteLine();
        Console.WriteLine("This PC will be monitored for working time and activity:");
        Console.WriteLine($"   PC: {DeviceInfo.MachineName}   Windows user: {Environment.UserDomainName}\\{Environment.UserName}");
        Console.WriteLine("An admin assigns it to its employee in the panel (Devices). Until then it reports status only:");
        Console.WriteLine("no screenshots and no live view. The employee must be informed under the company monitoring policy.");
        if (!opt.Has("yes") && !Confirm("Continue?")) return Fail("Cancelled; nothing was installed.");

        // MSI upgrade / move to another server (register-only): the running agent still holds the old token and server
        // address, and if it re-registered meanwhile it would write them back over the new config. Stop it while we
        // register and save, then start it again - also when registering fails, so the PC is never left unmonitored.
        var restartAfter = opt.Has("register-only") && ServiceRunning();
        if (restartAfter) StopServiceIfRunning();
        try
        {
            Console.WriteLine($"Registering with {server} ...");
            var client = new MonitoringApiClient(MonitoringApiClient.CreateHttp(server));
            // Under msiexec the installer runs as SYSTEM: don't report that as the PC's user (the service reports
            // the real interactive user in its heartbeats).
            var windowsUser = WindowsIdentity.GetCurrent().IsSystem ? null : $"{Environment.UserDomainName}\\{Environment.UserName}";
            var request = new RegisterRequest(DeviceInfo.MachineGuid(), DeviceInfo.MachineName, DeviceInfo.OsVersion(), DeviceInfo.AgentVersion,
                windowsUser, null);
            var result = await WithRetryAsync("Registering with the monitoring server", () => client.RegisterAsync(key, request));
            var e = result.Employee;
            Console.WriteLine($"   Device {(result.Created ? "registered" : "re-registered")}: {result.DeviceId}");
            Console.WriteLine(e is null
                ? "   Not assigned yet: assign this PC to its employee in the panel (Devices)."
                : $"   Assigned (in the panel) to {e.Name} ({e.EmployeeNo})");

            if (!opt.Has("no-service")) StopServiceIfRunning();
            if (opt.Get("data-dir") is null) PrepareDataDir(dataDir); // locked-down ACL only for the real install
            else Directory.CreateDirectory(dataDir);
            var config = existing ?? new AgentConfig();
            config.ServerUrl = server;
            config.EmployeeId = e?.Id ?? "";
            config.EmployeeName = e?.Name;
            config.EmployeeNo = e?.EmployeeNo;
            config.DeviceId = result.DeviceId;
            config.DeviceToken = result.DeviceToken;
            config.EnrollmentKey = key;
            config.InstalledAt = DateTimeOffset.UtcNow;
            config.Save(configFile);
            Console.WriteLine($"   Config saved to {configFile}");
            LogEvent($"Device {(result.Created ? "registered" : "re-registered")}: {result.DeviceId}" +
                     (e is null ? ", not assigned yet (assign it in the panel)." : $", assigned to {e.Name} ({e.EmployeeNo})."), EventLogEntryType.Information, 1000);
        }
        finally
        {
            if (restartAfter) StartServiceQuietly();
        }

        if (opt.Has("no-service"))
        {
            Console.WriteLine("--no-service: service not installed.");
            return 0;
        }
        var exe = CopyBinaries();
        InstallService(exe);
        Console.WriteLine();
        Console.WriteLine($"Done. '{AgentPaths.ServiceDisplayName}' is running and starts automatically with Windows.");
        return 0;
    }

    /// <summary>ProgramData folder readable only by SYSTEM and Administrators (holds the device token).</summary>
    private static void PrepareDataDir(string path)
    {
        var dir = Directory.CreateDirectory(path);
        var acl = new DirectorySecurity();
        acl.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        const InheritanceFlags inherit = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        foreach (var sid in new[] { WellKnownSidType.LocalSystemSid, WellKnownSidType.BuiltinAdministratorsSid })
            acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid, null), FileSystemRights.FullControl, inherit, PropagationFlags.None, AccessControlType.Allow));
        dir.SetAccessControl(acl);
    }

    private static string CopyBinaries()
    {
        var src = AppContext.BaseDirectory;
        var dst = AgentPaths.InstallDir;
        if (!File.Exists(Path.Combine(src, AgentPaths.ServiceExe)))
            throw new FileNotFoundException($"{AgentPaths.ServiceExe} must be next to Setup ({src}).");
        if (!Path.GetFullPath(src).TrimEnd('\\').Equals(Path.GetFullPath(dst).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
        {
            Directory.CreateDirectory(dst);
            foreach (var f in Directory.GetFiles(src))
                File.Copy(f, Path.Combine(dst, Path.GetFileName(f)), overwrite: true);
        }
        return Path.Combine(dst, AgentPaths.ServiceExe);
    }

    private static void InstallService(string exe)
    {
        var name = AgentPaths.ServiceName;
        var bin = $"\"{exe}\"";
        if (ServiceExists())
            Sc("config", name, "binPath=", bin, "start=", "auto");
        else
            Sc("create", name, "binPath=", bin, "start=", "auto", "DisplayName=", AgentPaths.ServiceDisplayName);
        Sc("description", name, "Records working time and activity for the company monitoring system.");
        ConfigureService();
        using var svc = new ServiceController(name);
        svc.Start();
        svc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30));
        Console.WriteLine($"   Service {name}: {svc.Status}");
    }

    /// <summary>Recovery actions + DACL. Restart on crash: 5 s, 10 s, then every 60 s, counter reset daily;
    /// failureflag also covers non-zero exits. Only SYSTEM/Administrators may start/stop/reconfigure/delete.</summary>
    private static void ConfigureService()
    {
        var name = AgentPaths.ServiceName;
        Sc("failure", name, "reset=", "86400", "actions=", "restart/5000/restart/10000/restart/60000");
        Sc("failureflag", name, "1");
        Sc("sdset", name, ServiceSddl);
    }

    /// <summary>Service DACL (same as the MSI): SY/BA full control; interactive, service and authenticated users
    /// query config/status, enumerate dependents, interrogate, read permissions - no start/stop/pause/config.</summary>
    public const string ServiceSddl =
        "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWLORC;;;IU)(A;;CCLCSWLORC;;;SU)(A;;CCLCSWLORC;;;AU)";

    private static void StopServiceIfRunning()
    {
        if (!ServiceExists()) return;
        using var svc = new ServiceController(AgentPaths.ServiceName);
        if (svc.Status is ServiceControllerStatus.Stopped) return;
        Console.WriteLine("   Stopping the running agent ...");
        svc.Stop();
        svc.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(30));
    }

    private static bool ServiceRunning()
    {
        if (!ServiceExists()) return false;
        using var svc = new ServiceController(AgentPaths.ServiceName);
        return svc.Status is not ServiceControllerStatus.Stopped;
    }

    /// <summary>Start the agent again after register-only stopped it; never fails the install over it (recovery retries).</summary>
    private static void StartServiceQuietly()
    {
        try
        {
            using var svc = new ServiceController(AgentPaths.ServiceName);
            svc.Refresh();
            if (svc.Status is ServiceControllerStatus.Running or ServiceControllerStatus.StartPending) return;
            Console.WriteLine("   Starting the agent ...");
            svc.Start();
            svc.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30));
        }
        catch (Exception ex)
        {
            LogEvent($"Could not start the agent again after registering: {ex.Message}", EventLogEntryType.Warning, 1004);
        }
    }

    private static bool ServiceExists() =>
        ServiceController.GetServices().Any(s => s.ServiceName.Equals(AgentPaths.ServiceName, StringComparison.OrdinalIgnoreCase));

    private static int Status()
    {
        var c = AgentConfig.Load();
        Console.WriteLine(c is null ? "Not configured." :
            $"Server:    {c.ServerUrl}\nDevice:    {c.DeviceId}\nInstalled: {c.InstalledAt:u}\nEmployee:  assigned by an admin in the panel (Devices)");
        if (ServiceExists())
        {
            using var svc = new ServiceController(AgentPaths.ServiceName);
            Console.WriteLine($"Service:   {svc.Status}");
        }
        else Console.WriteLine("Service:   not installed");
        return 0;
    }

    private static int Uninstall()
    {
        if (ServiceExists())
        {
            StopServiceIfRunning();
            Sc("delete", AgentPaths.ServiceName);
            Console.WriteLine("Service removed.");
        }
        TryDelete(AgentPaths.DataDir);
        if (!AppContext.BaseDirectory.StartsWith(AgentPaths.InstallDir, StringComparison.OrdinalIgnoreCase)) TryDelete(AgentPaths.InstallDir);
        else Console.WriteLine($"Running from {AgentPaths.InstallDir}; delete that folder manually.");
        Console.WriteLine("Uninstalled. The device stays in the admin panel as offline until an admin removes it.");
        return 0;
    }

    private static void TryDelete(string dir)
    {
        try { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
        catch (Exception ex) { Console.WriteLine($"Could not delete {dir}: {ex.Message}"); }
    }

    private static void Sc(params string[] args)
    {
        var psi = new ProcessStartInfo("sc.exe") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi)!;
        var output = p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd();
        p.WaitForExit();
        if (p.ExitCode != 0) throw new InvalidOperationException($"sc {args[0]} failed ({p.ExitCode}): {output.Trim()}");
    }

    private static bool Confirm(string question)
    {
        Console.Write($"{question} [y/N] ");
        return Console.ReadLine()?.Trim().ToLowerInvariant() is "y" or "yes";
    }

    /// <summary>A saved DPAPI-protected value, or null when it can't be decrypted on this PC.</summary>
    private static string? Readable(Func<string?> read)
    {
        try { return read(); }
        catch (System.Security.Cryptography.CryptographicException) { return null; }
    }

    private static int Fail(string message)
    {
        Console.ForegroundColor = ConsoleColor.Red;
        Console.Error.WriteLine($"ERROR: {message}");
        Console.ResetColor();
        LogEvent($"Setup failed: {message}", EventLogEntryType.Error, 1001);
        return 1;
    }

    private static void PrintUsage() => Console.WriteLine("""
        Samarveer.Monitoring.Setup.exe --server <monitoring url> --enrollment-key <key> [--yes] [--no-service]
        Samarveer.Monitoring.Setup.exe --status
        Samarveer.Monitoring.Setup.exe --uninstall --code <one-time uninstall code from the panel>
        (The employee is assigned by an admin in the panel: Devices.)
        """);
}

internal sealed class Options
{
    private readonly Dictionary<string, string?> _values = new(StringComparer.OrdinalIgnoreCase);

    public static Options Parse(string[] args)
    {
        var o = new Options();
        for (var i = 0; i < args.Length; i++)
        {
            var a = args[i].TrimStart('-', '/');
            var eq = a.IndexOf('=');
            if (eq > 0) { o._values[a[..eq]] = a[(eq + 1)..]; continue; }
            var hasValue = i + 1 < args.Length && !args[i + 1].StartsWith("--");
            o._values[a] = hasValue ? args[++i] : null;
        }
        return o;
    }

    public bool Has(string key) => _values.ContainsKey(key);
    public void Set(string key, string? value = null) => _values[key] = value;
    public string? Get(string key) => _values.TryGetValue(key, out var v) && !string.IsNullOrWhiteSpace(v) ? v.Trim() : null;
}

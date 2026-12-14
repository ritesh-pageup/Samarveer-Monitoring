using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Keeps the agent talking to the server across sleep / hibernate (incl. Fast Startup "shut down") and network
/// changes. Seen on a pilot PC: after resume the first lookup of the server failed ("no data of the requested type",
/// WSANO_DATA) and Windows' DNS client cached that failure, so the agent stayed offline for minutes after the network
/// was back. On resume, on a network change, and on a DNS failure this clears the resolver cache and wakes every
/// sender (heartbeat, events, screenshots) to retry at once instead of waiting out its backoff.
/// </summary>
public sealed partial class NetworkWatcher : IDisposable
{
    private readonly ILogger<NetworkWatcher> _log;
    private CancellationTokenSource _kick = new();
    private long _lastFlushTicks;
    private long _lastKickTicks;
    private long _lastLogTicks = -60_000;

    public NetworkWatcher(ILogger<NetworkWatcher> log)
    {
        _log = log;
        NetworkChange.NetworkAvailabilityChanged += OnAvailabilityChanged;
        NetworkChange.NetworkAddressChanged += OnAddressChanged;
    }

    private void OnAvailabilityChanged(object? sender, NetworkAvailabilityEventArgs e)
    {
        if (e.IsAvailable) Kick("network available");
        else _log.LogInformation("Network unavailable: data is kept on this PC until it is back");
    }

    private void OnAddressChanged(object? sender, EventArgs e) => Kick("network address changed");

    /// <summary>Resume from sleep / hibernate (called by the service lifetime).</summary>
    public void OnResume() => Kick("resumed from sleep");

    /// <summary>Clear the DNS cache and make every waiting sender retry now (at most every 2 s).</summary>
    public void Kick(string reason)
    {
        var now = Environment.TickCount64;
        if (now - Interlocked.Read(ref _lastKickTicks) < 2000) return;
        Interlocked.Exchange(ref _lastKickTicks, now);
        FlushDns(force: true);
        var old = Interlocked.Exchange(ref _kick, new CancellationTokenSource());
        try { old.Cancel(); } catch (ObjectDisposedException) { }
        // VPNs / virtual adapters can change addresses often: log at most once a minute.
        if (now - Interlocked.Read(ref _lastLogTicks) >= 60_000)
        {
            Interlocked.Exchange(ref _lastLogTicks, now);
            _log.LogInformation("{Reason}: retrying the server now", reason);
        }
    }

    /// <summary>Wait for <paramref name="delay"/>, or less if the network comes back / the PC resumes.
    /// False only when the service is stopping.</summary>
    public async Task<bool> WaitAsync(TimeSpan delay, CancellationToken stoppingToken)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken, _kick.Token);
        try { await Task.Delay(delay, linked.Token); }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested) { /* kicked: retry now */ }
        catch (OperationCanceledException) { return false; }
        return true;
    }

    /// <summary>Call on every failed request: a DNS failure clears the (possibly stale, negative) cache entry.</summary>
    public void OnFailure(Exception ex)
    {
        if (IsDnsFailure(ex)) FlushDns(force: false);
    }

    public static bool IsDnsFailure(Exception ex)
    {
        for (var e = ex; e is not null; e = e.InnerException)
        {
            if (e is SocketException { SocketErrorCode: SocketError.HostNotFound or SocketError.NoData or SocketError.TryAgain }) return true;
        }
        return false;
    }

    /// <summary>"No network or DNS: could not look up ..." instead of the raw WSA message for DNS failures.</summary>
    public static string Describe(Exception ex) =>
        IsDnsFailure(ex) ? $"no network or DNS (could not look up the server's name): {ex.Message}" : ex.Message;

    private void FlushDns(bool force)
    {
        var now = Environment.TickCount64;
        if (!force && now - Interlocked.Read(ref _lastFlushTicks) < 60_000) return; // at most once a minute
        Interlocked.Exchange(ref _lastFlushTicks, now);
        try { DnsFlushResolverCache(); }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException) { /* not available: retries still help */ }
    }

    // Same call as "ipconfig /flushdns" (dnsapi.dll); the service runs as SYSTEM, so it is allowed.
    [LibraryImport("dnsapi.dll", EntryPoint = "DnsFlushResolverCache")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool DnsFlushResolverCache();

    public void Dispose()
    {
        NetworkChange.NetworkAvailabilityChanged -= OnAvailabilityChanged;
        NetworkChange.NetworkAddressChanged -= OnAddressChanged;
        _kick.Dispose();
    }
}

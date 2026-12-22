using System.Diagnostics;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Extensions.Hosting.WindowsServices;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Agent;

/// <summary>
/// Keeps one helper running in the active console session and talks to it over a named pipe.
/// A Windows service lives in Session 0 and cannot see the user's screen, so all capture goes through the
/// helper. The pipe is created by this (SYSTEM) process first; a connecting client is trusted only if its
/// executable is our installed helper and it runs in the active console session.
/// </summary>
public sealed class HelperHost(ILogger<HelperHost> log) : BackgroundService
{
    private static readonly TimeSpan WatchdogEvery = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan CaptureTimeout = TimeSpan.FromSeconds(20);

    private readonly bool _isService = WindowsServiceHelpers.IsWindowsService();
    private readonly string _helperPath = Path.Combine(AppContext.BaseDirectory, HelperProtocol.HelperExe);
    private readonly SemaphoreSlim _captureGate = new(1, 1);
    private readonly Lock _connLock = new();
    private Connection? _conn;
    private Process? _helper;
    private int _launchFailures;

    private sealed record Connection(NamedPipeServerStream Pipe, BinaryReader Reader, BinaryWriter Writer, int Pid, TaskCompletionSource Closed);

    public bool IsConnected { get { lock (_connLock) return _conn is not null; } }

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        Task.WhenAll(AcceptLoopAsync(stoppingToken), WatchdogLoopAsync(stoppingToken));

    /// <summary>Ask the helper for a screenshot. Null when no helper is connected (nobody logged on, starting up).</summary>
    public Task<CaptureResponse?> CaptureAsync(int maxWidth, int quality, CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdCapture, maxWidth, quality).Write(c.Writer);
            return CaptureResponse.Read(c.Reader);
        }, "capture", ct);

    /// <summary>Time since the user's last keyboard/mouse input. Null when no helper is connected.</summary>
    public Task<IdleResponse?> QueryIdleAsync(CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdIdle, 0, 0).Write(c.Writer);
            return IdleResponse.Read(c.Reader);
        }, "idle query", ct);

    /// <summary>Start a live session in the helper (master config JSON); replies once connected to KVS.
    /// Null when no helper is connected. Second response field = LiveFlag* bits.</summary>
    public Task<IdleResponse?> StartLiveAsync(byte[] json, CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdLiveConfig, json.Length, 0).Write(c.Writer);
            c.Writer.Write(json);
            c.Writer.Flush();
            return IdleResponse.Read(c.Reader);
        }, "live config", ct);

    /// <summary>Change the live encoder's FPS / target kbps mid-session (quality switch). Null when no helper is connected.</summary>
    public Task<IdleResponse?> ReconfigureLiveAsync(int fps, int targetKbps, CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdLiveReconfig, fps, targetKbps).Write(c.Writer);
            return IdleResponse.Read(c.Reader);
        }, "live reconfigure", ct);

    public Task<IdleResponse?> StopLiveAsync(CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdLiveStop, 0, 0).Write(c.Writer);
            return IdleResponse.Read(c.Reader);
        }, "live stop", ct);

    /// <summary>Card preview (240p) in the helper's second publisher: start / stop / status, like the live ones.</summary>
    public Task<IdleResponse?> StartPreviewAsync(byte[] json, CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdPreviewConfig, json.Length, 0).Write(c.Writer);
            c.Writer.Write(json);
            c.Writer.Flush();
            return IdleResponse.Read(c.Reader);
        }, "preview config", ct);

    public Task<IdleResponse?> StopPreviewAsync(CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdPreviewStop, 0, 0).Write(c.Writer);
            return IdleResponse.Read(c.Reader);
        }, "preview stop", ct);

    public Task<IdleResponse?> PreviewStatusAsync(CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdPreviewStatus, 0, 0).Write(c.Writer);
            return IdleResponse.Read(c.Reader);
        }, "preview status", ct);

    public Task<IdleResponse?> LiveStatusAsync(CancellationToken ct) =>
        RequestAsync(c =>
        {
            new CaptureRequest(HelperProtocol.CmdLiveStatus, 0, 0).Write(c.Writer);
            return IdleResponse.Read(c.Reader);
        }, "live status", ct);

    /// <summary>Changes every time a (new) helper connects.</summary>
    public int ConnectionVersion => Volatile.Read(ref _connectionVersion);
    private int _connectionVersion;

    /// <summary>One request/response on the pipe at a time; a broken or stuck connection is dropped.</summary>
    private async Task<T?> RequestAsync<T>(Func<Connection, T> exchange, string what, CancellationToken ct) where T : class
    {
        await _captureGate.WaitAsync(ct);
        try
        {
            Connection? c;
            lock (_connLock) c = _conn;
            if (c is null) return null;
            try
            {
                return await Task.Run(() => exchange(c), ct).WaitAsync(CaptureTimeout, ct);
            }
            catch (Exception ex) when (ex is IOException or EndOfStreamException or TimeoutException or InvalidDataException or ObjectDisposedException)
            {
                log.LogWarning("Helper connection lost during {What}: {Error}", what, ex.Message);
                Drop(c);
                return null;
            }
        }
        finally
        {
            _captureGate.Release();
        }
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            NamedPipeServerStream? pipe = null;
            try
            {
                pipe = NamedPipeServerStreamAcl.Create(HelperProtocol.PipeName, PipeDirection.InOut, 1,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.FirstPipeInstance, 0, 0, PipeAcl());
                await pipe.WaitForConnectionAsync(ct);

                var pid = SessionProcess.PipeClientPid(pipe.SafePipeHandle);
                var path = SessionProcess.ImagePath(pid);
                var session = SessionProcess.SessionOf(pid);
                if (!string.Equals(path, _helperPath, StringComparison.OrdinalIgnoreCase)
                    || (_isService && session != SessionProcess.ActiveConsoleSession()))
                {
                    log.LogWarning("Rejected pipe client pid {Pid} ({Path}, session {Session})", pid, path ?? "?", session);
                    pipe.Dispose();
                    continue;
                }

                var conn = new Connection(pipe, new BinaryReader(pipe), new BinaryWriter(pipe), pid, new(TaskCreationOptions.RunContinuationsAsynchronously));
                lock (_connLock) _conn = conn;
                Interlocked.Increment(ref _connectionVersion);
                pipe = null; // owned by the connection now
                log.LogInformation("Helper connected (pid {Pid}, session {Session})", pid, session);
                await conn.Closed.Task.WaitAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                // e.g. FirstPipeInstance failed because some other process squatted the name.
                log.LogError("Helper pipe error: {Error}", ex.Message);
                await Task.Delay(TimeSpan.FromSeconds(5), ct).ContinueWith(_ => { });
            }
            finally
            {
                pipe?.Dispose();
            }
        }
        lock (_connLock) if (_conn is not null) Drop(_conn);
    }

    /// <summary>Make sure the helper runs in the session currently on the console; replace it when users switch.</summary>
    private async Task WatchdogLoopAsync(CancellationToken ct)
    {
        if (!File.Exists(_helperPath))
        {
            log.LogError("{Helper} not found next to the service; screenshots disabled", _helperPath);
            return;
        }
        using var timer = new PeriodicTimer(WatchdogEvery);
        do
        {
            try { EnsureHelper(); }
            catch (Exception ex)
            {
                if (_launchFailures++ % 30 == 0) log.LogWarning("Could not start helper ({Count}x): {Error}", _launchFailures, ex.Message);
            }
        }
        while (await timer.WaitForNextTickAsync(ct).AsTask().ContinueWith(t => !t.IsCanceled && t.Result));
    }

    private void EnsureHelper()
    {
        if (!_isService)
        {
            // Console/dev run: we already are the logged-in user.
            if (_helper is null || _helper.HasExited) _helper = Process.Start(new ProcessStartInfo(_helperPath) { UseShellExecute = false });
            return;
        }

        var session = SessionProcess.ActiveConsoleSession();
        var loggedOn = session != SessionProcess.NoSession && ActiveUser.ForSession(session) is not null;
        var running = _helper is { HasExited: false };
        if (running && loggedOn && SessionProcess.SessionOf(_helper!.Id) == session) return;

        if (running) StopHelper("console session changed");
        if (!loggedOn) return; // logged out / at the logon screen: nothing to capture

        _helper = SessionProcess.StartAsSessionUser(_helperPath, session);
        _launchFailures = 0;
        log.LogInformation("Started helper pid {Pid} in session {Session}", _helper.Id, session);
    }

    private void StopHelper(string why)
    {
        Connection? c;
        lock (_connLock) c = _conn;
        if (c is not null)
        {
            // Ask it to exit first, so it removes its tray icon (a killed process leaves a stale icon).
            try { new CaptureRequest(HelperProtocol.CmdExit, 0, 0).Write(c.Writer); } catch { /* pipe already broken */ }
            Drop(c);
        }
        try
        {
            if (_helper is { HasExited: false })
            {
                log.LogInformation("Stopping helper pid {Pid}: {Why}", _helper.Id, why);
                if (!_helper.WaitForExit(2000)) _helper.Kill();
            }
        }
        catch (Exception ex) { log.LogDebug("Kill helper: {Error}", ex.Message); }
        _helper = null;
    }

    private void Drop(Connection c)
    {
        lock (_connLock) if (ReferenceEquals(_conn, c)) _conn = null;
        try { c.Pipe.Dispose(); } catch { /* already broken */ }
        c.Closed.TrySetResult();
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        StopHelper("agent stopping");
    }

    /// <summary>SYSTEM/Administrators full control; interactive users (and, in console runs, us) may read/write.</summary>
    private PipeSecurity PipeAcl()
    {
        var acl = new PipeSecurity();
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.InteractiveSid, null), PipeAccessRights.ReadWrite, AccessControlType.Allow));
        if (!_isService)
            acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User!, PipeAccessRights.FullControl, AccessControlType.Allow));
        return acl;
    }
}

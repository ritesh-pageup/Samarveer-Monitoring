using System.IO.Pipes;
using Samarveer.Monitoring.Helper;
using Samarveer.Monitoring.Shared;

// Samarveer.Monitoring.Helper.exe — launched by the agent service into the logged-in user's session.
// Connects to the service's pipe and answers capture requests. Holds no credentials, talks to no network,
// and writes nothing to disk. Exits when the service has been unreachable for a minute (the service
// relaunches it when needed).

// --self-test: check the VP8 encoder (libvpx + version bridge) works in this build. Exit code 0 = OK.
if (args.Length >= 1 && args[0] == "--self-test")
{
    var problem = Vp8Encoder.SelfTest();
    File.WriteAllText(Path.Combine(Path.GetTempPath(), "Samarveer.Monitoring.Helper.selftest.txt"), problem ?? "ok");
    return problem is null ? 0 : 1;
}

// DEV: --live-test <master.json> <log file> <seconds> runs only the live publisher (prototype / diagnostics).
if (args.Length >= 4 && args[0] == "--live-test")
{
    using var logFile = new StreamWriter(args[2], append: false) { AutoFlush = true };
    void Log(string m) => logFile.WriteLine($"{DateTime.Now:HH:mm:ss.fff} {m}");
    var cfg = System.Text.Json.JsonSerializer.Deserialize<LiveMasterConfig>(File.ReadAllText(args[1]))!;
    Log("vp8 self-test: " + (Vp8Encoder.SelfTest() ?? "ok"));
    var publisher = new LivePublisher(Log);
    publisher.StreamingChanged += on => Log(on ? "STREAMING" : "NOT STREAMING");
    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(int.Parse(args[3])));
    try { await publisher.RunAsync(cfg, cts.Token); } catch (OperationCanceledException) { } catch (Exception ex) { Log("ERROR " + ex); }
    publisher.StopSession("test over");
    Log("done");
    return 0;
}

using var single = new Mutex(true, @"Local\SamarveerMonitoringHelper", out var first);
if (!first) return 0; // already running in this session

// Tray icon + live-view banner from the start (disclosure); the live publisher is created on first use.
// var notice = new LiveIndicator();
LiveHost? live = null;
LiveHost? preview = null; // Devices-page card stream (240p): its own channel and publisher, never shares the live one
var liveSelfTest = Vp8Encoder.SelfTest();
var logPath = Path.Combine(Path.GetTempPath(), "Samarveer.Monitoring.Helper.log");
void HelperLog(string m)
{
    try { File.AppendAllText(logPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {m}{Environment.NewLine}"); } catch { /* best effort */ }
}
if (liveSelfTest is not null) HelperLog("live view disabled: VP8 self-test failed: " + liveSelfTest);

var giveUpAfter = TimeSpan.FromSeconds(60);
var lastConnected = DateTime.UtcNow;
while (DateTime.UtcNow - lastConnected < giveUpAfter)
{
    try
    {
        using var pipe = new NamedPipeClientStream(".", HelperProtocol.PipeName, PipeDirection.InOut, PipeOptions.None);
        pipe.Connect(5000);
        lastConnected = DateTime.UtcNow;
        using var reader = new BinaryReader(pipe);
        using var writer = new BinaryWriter(pipe);
        while (true)
        {
            var req = CaptureRequest.Read(reader); // EndOfStreamException when the service disconnects
            if (req.Command == HelperProtocol.CmdExit) { /*notice.Hide(); */return 0; }
            if (req.Command == HelperProtocol.CmdLiveConfig)
            {
                var len = req.MaxWidth;
                if (len <= 0 || len > HelperProtocol.MaxLiveConfigBytes) throw new InvalidDataException("bad live config length");
                var json = reader.ReadBytes(len);
                byte status = HelperProtocol.StatusFailed;
                if (liveSelfTest is null)
                {
                    var cfg = System.Text.Json.JsonSerializer.Deserialize<LiveMasterConfig>(json);
                    if (cfg is not null)
                    {
                        live ??= new LiveHost(HelperLog, null);
                        // Reply only once connected to KVS (or failed), so the service can tell the server "ready".
                        if (live.StartAsync(cfg).GetAwaiter().GetResult()) status = HelperProtocol.StatusOk;
                    }
                }
                new IdleResponse(status, live?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdPreviewConfig)
            {
                var len = req.MaxWidth;
                if (len <= 0 || len > HelperProtocol.MaxLiveConfigBytes) throw new InvalidDataException("bad preview config length");
                var json = reader.ReadBytes(len);
                byte status = HelperProtocol.StatusFailed;
                if (liveSelfTest is null)
                {
                    var cfg = System.Text.Json.JsonSerializer.Deserialize<LiveMasterConfig>(json);
                    if (cfg is not null)
                    {
                        preview ??= new LiveHost(m => HelperLog("[preview] " + m), null);
                        if (preview.StartAsync(cfg).GetAwaiter().GetResult()) status = HelperProtocol.StatusOk;
                    }
                }
                new IdleResponse(status, preview?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdPreviewStop)
            {
                preview?.StopAsync("stopped by the service").GetAwaiter().GetResult();
                new IdleResponse(HelperProtocol.StatusOk, preview?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdPreviewStatus)
            {
                new IdleResponse(HelperProtocol.StatusOk, preview?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdLiveStop)
            {
                live?.StopAsync("stopped by the service").GetAwaiter().GetResult();
                new IdleResponse(HelperProtocol.StatusOk, live?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdLiveReconfig)
            {
                live?.Reconfigure(req.MaxWidth, req.JpegQuality); // MaxWidth = fps, JpegQuality = target kbps
                new IdleResponse(HelperProtocol.StatusOk, live?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdLiveStatus)
            {
                new IdleResponse(HelperProtocol.StatusOk, live?.Flags ?? 0).Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            if (req.Command == HelperProtocol.CmdIdle)
            {
                IdleInfo.Query().Write(writer);
                lastConnected = DateTime.UtcNow;
                continue;
            }
            CaptureResponse res;
            try
            {
                res = ScreenCapture.Capture(req.MaxWidth, req.JpegQuality);
            }
            catch (Exception)
            {
                // Typically the desktop switched mid-capture (lock/UAC). Report and keep serving.
                res = new(HelperProtocol.StatusFailed, 0, 0, DateTimeOffset.UtcNow, []);
            }
            res.Write(writer);
            lastConnected = DateTime.UtcNow;
        }
    }
    catch (Exception ex) when (ex is IOException or TimeoutException or EndOfStreamException or UnauthorizedAccessException)
    {
        Thread.Sleep(2000);
    }
}
//notice.Hide();
return 0;

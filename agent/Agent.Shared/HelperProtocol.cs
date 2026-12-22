namespace Samarveer.Monitoring.Shared;

/// <summary>
/// Service ⇄ helper protocol over a local named pipe. The service (SYSTEM) is the pipe server; the helper,
/// running as the logged-in user in their session, connects as client. The service verifies the client's
/// executable path and session before trusting it.
///
/// Request  (service → helper): byte Command, int MaxWidth, int JpegQuality
/// Capture response: byte Status, int Width, int Height, long CapturedAtUnixMs, int Length, byte[Length]
/// Idle response:    byte Status, long IdleMilliseconds (time since the last keyboard/mouse input; the top byte
///                   carries Media* flags, see PackIdle: an older helper simply leaves them 0)
/// Live start/stop/status: response is an IdleResponse whose second field holds LiveFlag* bits
/// </summary>
public static class HelperProtocol
{
    public const string PipeName = "SamarveerMonitoring.Helper.v1";
    public const string HelperExe = "Samarveer.Monitoring.Helper.exe";
    public const int MaxImageBytes = 8 * 1024 * 1024;

    public const byte CmdCapture = 1;
    public const byte CmdExit = 2;
    public const byte CmdIdle = 3;
    /// <summary>Start a live session: request's MaxWidth field = length of the UTF-8 JSON LiveMasterConfig that
    /// follows. The helper replies once connected to KVS as master (or failed). Response flags: see LiveFlag*.</summary>
    public const byte CmdLiveConfig = 4;
    /// <summary>End the live session: stop streaming and disconnect from KVS.</summary>
    public const byte CmdLiveStop = 5;
    /// <summary>Report live state (flags).</summary>
    public const byte CmdLiveStatus = 6;
    /// <summary>Change the live encoder mid-session: request's MaxWidth field = fps, JpegQuality field = target kbps.
    /// The publisher swaps its VP8 encoder without touching the WebRTC connection.</summary>
    public const byte CmdLiveReconfig = 7;
    /// <summary>Card preview (Devices page, 240p): a second, independent publisher next to the live one. Same request /
    /// response shapes as CmdLiveConfig / CmdLiveStop / CmdLiveStatus.</summary>
    public const byte CmdPreviewConfig = 8;
    public const byte CmdPreviewStop = 9;
    public const byte CmdPreviewStatus = 10;
    public const long LiveFlagSignaling = 1;  // connected to the KVS channel as master
    public const long LiveFlagStreaming = 2;  // a viewer is receiving video
    public const int MaxLiveConfigBytes = 64 * 1024;

    /// <summary>In the idle response's top byte: what keeps the user busy without keyboard/mouse input.</summary>
    public const int MediaMicrophone = 1; // an app is using the microphone (a call or meeting, even when muted)
    public const int MediaCamera = 2;     // an app is using the camera
    public const int MediaDisplay = 4;    // an app asks Windows to keep the screen on (video playing, presenting)
    private const long IdleMask = (1L << 56) - 1;

    public static long PackIdle(long idleMilliseconds, int media) => (Math.Clamp(idleMilliseconds, 0, IdleMask)) | ((long)(media & 0x7F) << 56);
    public static (long IdleMilliseconds, int Media) UnpackIdle(long value) => (value & IdleMask, (int)((value >> 56) & 0x7F));

    public const byte StatusOk = 0;
    public const byte StatusFailed = 1;
    /// <summary>Input desktop is not the user's desktop (locked, UAC prompt, Ctrl+Alt+Del): nothing captured.</summary>
    public const byte StatusNotInteractive = 2;
}

public sealed record CaptureRequest(byte Command, int MaxWidth, int JpegQuality)
{
    public void Write(BinaryWriter w) { w.Write(Command); w.Write(MaxWidth); w.Write(JpegQuality); w.Flush(); }
    public static CaptureRequest Read(BinaryReader r) => new(r.ReadByte(), r.ReadInt32(), r.ReadInt32());
}

public sealed record CaptureResponse(byte Status, int Width, int Height, DateTimeOffset CapturedAt, byte[] Jpeg)
{
    public void Write(BinaryWriter w)
    {
        w.Write(Status); w.Write(Width); w.Write(Height); w.Write(CapturedAt.ToUnixTimeMilliseconds());
        w.Write(Jpeg.Length); w.Write(Jpeg); w.Flush();
    }

    public static CaptureResponse Read(BinaryReader r)
    {
        var status = r.ReadByte();
        var width = r.ReadInt32();
        var height = r.ReadInt32();
        var at = DateTimeOffset.FromUnixTimeMilliseconds(r.ReadInt64());
        var len = r.ReadInt32();
        if (len < 0 || len > HelperProtocol.MaxImageBytes) throw new InvalidDataException($"Bad image length {len}");
        return new(status, width, height, at, r.ReadBytes(len));
    }
}

public sealed record IdleResponse(byte Status, long IdleMilliseconds)
{
    public void Write(BinaryWriter w) { w.Write(Status); w.Write(IdleMilliseconds); w.Flush(); }
    public static IdleResponse Read(BinaryReader r) => new(r.ReadByte(), r.ReadInt64());
}

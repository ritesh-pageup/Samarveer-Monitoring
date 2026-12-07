using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using PageUp.Monitoring.Shared;

namespace PageUp.Monitoring.Helper;

/// <summary>Captures all monitors (the virtual screen) with GDI, scales and encodes to JPEG.</summary>
public static partial class ScreenCapture
{
    private static readonly ImageCodecInfo Jpeg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);

    public static CaptureResponse Capture(int maxWidth, int quality)
    {
        var at = DateTimeOffset.UtcNow;
        if (!IsUserDesktopActive()) return new(HelperProtocol.StatusNotInteractive, 0, 0, at, []);

        int x = GetSystemMetrics(SmXVirtualScreen), y = GetSystemMetrics(SmYVirtualScreen);
        int w = GetSystemMetrics(SmCxVirtualScreen), h = GetSystemMetrics(SmCyVirtualScreen);
        var monitors = Math.Max(1, GetSystemMetrics(SmCMonitors));
        if (w <= 0 || h <= 0) return new(HelperProtocol.StatusFailed, 0, 0, at, []);

        using var full = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(full))
        {
            g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
        }

        // ~maxWidth per monitor: one 1920 screen -> 1280 wide; two side by side -> 2560 wide.
        var scale = Math.Min(1.0, (double)maxWidth * monitors / w);
        int tw = Math.Max(1, (int)Math.Round(w * scale)), th = Math.Max(1, (int)Math.Round(h * scale));
        using var scaled = scale < 1.0 ? Resize(full, tw, th) : null;
        var image = scaled ?? full;

        using var ms = new MemoryStream();
        using var p = new EncoderParameters(1);
        p.Param[0] = new EncoderParameter(Encoder.Quality, (long)Math.Clamp(quality, 30, 95));
        image.Save(ms, Jpeg, p);
        return new(HelperProtocol.StatusOk, image.Width, image.Height, at, ms.ToArray());
    }

    public sealed record RawFrame(int Width, int Height, byte[] Pixels);

    /// <summary>
    /// Live-view frame: all monitors scaled so the width is at most <paramref name="maxWidth"/>, as tightly
    /// packed BGRA. Dimensions are even (VP8 needs that). Null when the desktop isn't interactive.
    /// </summary>
    public static RawFrame? CaptureBgra(int maxWidth)
    {
        if (!IsUserDesktopActive()) return null;
        int x = GetSystemMetrics(SmXVirtualScreen), y = GetSystemMetrics(SmYVirtualScreen);
        int w = GetSystemMetrics(SmCxVirtualScreen), h = GetSystemMetrics(SmCyVirtualScreen);
        if (w <= 0 || h <= 0) return null;
        var scale = Math.Min(1.0, (double)maxWidth / w);
        int tw = Math.Max(2, (int)(w * scale) & ~1), th = Math.Max(2, (int)(h * scale) & ~1);

        using var full = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(full)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
        using var scaled = new Bitmap(tw, th, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(scaled))
        {
            g.InterpolationMode = InterpolationMode.Bilinear; // fast enough for 10+ fps
            g.DrawImage(full, 0, 0, tw, th);
        }
        var data = scaled.LockBits(new Rectangle(0, 0, tw, th), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            var pixels = new byte[tw * th * 4];
            for (var row = 0; row < th; row++)
                Marshal.Copy(data.Scan0 + row * data.Stride, pixels, row * tw * 4, tw * 4);
            return new RawFrame(tw, th, pixels);
        }
        finally
        {
            scaled.UnlockBits(data);
        }
    }

    private static Bitmap Resize(Bitmap src, int w, int h)
    {
        var dst = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        using var g = Graphics.FromImage(dst);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.CompositingQuality = CompositingQuality.HighQuality;
        g.DrawImage(src, 0, 0, w, h);
        return dst;
    }

    /// <summary>
    /// True only when the input desktop is the user's "Default" desktop. When the PC is locked, or a UAC /
    /// Ctrl+Alt+Del screen is up, the input desktop is "Winlogon" (or can't be opened) and we capture nothing.
    /// </summary>
    public static bool IsUserDesktopActive()
    {
        var desk = OpenInputDesktop(0, false, DesktopReadObjects);
        if (desk == IntPtr.Zero) return false;
        try
        {
            Span<char> name = stackalloc char[64];
            unsafe
            {
                fixed (char* p = name)
                {
                    if (!GetUserObjectInformationW(desk, UoiName, p, name.Length * 2, out _)) return false;
                }
            }
            var s = name[..name.IndexOf('\0')].ToString();
            return s.Equals("Default", StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            CloseDesktop(desk);
        }
    }

    private const int SmXVirtualScreen = 76, SmYVirtualScreen = 77, SmCxVirtualScreen = 78, SmCyVirtualScreen = 79, SmCMonitors = 80;
    private const uint DesktopReadObjects = 0x0001;
    private const int UoiName = 2;

    [LibraryImport("user32.dll")]
    private static partial int GetSystemMetrics(int index);

    [LibraryImport("user32.dll", SetLastError = true)]
    private static partial IntPtr OpenInputDesktop(uint flags, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint access);

    [LibraryImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static unsafe partial bool GetUserObjectInformationW(IntPtr obj, int index, char* info, int length, out int needed);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool CloseDesktop(IntPtr desk);
}

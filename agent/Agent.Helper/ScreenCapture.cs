using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using Samarveer.Monitoring.Shared;

namespace Samarveer.Monitoring.Helper;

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
            DrawCursor(g, x, y); // GDI's screen copy omits the mouse cursor; composite it in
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
        using (var g = Graphics.FromImage(full)) { g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy); DrawCursor(g, x, y); }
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

    /// <summary>
    /// Draw the current mouse cursor onto the captured frame. GDI's CopyFromScreen (BitBlt) never includes the
    /// cursor, so without this the pointer is missing from screenshots and live view. <paramref name="originX"/>/
    /// <paramref name="originY"/> are the virtual-screen origin, so the cursor (reported in screen coordinates)
    /// lands at the right spot on the bitmap, which starts at that origin.
    /// </summary>
    private static void DrawCursor(Graphics g, int originX, int originY)
    {
        var ci = new CURSORINFO { cbSize = (uint)Marshal.SizeOf<CURSORINFO>() };
        if (!GetCursorInfo(ref ci) || (ci.flags & CursorShowing) == 0 || ci.hCursor == IntPtr.Zero) return;

        int hotspotX = 0, hotspotY = 0;
        if (GetIconInfo(ci.hCursor, out var ii))
        {
            hotspotX = (int)ii.xHotspot;
            hotspotY = (int)ii.yHotspot;
            // GetIconInfo creates two bitmaps the caller owns: free them or GDI handles leak every frame.
            if (ii.hbmMask != IntPtr.Zero) DeleteObject(ii.hbmMask);
            if (ii.hbmColor != IntPtr.Zero) DeleteObject(ii.hbmColor);
        }
        try
        {
            // FromHandle does not take ownership; Dispose here does not destroy the live shared cursor.
            using var icon = Icon.FromHandle(ci.hCursor);
            g.DrawIcon(icon, ci.ptScreenPos.X - originX - hotspotX, ci.ptScreenPos.Y - originY - hotspotY);
        }
        catch (Exception)
        {
            // The cursor can change/vanish between the query and the draw: just skip it on this frame.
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

    private const uint CursorShowing = 0x00000001;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct CURSORINFO { public uint cbSize; public uint flags; public IntPtr hCursor; public POINT ptScreenPos; }

    [StructLayout(LayoutKind.Sequential)]
    private struct ICONINFO { public int fIcon; public uint xHotspot; public uint yHotspot; public IntPtr hbmMask; public IntPtr hbmColor; }

    [LibraryImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GetCursorInfo(ref CURSORINFO pci);

    [LibraryImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo);

    [LibraryImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool DeleteObject(IntPtr ho);
}

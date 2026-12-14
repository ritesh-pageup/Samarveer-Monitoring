using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace Samarveer.Monitoring.Helper;

/// <summary>
/// What the employee sees (plan: disclosure + "tray indicator" + "visible indicator while live view is active"):
///   - a tray icon whenever the agent runs in their session: green = monitored, red = live view in progress,
///     with an "About monitoring" explanation (no exit option);
///   - during live view, a red always-on-top banner in the top-right corner.
/// Runs on its own STA UI thread; Set is thread-safe.
/// </summary>
public sealed class LiveIndicator
{
    private const string MonitoredTip = "Samarveer Monitoring is active on this PC";
    private const string LiveTip = "Samarveer Monitoring: an administrator is viewing your screen live";
    private Form? _banner;
    private NotifyIcon? _tray;
    private Icon? _green, _red;
    private readonly ManualResetEventSlim _ready = new();

    public LiveIndicator()
    {
        var t = new Thread(() =>
        {
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            _banner = CreateBanner();
            _ = _banner.Handle; // create the window handle so BeginInvoke works before first Show
            _green = Dot(Color.FromArgb(22, 163, 74));
            _red = Dot(Color.FromArgb(220, 38, 38));
            _tray = new NotifyIcon { Icon = _green, Text = MonitoredTip, Visible = true, ContextMenuStrip = new ContextMenuStrip() };
            _tray.ContextMenuStrip.Items.Add("About monitoring", null, (_, _) => ShowAbout());
            _tray.DoubleClick += (_, _) => ShowAbout();
            _ready.Set();
            Application.ApplicationExit += (_, _) => { if (_tray is not null) _tray.Visible = false; };
            Application.Run();
        }) { IsBackground = true, Name = "user-notice" };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        _ready.Wait(TimeSpan.FromSeconds(10));
    }

    /// <summary>Live view started (true) / ended (false): banner + tray colour.</summary>
    public void Set(bool live)
    {
        var f = _banner;
        if (f is null || f.IsDisposed) return;
        f.BeginInvoke(() =>
        {
            if (_tray is not null)
            {
                _tray.Icon = live ? _red : _green;
                _tray.Text = live ? LiveTip : MonitoredTip;
            }
            if (live)
            {
                var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
                f.Location = new Point(area.Right - f.Width - 16, area.Top + 16);
                f.Show();
                f.TopMost = true;
            }
            else f.Hide();
        });
    }

    /// <summary>Remove the tray icon (helper exiting), so no stale icon is left behind.</summary>
    public void Hide()
    {
        var f = _banner;
        if (f is null || f.IsDisposed) return;
        try { f.Invoke(() => { if (_tray is not null) _tray.Visible = false; }); } catch { /* exiting */ }
    }

    private static void ShowAbout() => MessageBox.Show(
        "This company PC is monitored under the company monitoring policy.\n\n" +
        "Recorded: working time (sessions, active/idle, lock, sleep), and screenshots of the screen at regular " +
        "intervals, which are deleted after 24 hours.\n\n" +
        "An authorised administrator can view the screen live. While that happens, this icon turns red and a " +
        "notice is shown at the top of the screen. Every live view is logged.\n\n" +
        "Questions: contact HR or your IT administrator.",
        "Samarveer Monitoring", MessageBoxButtons.OK, MessageBoxIcon.Information);

    private static Icon Dot(Color color)
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using var b = new SolidBrush(color);
            g.FillEllipse(b, 4, 4, 24, 24);
            using var p = new Pen(Color.White, 3);
            g.DrawEllipse(p, 4, 4, 24, 24);
        }
        return Icon.FromHandle(bmp.GetHicon());
    }

    private static Form CreateBanner()
    {
        var f = new Form
        {
            FormBorderStyle = FormBorderStyle.None,
            ShowInTaskbar = false,
            TopMost = true,
            StartPosition = FormStartPosition.Manual,
            BackColor = Color.FromArgb(185, 28, 28),
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            Padding = new Padding(12, 8, 12, 8),
            Text = "Live view",
        };
        f.Controls.Add(new Label
        {
            AutoSize = true,
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 10f, FontStyle.Bold),
            Text = "●  Your screen is being viewed live by an administrator",
        });
        return f;
    }
}

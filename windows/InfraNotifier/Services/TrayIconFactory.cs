using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace InfraNotifier.Services;

/// <summary>
/// Creates the IT-Notifier product mark: a compact infrastructure rack, notification bell and semantic health signal.
/// Geometry is drawn in code so the tray icon has no dependency on external symbol fonts or image files.
/// </summary>
internal static class TrayIconFactory
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr handle);

    public static Icon Create(Color statusColour)
    {
        const int canvasSize = 128;
        using var bitmap = new Bitmap(canvasSize, canvasSize);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.CompositingQuality = CompositingQuality.HighQuality;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.Clear(Color.Transparent);

            using var tilePath = RoundedRectangle(7, 7, 114, 114, 24);
            using var tileBrush = new LinearGradientBrush(
                new Rectangle(7, 7, 114, 114),
                Color.FromArgb(24, 58, 82),
                Color.FromArgb(10, 31, 49),
                LinearGradientMode.ForwardDiagonal);
            graphics.FillPath(tileBrush, tilePath);

            using var tileOutline = new Pen(Color.FromArgb(170, 116, 157, 190), 2.5f);
            graphics.DrawPath(tileOutline, tilePath);

            DrawServerRack(graphics);
            DrawNotificationBell(graphics);

            using var statusOutline = new Pen(Color.FromArgb(255, 10, 28, 43), 5f);
            using var statusBrush = new SolidBrush(statusColour);
            graphics.FillEllipse(statusBrush, 91, 91, 27, 27);
            graphics.DrawEllipse(statusOutline, 91, 91, 27, 27);
        }

        var handle = bitmap.GetHicon();
        try
        {
            using var temporary = Icon.FromHandle(handle);
            return (Icon)temporary.Clone();
        }
        finally
        {
            DestroyIcon(handle);
        }
    }

    private static void DrawServerRack(Graphics graphics)
    {
        using var serverFill = new SolidBrush(Color.FromArgb(245, 244, 249, 253));
        using var serverOutline = new Pen(Color.FromArgb(255, 99, 179, 237), 3.4f);
        using var ledBlue = new SolidBrush(Color.FromArgb(255, 11, 92, 173));
        using var ledGreen = new SolidBrush(Color.FromArgb(255, 76, 203, 131));
        using var detailPen = new Pen(Color.FromArgb(255, 80, 115, 145), 2.4f);

        foreach (var y in new[] { 24f, 51f, 78f })
        {
            using var server = RoundedRectangle(18, y, 66, 21, 5);
            graphics.FillPath(serverFill, server);
            graphics.DrawPath(serverOutline, server);
            graphics.FillEllipse(ledBlue, 25, y + 7, 7, 7);
            graphics.DrawLine(detailPen, 41, y + 10.5f, 73, y + 10.5f);
        }

        graphics.FillEllipse(ledGreen, 76, 84, 5, 5);
    }

    private static void DrawNotificationBell(Graphics graphics)
    {
        using var bell = new GraphicsPath();
        bell.StartFigure();
        bell.AddBezier(76, 72, 76, 61, 81, 54, 90, 52);
        bell.AddBezier(90, 52, 99, 50, 107, 58, 107, 69);
        bell.AddLine(107, 69, 107, 78);
        bell.AddLine(107, 78, 113, 85);
        bell.AddLine(113, 85, 69, 85);
        bell.AddLine(69, 85, 76, 78);
        bell.CloseFigure();

        using var bellFill = new SolidBrush(Color.FromArgb(255, 199, 211, 222));
        using var bellOutline = new Pen(Color.FromArgb(255, 10, 31, 49), 3f);
        graphics.FillPath(bellFill, bell);
        graphics.DrawPath(bellOutline, bell);

        using var clapper = new SolidBrush(Color.FromArgb(255, 199, 211, 222));
        graphics.FillEllipse(clapper, 86, 86, 11, 7);
    }

    private static GraphicsPath RoundedRectangle(float x, float y, float width, float height, float radius)
    {
        var path = new GraphicsPath();
        var diameter = radius * 2;
        path.AddArc(x, y, diameter, diameter, 180, 90);
        path.AddArc(x + width - diameter, y, diameter, diameter, 270, 90);
        path.AddArc(x + width - diameter, y + height - diameter, diameter, diameter, 0, 90);
        path.AddArc(x, y + height - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }
}

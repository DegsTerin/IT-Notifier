using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace InfraNotifier.Services;

/// <summary>
/// Creates the shared IT-Notifier product mark: a transparent server rack with
/// a prominent status-coloured notification bell in the foreground.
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
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.Clear(Color.Transparent);

            DrawServerRack(graphics);
            DrawNotificationBell(graphics, statusColour);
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
        using var frame = RoundedRectangle(8, 7, 82, 112, 8);
        using var frameOutline = new Pen(Color.FromArgb(255, 91, 179, 237), 4.5f);
        using var bayFill = new SolidBrush(Color.FromArgb(255, 235, 243, 249));
        using var bayOutline = new Pen(Color.FromArgb(255, 24, 58, 82), 2.8f);
        using var detailPen = new Pen(Color.FromArgb(255, 24, 58, 82), 2.5f);

        // Only the rack structure is drawn. The canvas around it remains transparent.
        graphics.DrawPath(frameOutline, frame);

        foreach (var y in new[] { 14f, 49f, 84f })
        {
            using var bay = RoundedRectangle(14, y, 69, 28, 4);
            graphics.FillPath(bayFill, bay);
            graphics.DrawPath(bayOutline, bay);

            graphics.DrawLine(detailPen, 23, y + 8, 23, y + 20);
            graphics.DrawLine(detailPen, 34, y + 9, 73, y + 9);
            graphics.DrawLine(detailPen, 34, y + 18, 66, y + 18);
        }
    }

    private static void DrawNotificationBell(Graphics graphics, Color statusColour)
    {
        using var bell = new GraphicsPath();
        bell.StartFigure();
        bell.AddBezier(65, 91, 65, 80, 63, 69, 73, 61);
        bell.AddBezier(73, 61, 81, 54, 88, 51, 96, 51);
        bell.AddBezier(96, 51, 112, 51, 120, 66, 120, 82);
        bell.AddLine(120, 82, 120, 91);
        bell.AddLine(120, 91, 126, 101);
        bell.AddLine(126, 101, 56, 101);
        bell.AddLine(56, 101, 65, 91);
        bell.CloseFigure();

        // A light outer edge and dark inner edge preserve contrast on light and dark taskbars.
        using var outerOutline = new Pen(Color.FromArgb(255, 247, 250, 252), 7f)
        {
            LineJoin = LineJoin.Round
        };
        using var innerOutline = new Pen(Color.FromArgb(255, 18, 39, 55), 3.5f)
        {
            LineJoin = LineJoin.Round
        };
        using var bellFill = new SolidBrush(statusColour);
        using var clapperFill = new SolidBrush(statusColour);
        using var clapperOutline = new Pen(Color.FromArgb(255, 18, 39, 55), 2.5f);

        graphics.DrawPath(outerOutline, bell);
        graphics.FillPath(bellFill, bell);
        graphics.DrawPath(innerOutline, bell);

        graphics.FillEllipse(clapperFill, 87, 101, 15, 12);
        graphics.DrawEllipse(clapperOutline, 87, 101, 15, 12);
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
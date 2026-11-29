using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace InfraNotifier.Services;

/// <summary>
/// Renders the shared IT-Notifier mark: three clean server units with a
/// foreground notification bell. Only the bell carries the health colour.
/// The canvas is transparent so the mark works on both light and dark chrome.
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
        using var rackPen = new Pen(Color.FromArgb(255, 92, 190, 235), 5.5f)
        {
            LineJoin = LineJoin.Round
        };
        using var detailPen = new Pen(Color.FromArgb(255, 208, 229, 243), 3.4f)
        {
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var ledBrush = new SolidBrush(Color.FromArgb(255, 92, 190, 235));

        // Three independent rack units create a recognisable infrastructure silhouette
        // without a tile, badge or enclosing background.
        foreach (var y in new[] { 12f, 44f, 76f })
        {
            using var unit = RoundedRectangle(9, y, 75, 27, 5);
            graphics.DrawPath(rackPen, unit);

            graphics.FillEllipse(ledBrush, 18, y + 10, 6, 6);
            graphics.DrawLine(detailPen, 33, y + 9, 67, y + 9);
            graphics.DrawLine(detailPen, 33, y + 18, 59, y + 18);
        }

        // A short side rail ties the three units together while staying legible at 16 px.
        graphics.DrawLine(rackPen, 14, 7, 14, 108);
    }

    private static void DrawNotificationBell(Graphics graphics, Color statusColour)
    {
        using var bell = new GraphicsPath();
        bell.StartFigure();
        bell.AddBezier(69, 91, 69, 86, 70, 83, 70, 77);
        bell.AddBezier(70, 77, 70, 63, 79, 54, 94, 54);
        bell.AddBezier(94, 54, 109, 54, 118, 64, 118, 78);
        bell.AddLine(118, 78, 118, 89);
        bell.AddLine(118, 89, 126, 100);
        bell.AddLine(126, 100, 60, 100);
        bell.AddLine(60, 100, 69, 91);
        bell.CloseFigure();

        // Contrast outlines keep the status-coloured bell visible on light and dark surfaces.
        using var outerOutline = new Pen(Color.FromArgb(255, 245, 249, 252), 7.5f)
        {
            LineJoin = LineJoin.Round
        };
        using var innerOutline = new Pen(Color.FromArgb(255, 12, 36, 54), 3.5f)
        {
            LineJoin = LineJoin.Round
        };
        using var bellFill = new SolidBrush(statusColour);
        using var clapperOutline = new Pen(Color.FromArgb(255, 12, 36, 54), 3f);
        using var clapperFill = new SolidBrush(statusColour);

        graphics.DrawPath(outerOutline, bell);
        graphics.FillPath(bellFill, bell);
        graphics.DrawPath(innerOutline, bell);

        graphics.FillEllipse(clapperFill, 88, 99, 14, 13);
        graphics.DrawEllipse(clapperOutline, 88, 99, 14, 13);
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
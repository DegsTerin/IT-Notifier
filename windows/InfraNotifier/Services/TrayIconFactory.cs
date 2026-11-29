using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace InfraNotifier.Services;

internal static class TrayIconFactory
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr handle);

    public static Icon Create(Color statusColour)
    {
        using var bitmap = new Bitmap(32, 32);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.Clear(Color.Transparent);

            using var backgroundPath = RoundedRectangle(3, 3, 26, 26, 7);
            using var background = new LinearGradientBrush(
                new Rectangle(3, 3, 26, 26),
                Color.FromArgb(48, 91, 156),
                Color.FromArgb(25, 48, 83),
                LinearGradientMode.ForwardDiagonal);
            graphics.FillPath(background, backgroundPath);

            using var outline = new Pen(Color.FromArgb(190, 224, 235, 255), 1.1f);
            graphics.DrawPath(outline, backgroundPath);

            using var serverFill = new SolidBrush(Color.FromArgb(238, 248, 255));
            using var serverPathTop = RoundedRectangle(7, 7, 17, 7, 2);
            using var serverPathBottom = RoundedRectangle(7, 17, 17, 7, 2);
            graphics.FillPath(serverFill, serverPathTop);
            graphics.FillPath(serverFill, serverPathBottom);

            using var ledBrush = new SolidBrush(Color.FromArgb(32, 65, 104));
            graphics.FillEllipse(ledBrush, 9, 9, 2, 2);
            graphics.FillEllipse(ledBrush, 9, 19, 2, 2);

            using var detailPen = new Pen(Color.FromArgb(75, 103, 137), 1.1f);
            graphics.DrawLine(detailPen, 13, 10, 21, 10);
            graphics.DrawLine(detailPen, 13, 20, 21, 20);

            using var statusFill = new SolidBrush(statusColour);
            using var statusOutline = new Pen(Color.FromArgb(255, 15, 28, 45), 1.5f);
            graphics.FillEllipse(statusFill, 19, 19, 10, 10);
            graphics.DrawEllipse(statusOutline, 19, 19, 10, 10);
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

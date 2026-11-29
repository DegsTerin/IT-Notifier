using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;
using WpfPixelFormats = System.Windows.Media.PixelFormats;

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
        using var bitmap = CreateBitmap(128, statusColour);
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

    /// <summary>
    /// Creates a high-resolution WPF image from the same drawing used by the
    /// window and tray icons, avoiding an enlarged 32-pixel HICON in the UI.
    /// </summary>
    public static BitmapSource CreateImageSource(Color statusColour)
    {
        const int size = 256;
        using var bitmap = CreateBitmap(size, statusColour);
        var rectangle = new Rectangle(0, 0, size, size);
        var bitmapData = bitmap.LockBits(
            rectangle,
            ImageLockMode.ReadOnly,
            PixelFormat.Format32bppArgb);

        try
        {
            var stride = Math.Abs(bitmapData.Stride);
            var pixels = new byte[stride * size];
            Marshal.Copy(bitmapData.Scan0, pixels, 0, pixels.Length);

            var source = BitmapSource.Create(
                size,
                size,
                96,
                96,
                WpfPixelFormats.Bgra32,
                null,
                pixels,
                stride);
            source.Freeze();
            return source;
        }
        finally
        {
            bitmap.UnlockBits(bitmapData);
        }
    }

    private static Bitmap CreateBitmap(int size, Color statusColour)
    {
        var bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.CompositingQuality = CompositingQuality.HighQuality;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.Clear(Color.Transparent);
            graphics.ScaleTransform(size / 128f, size / 128f);

            DrawServerRack(graphics);
            DrawNotificationBell(graphics, statusColour);
        }

        return bitmap;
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

        foreach (var y in new[] { 12f, 44f, 76f })
        {
            using var unit = RoundedRectangle(9, y, 75, 27, 5);
            graphics.DrawPath(rackPen, unit);

            graphics.FillEllipse(ledBrush, 18, y + 10, 6, 6);
            graphics.DrawLine(detailPen, 33, y + 9, 67, y + 9);
            graphics.DrawLine(detailPen, 33, y + 18, 59, y + 18);
        }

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
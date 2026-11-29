using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;
using WpfPixelFormats = System.Windows.Media.PixelFormats;

namespace InfraNotifier.Services;

/// <summary>
/// Single source of truth for the IT-Notifier mark. The blue server rack remains
/// constant; only the foreground bell changes with the overall infrastructure state.
/// WPF surfaces receive a 256px bitmap, while NotifyIcon receives a multi-size ICO.
/// </summary>
internal static class TrayIconFactory
{
    private static readonly int[] IconSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

    public static Color GetStatusColor(string status) =>
        status switch
        {
            "Healthy" => Color.FromArgb(32, 214, 91),
            "Warning" => Color.FromArgb(242, 163, 59),
            "Critical" => Color.FromArgb(239, 68, 68),
            _ => Color.FromArgb(148, 166, 178)
        };

    public static Icon Create(Color statusColour)
    {
        using var iconStream = CreateIconStream(statusColour);
        var requestedSize = System.Windows.Forms.SystemInformation.SmallIconSize;
        if (requestedSize.Width <= 0 || requestedSize.Height <= 0)
            requestedSize = new Size(16, 16);

        // Icon(Stream) chooses the smallest entry. Request the current Windows
        // small-icon metric so 125%/150% scaling does not enlarge a 16px frame.
        using var sourceIcon = new Icon(iconStream, requestedSize);
        return (Icon)sourceIcon.Clone();
    }

    /// <summary>
    /// Produces the same mark at 256px for the WPF header, health panel and taskbar.
    /// Keeping one frozen source prevents small, separately rasterised variants drifting.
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

    private static MemoryStream CreateIconStream(Color statusColour)
    {
        var frames = new List<(int Size, byte[] Png)>(IconSizes.Length);
        foreach (var size in IconSizes)
        {
            using var bitmap = CreateBitmap(size, statusColour);
            using var pngStream = new MemoryStream();
            bitmap.Save(pngStream, ImageFormat.Png);
            frames.Add((size, pngStream.ToArray()));
        }

        var output = new MemoryStream();
        using (var writer = new BinaryWriter(output, System.Text.Encoding.UTF8, leaveOpen: true))
        {
            // ICO header: reserved=0, type=1 (icon), image count.
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)frames.Count);

            var imageOffset = 6 + (16 * frames.Count);
            foreach (var frame in frames)
            {
                // A zero dimension in the directory represents 256 pixels.
                writer.Write((byte)(frame.Size == 256 ? 0 : frame.Size));
                writer.Write((byte)(frame.Size == 256 ? 0 : frame.Size));
                writer.Write((byte)0); // colour count: true-colour PNG
                writer.Write((byte)0); // reserved
                writer.Write((ushort)1); // planes
                writer.Write((ushort)32); // bits per pixel
                writer.Write((uint)frame.Png.Length);
                writer.Write((uint)imageOffset);
                imageOffset += frame.Png.Length;
            }

            foreach (var frame in frames)
                writer.Write(frame.Png);
        }

        output.Position = 0;
        return output;
    }

    private static Bitmap CreateBitmap(int size, Color statusColour)
    {
        var bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        try
        {
            using var graphics = Graphics.FromImage(bitmap);
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.CompositingQuality = CompositingQuality.HighQuality;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.Clear(Color.Transparent);

            var scale = size / 128f;
            graphics.ScaleTransform(scale, scale);

            DrawServerRack(graphics, scale);
            DrawNotificationBell(graphics, statusColour, scale);
            return bitmap;
        }
        catch
        {
            bitmap.Dispose();
            throw;
        }
    }

    private static void DrawServerRack(Graphics graphics, float scale)
    {
        var rackWidth = Math.Max(5.2f, 1.15f / scale);
        var detailWidth = Math.Max(3.0f, 0.72f / scale);
        var ledDiameter = Math.Max(2.0f, 1.1f / scale);

        using var rackPen = new Pen(Color.FromArgb(255, 92, 190, 235), rackWidth)
        {
            LineJoin = LineJoin.Round,
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var detailPen = new Pen(Color.FromArgb(255, 208, 229, 243), detailWidth)
        {
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var ledBrush = new SolidBrush(Color.FromArgb(255, 92, 190, 235));
        using var rack = new GraphicsPath();

        // Open-front server cabinet with a short angled top rail, matching the approved mark.
        rack.StartFigure();
        rack.AddLine(15, 111, 15, 22);
        rack.AddBezier(15, 22, 15, 16, 19, 14, 25, 14);
        rack.AddLine(25, 14, 58, 14);
        rack.AddLine(58, 14, 69, 25);
        rack.AddLine(69, 25, 69, 42);
        rack.AddLine(69, 42, 75, 48);
        rack.AddLine(75, 48, 75, 108);

        graphics.DrawPath(rackPen, rack);

        // Four rack shelves. The bell intentionally overlays the lower-right corner.
        foreach (var y in new[] { 40f, 64f, 88f, 111f })
            graphics.DrawLine(rackPen, 15, y, 73, y);

        // Compact service indicators remain visible at 16px and above.
        foreach (var y in new[] { 27f, 52f, 76f, 100f })
        {
            graphics.FillEllipse(ledBrush, 59, y - (ledDiameter / 2), ledDiameter, ledDiameter);
            graphics.DrawLine(detailPen, 25, y, 43, y);
        }
    }

    private static void DrawNotificationBell(Graphics graphics, Color statusColour, float scale)
    {
        using var bell = new GraphicsPath();
        bell.StartFigure();
        bell.AddBezier(68, 91, 69, 86, 71, 83, 71, 76);
        bell.AddLine(71, 76, 71, 69);
        bell.AddBezier(71, 69, 71, 57, 78, 49, 89, 45);
        bell.AddLine(89, 45, 89, 40);
        bell.AddBezier(89, 40, 89, 34, 93, 30, 98, 30);
        bell.AddBezier(98, 30, 103, 30, 107, 34, 107, 40);
        bell.AddLine(107, 40, 107, 45);
        bell.AddBezier(107, 45, 118, 49, 124, 58, 124, 70);
        bell.AddLine(124, 70, 124, 84);
        bell.AddBezier(124, 84, 124, 91, 127, 95, 128, 100);
        bell.AddLine(128, 100, 59, 100);
        bell.AddBezier(59, 100, 63, 96, 67, 93, 68, 91);
        bell.CloseFigure();

        var outerWidth = Math.Max(7.0f, 1.25f / scale);
        var innerWidth = Math.Max(3.2f, 0.62f / scale);
        var clapperSize = Math.Max(13f, 1.8f / scale);

        using var glowPen = new Pen(Color.FromArgb(42, statusColour), Math.Max(14f, 1.55f / scale))
        {
            LineJoin = LineJoin.Round
        };
        using var outerOutline = new Pen(Color.FromArgb(255, 245, 249, 252), outerWidth)
        {
            LineJoin = LineJoin.Round
        };
        using var innerOutline = new Pen(Color.FromArgb(255, 12, 36, 54), innerWidth)
        {
            LineJoin = LineJoin.Round
        };
        using var bellFill = new SolidBrush(statusColour);
        using var clapperFill = new SolidBrush(statusColour);
        using var clapperOutline = new Pen(Color.FromArgb(255, 12, 36, 54), innerWidth);

        graphics.DrawPath(glowPen, bell);
        graphics.DrawPath(outerOutline, bell);
        graphics.FillPath(bellFill, bell);
        graphics.DrawPath(innerOutline, bell);

        var clapperX = 95f - clapperSize / 2;
        graphics.FillEllipse(clapperFill, clapperX, 99, clapperSize, clapperSize);
        graphics.DrawEllipse(clapperOutline, clapperX, 99, clapperSize, clapperSize);
    }
}

using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;
using WpfPixelFormats = System.Windows.Media.PixelFormats;

namespace InfraNotifier.Services;

/// <summary>
/// Single source of truth for the IT-Notifier mark. The server rack remains
/// constant; only the foreground bell changes with the overall infrastructure state.
/// The geometry includes transparent separation so the mark remains legible at tray sizes.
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

        // Native-size ICO frames prevent Windows from stretching a 16px image
        // when the taskbar uses 125% or 150% scaling.
        using var sourceIcon = new Icon(iconStream, requestedSize);
        return (Icon)sourceIcon.Clone();
    }

    /// <summary>
    /// Produces the same vector mark at 256px for the WPF header, health panel and taskbar.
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
        var rackWidth = Math.Max(5f, 1.1f / scale);
        var detailWidth = Math.Max(3f, 0.72f / scale);
        var ledDiameter = Math.Max(4.4f, 0.55f / scale);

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

        // Each server is its own outlined module. The gaps between modules are
        // transparent, rather than being represented by a shared divider line.
        foreach (var bounds in new[]
        {
            new RectangleF(10.5f, 13.5f, 69f, 25f),
            new RectangleF(10.5f, 44.5f, 69f, 25f),
            new RectangleF(10.5f, 75.5f, 69f, 25f)
        })
        {
            using var module = CreateRoundedRectangle(bounds, 4.5f);
            graphics.DrawPath(rackPen, module);
        }

        // Keep internal details short and consistently aligned.
        foreach (var y in new[] { 26f, 57f, 88f })
        {
            graphics.DrawLine(detailPen, 21, y, 43, y);
            graphics.FillEllipse(
                ledBrush,
                65 - (ledDiameter / 2),
                y - (ledDiameter / 2),
                ledDiameter,
                ledDiameter);
        }
    }

    private static GraphicsPath CreateRoundedRectangle(RectangleF bounds, float radius)
    {
        var path = new GraphicsPath();
        var diameter = radius * 2;

        path.AddArc(bounds.X, bounds.Y, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Y, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();

        return path;
    }

    private static void DrawNotificationBell(Graphics graphics, Color statusColour, float scale)
    {
        using var bell = new GraphicsPath();
        bell.StartFigure();
        bell.AddBezier(70, 99, 74, 94, 76, 89, 76, 82);
        bell.AddLine(76, 82, 76, 75);
        bell.AddBezier(76, 75, 76, 65, 82, 59, 90, 56);
        bell.AddLine(90, 56, 90, 52);
        bell.AddBezier(90, 52, 90, 48, 93, 45, 97, 45);
        bell.AddBezier(97, 45, 101, 45, 104, 48, 104, 52);
        bell.AddLine(104, 52, 104, 56);
        bell.AddBezier(104, 56, 112, 59, 117, 65, 117, 75);
        bell.AddLine(117, 75, 117, 85);
        bell.AddBezier(117, 85, 117, 91, 119, 95, 122, 99);
        bell.AddLine(122, 99, 60, 99);
        bell.AddBezier(60, 99, 64, 98, 68, 98, 70, 99);
        bell.CloseFigure();

        // Clear a narrow moat around the bell. This creates a true transparent
        // contour that separates it from the rack without adding another colour.
        var previousCompositingMode = graphics.CompositingMode;
        try
        {
            graphics.CompositingMode = CompositingMode.SourceCopy;
            using var clearancePen = new Pen(
                Color.FromArgb(0, 0, 0, 0),
                Math.Max(8f, 0.9f / scale))
            {
                LineJoin = LineJoin.Round,
                StartCap = LineCap.Round,
                EndCap = LineCap.Round
            };
            graphics.DrawPath(clearancePen, bell);
        }
        finally
        {
            graphics.CompositingMode = previousCompositingMode;
        }

        var outlineWidth = Math.Max(2.2f, 0.34f / scale);
        var outlineColour = Darken(statusColour, 0.42f);
        var clapperSize = 10.4f;

        using var bellFill = new SolidBrush(statusColour);
        using var bellOutline = new Pen(outlineColour, outlineWidth)
        {
            LineJoin = LineJoin.Round,
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var clapperFill = new SolidBrush(statusColour);
        using var clapperOutline = new Pen(outlineColour, outlineWidth);

        // No glow: a clean filled silhouette with a subtle edge stays crisp at 16px.
        graphics.FillPath(bellFill, bell);
        graphics.DrawPath(bellOutline, bell);

        var clapperX = 91f - (clapperSize / 2);
        graphics.FillEllipse(clapperFill, clapperX, 104.5f - (clapperSize / 2), clapperSize, clapperSize);
        graphics.DrawEllipse(clapperOutline, clapperX, 104.5f - (clapperSize / 2), clapperSize, clapperSize);
    }

    private static Color Darken(Color colour, float factor) =>
        Color.FromArgb(
            255,
            (int)Math.Round(colour.R * factor),
            (int)Math.Round(colour.G * factor),
            (int)Math.Round(colour.B * factor));
}

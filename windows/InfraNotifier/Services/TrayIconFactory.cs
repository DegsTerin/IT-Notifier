using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Windows.Media.Imaging;
using WpfPixelFormats = System.Windows.Media.PixelFormats;

namespace InfraNotifier.Services;

/// <summary>
/// Single source of truth for the IT-Notifier mark. The rack fills most of the
/// canvas and the status-coloured bell is rendered in front, separated by transparency.
/// Geometry, transparent status pictograms and line widths are tuned for small ICO frames.
/// </summary>
internal static class TrayIconFactory
{
    private static readonly int[] IconSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
    private static readonly Color RackColour = Color.FromArgb(255, 11, 127, 167);

    public static Color GetStatusColor(string status) =>
        status switch
        {
            // Balanced tones remain distinguishable on light and dark taskbars.
            "Healthy" => Color.FromArgb(255, 24, 138, 75),  // #188A4B
            "Warning" => Color.FromArgb(255, 255, 212, 0),  // #FFD400, clear signal yellow
            "Critical" => Color.FromArgb(255, 209, 58, 58), // #D13A3A
            _ => Color.FromArgb(255, 108, 124, 135)         // #6C7C87
        };

    public static Icon Create(Color statusColour)
    {
        using var iconStream = CreateIconStream(statusColour);
        var requestedSize = System.Windows.Forms.SystemInformation.SmallIconSize;
        if (requestedSize.Width <= 0 || requestedSize.Height <= 0)
            requestedSize = new Size(16, 16);

        // Use a native-size ICO frame instead of enlarging a 16px image at higher DPI.
        using var sourceIcon = new Icon(iconStream, requestedSize);
        return (Icon)sourceIcon.Clone();
    }

    /// <summary>
    /// Produces the same mark at 256px for the WPF header, health panel and taskbar.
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
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)frames.Count);

            var imageOffset = 6 + (16 * frames.Count);
            foreach (var frame in frames)
            {
                writer.Write((byte)(frame.Size == 256 ? 0 : frame.Size));
                writer.Write((byte)(frame.Size == 256 ? 0 : frame.Size));
                writer.Write((byte)0);
                writer.Write((byte)0);
                writer.Write((ushort)1);
                writer.Write((ushort)32);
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

            // Draw order is intentional: the bell sits above the server rack.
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
        // Keep tray strokes near one device pixel while allowing larger versions to scale naturally.
        var rackWidth = Math.Max(5.2f, 0.95f / scale);
        var detailWidth = Math.Max(3f, 0.65f / scale);
        var ledDiameter = Math.Max(4f, 0.75f / scale);

        using var rackPen = new Pen(RackColour, rackWidth)
        {
            LineJoin = LineJoin.Round,
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var detailPen = new Pen(RackColour, detailWidth)
        {
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var ledBrush = new SolidBrush(RackColour);

        // The three large modules fill most of the canvas. Their wider
        // transparent gaps remain visible after rasterisation at 16px.
        foreach (var bounds in new[]
        {
            new RectangleF(8.5f, 8f, 111f, 24f),
            new RectangleF(8.5f, 50f, 111f, 24f),
            new RectangleF(8.5f, 92f, 111f, 24f)
        })
        {
            using var module = CreateRoundedRectangle(bounds, 4.8f);
            graphics.DrawPath(rackPen, module);
        }

        foreach (var y in new[] { 20f, 62f, 104f })
        {
            graphics.DrawLine(detailPen, 22f, y, 50f, y);
            graphics.FillEllipse(
                ledBrush,
                105f - (ledDiameter / 2),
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
        bell.AddBezier(46, 105, 50, 101, 53, 96, 53, 88);
        bell.AddLine(53, 88, 53, 76);
        bell.AddBezier(53, 76, 53, 62, 61, 53, 74, 49);
        bell.AddLine(74, 49, 74, 43);
        bell.AddBezier(74, 43, 74, 37, 78, 33, 84, 33);
        bell.AddBezier(84, 33, 90, 33, 94, 37, 94, 43);
        bell.AddLine(94, 43, 94, 49);
        bell.AddBezier(94, 49, 107, 53, 114, 62, 114, 76);
        bell.AddLine(114, 76, 114, 88);
        bell.AddBezier(114, 88, 114, 96, 117, 101, 119, 105);
        bell.AddLine(119, 105, 42, 105);
        bell.AddBezier(42, 105, 43, 103, 45, 104, 46, 105);
        bell.CloseFigure();

        const float clapperSize = 11.4f;
        const float clapperCentreX = 80.5f;
        const float clapperCentreY = 113f;
        var clapperBounds = new RectangleF(
            clapperCentreX - (clapperSize / 2),
            clapperCentreY - (clapperSize / 2),
            clapperSize,
            clapperSize);

        // Reduce the current bell by a further 20% (0.82 x 0.80)
        // and place it in the lower-right quadrant. The rack stays full-size.
        const float bellScale = 0.656f;
        const float bellPivotX = 80f;
        const float bellPivotY = 76f;
        const float bellOffsetX = 8f;
        const float bellOffsetY = 8f;
        using var placementMatrix = new Matrix(
            bellScale,
            0,
            0,
            bellScale,
            bellPivotX * (1 - bellScale) + bellOffsetX,
            bellPivotY * (1 - bellScale) + bellOffsetY);
        bell.Transform(placementMatrix);

        using var clapper = new GraphicsPath();
        clapper.AddEllipse(clapperBounds);
        clapper.Transform(placementMatrix);

        // The transparent moat follows the reduced bell and clapper.
        // The underlying light or dark surface remains visible through it.
        var previousCompositingMode = graphics.CompositingMode;
        try
        {
            graphics.CompositingMode = CompositingMode.SourceCopy;
            using var clearancePen = new Pen(
                Color.FromArgb(0, 0, 0, 0),
                Math.Max(12f, 2f / scale))
            {
                LineJoin = LineJoin.Round,
                StartCap = LineCap.Round,
                EndCap = LineCap.Round
            };
            graphics.DrawPath(clearancePen, bell);
            graphics.DrawPath(clearancePen, clapper);
        }
        finally
        {
            graphics.CompositingMode = previousCompositingMode;
        }

        var outlineWidth = Math.Max(2.4f, 0.62f / scale);
        var outlineColour = Darken(statusColour, 0.65f);
        var clapperOutlineWidth = Math.Max(2.2f, 0.5f / scale);

        using var bellFill = new SolidBrush(statusColour);
        using var bellOutline = new Pen(outlineColour, outlineWidth)
        {
            LineJoin = LineJoin.Round,
            StartCap = LineCap.Round,
            EndCap = LineCap.Round
        };
        using var clapperFill = new SolidBrush(statusColour);
        using var clapperOutline = new Pen(outlineColour, clapperOutlineWidth);

        graphics.FillPath(bellFill, bell);
        graphics.DrawPath(bellOutline, bell);
        graphics.FillPath(clapperFill, clapper);
        graphics.DrawPath(clapperOutline, clapper);

        // Carve the status pictogram out of the filled bell. The transparent
        // pixels reveal the actual surface behind the icon, not the rack.
        using var statusGlyph = CreateStatusGlyph(statusColour);
        if (statusGlyph is not null)
        {
            statusGlyph.Transform(placementMatrix);

            var previousMode = graphics.CompositingMode;
            try
            {
                graphics.CompositingMode = CompositingMode.SourceCopy;
                using var glyphCutout = new Pen(
                    Color.FromArgb(0, 0, 0, 0),
                    Math.Max(2.8f, 1.1f / scale))
                {
                    StartCap = LineCap.Round,
                    EndCap = LineCap.Round,
                    LineJoin = LineJoin.Round
                };
                graphics.DrawPath(glyphCutout, statusGlyph);

                // The exclamation dot is a filled transparent cut-out, not a hollow ring.
                if (statusColour.ToArgb() == GetStatusColor("Warning").ToArgb())
                {
                    using var warningDot = new GraphicsPath();
                    warningDot.AddEllipse(77.5f, 84f, 7f, 7f);
                    warningDot.Transform(placementMatrix);

                    using var transparentBrush = new SolidBrush(Color.FromArgb(0, 0, 0, 0));
                    graphics.FillPath(transparentBrush, warningDot);
                }
            }
            finally
            {
                graphics.CompositingMode = previousMode;
            }
        }
    }

    private static GraphicsPath? CreateStatusGlyph(Color statusColour)
    {
        var glyph = new GraphicsPath();

        if (statusColour.ToArgb() == GetStatusColor("Healthy").ToArgb())
        {
            // Healthy: a compact check mark.
            glyph.AddLine(67, 76, 77, 86);
            glyph.AddLine(77, 86, 97, 64);
            return glyph;
        }

        if (statusColour.ToArgb() == GetStatusColor("Warning").ToArgb())
        {
            // Warning: an exclamation mark with a separate dot.
            glyph.AddLine(81, 65, 81, 79);
            glyph.AddEllipse(77.5f, 84f, 7f, 7f);
            return glyph;
        }

        if (statusColour.ToArgb() == GetStatusColor("Critical").ToArgb())
        {
            // Critical: a clearly recognisable cross.
            glyph.AddLine(72, 67, 90, 85);
            glyph.StartFigure();
            glyph.AddLine(90, 67, 72, 85);
            return glyph;
        }

        if (statusColour.ToArgb() == GetStatusColor("Unknown").ToArgb())
        {
            // Unknown: a simple horizontal dash, cut out to transparency.
            glyph.AddLine(71, 76, 91, 76);
            return glyph;
        }

        glyph.Dispose();
        return null;
    }

    private static Color Darken(Color colour, float factor) =>
        Color.FromArgb(
            255,
            (int)Math.Round(colour.R * factor),
            (int)Math.Round(colour.G * factor),
            (int)Math.Round(colour.B * factor));
}

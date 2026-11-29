using System.Drawing;
using System.Runtime.InteropServices;

namespace InfraNotifier.Services;

internal static class TrayIconFactory
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr handle);

    public static Icon Create(Color colour)
    {
        using var bitmap = new Bitmap(32, 32);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.Clear(Color.Transparent);
            graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;

            using var outline = new Pen(Color.FromArgb(220, 35, 35, 35), 2);
            using var fill = new SolidBrush(colour);
            graphics.FillEllipse(fill, 4, 4, 24, 24);
            graphics.DrawEllipse(outline, 4, 4, 24, 24);
        }

        var handle = bitmap.GetHicon();
        try
        {
            var icon = Icon.FromHandle(handle);
            return (Icon)icon.Clone();
        }
        finally
        {
            DestroyIcon(handle);
        }
    }
}

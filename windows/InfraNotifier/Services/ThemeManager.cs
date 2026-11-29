using System.IO;
using System.Text.Json;
using Microsoft.Win32;
using System.Windows;

namespace InfraNotifier.Services;

internal static class ThemeManager
{
    private const string ThemeRegistryPath =
        @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
    private static readonly string SettingsPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Infra-Notifier",
        "preferences.json");

    private static bool _initialised;

    public static string Preference { get; private set; } = "System";

    public static void Initialise()
    {
        if (_initialised)
            return;

        try
        {
            if (File.Exists(SettingsPath))
            {
                using var document = JsonDocument.Parse(File.ReadAllText(SettingsPath));
                if (document.RootElement.TryGetProperty("Theme", out var themeElement) &&
                    themeElement.ValueKind == JsonValueKind.String)
                {
                    var saved = themeElement.GetString();
                    if (IsValidPreference(saved))
                        Preference = saved!;
                }
            }
        }
        catch (Exception)
        {
            Preference = "System";
        }

        SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
        _initialised = true;
        Apply();
    }

    public static void SetPreference(string preference)
    {
        if (!IsValidPreference(preference))
            throw new ArgumentException("Theme must be System, Light or Dark.", nameof(preference));

        Preference = preference;

        try
        {
            var directory = Path.GetDirectoryName(SettingsPath)!;
            Directory.CreateDirectory(directory);
            var temporaryPath = SettingsPath + ".tmp";
            File.WriteAllText(
                temporaryPath,
                JsonSerializer.Serialize(new { Theme = Preference }, new JsonSerializerOptions
                {
                    WriteIndented = true
                }));
            File.Move(temporaryPath, SettingsPath, overwrite: true);
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine("Could not save theme preference: " + ex.Message);
        }

        Apply();
    }

    private static bool IsValidPreference(string? value) =>
        value is "System" or "Light" or "Dark";

    private static bool IsWindowsUsingLightApps()
    {
        try
        {
            return Registry.GetValue(ThemeRegistryPath, "AppsUseLightTheme", 1) is not int value ||
                   value != 0;
        }
        catch (Exception)
        {
            return true;
        }
    }

    private static void OnUserPreferenceChanged(object? sender, UserPreferenceChangedEventArgs e)
    {
        if (Preference == "System")
            Apply();
    }

    private static void Apply()
    {
        var application = System.Windows.Application.Current;
        if (application is null)
            return;

        void ApplyOnUiThread()
        {
            var isDark = Preference == "Dark" ||
                         (Preference == "System" && !IsWindowsUsingLightApps());
            var source = isDark ? "Themes/Dark.xaml" : "Themes/Light.xaml";

            var dictionaries = application.Resources.MergedDictionaries;
            var existing = dictionaries.FirstOrDefault(dictionary =>
                dictionary.Contains("WindowBackgroundBrush"));

            if (existing is not null &&
                string.Equals(existing.Source?.OriginalString, source, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            if (existing is not null)
            {
                existing.Source = new Uri(source, UriKind.Relative);
            }
            else
            {
                dictionaries.Insert(0, new ResourceDictionary
                {
                    Source = new Uri(source, UriKind.Relative)
                });
            }
        }

        if (application.Dispatcher.CheckAccess())
            ApplyOnUiThread();
        else
            application.Dispatcher.BeginInvoke((Action)ApplyOnUiThread);
    }

    public static void Dispose()
    {
        if (!_initialised)
            return;

        SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
        _initialised = false;
    }
}

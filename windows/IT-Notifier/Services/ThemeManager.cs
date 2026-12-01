using System.IO;
using System.Text.Json;
using Microsoft.Win32;
using System.Windows;

namespace ITNotifier.Services;

internal static class ThemeManager
{
    private const int SettingsSchemaVersion = 3;
    private const string ThemeRegistryPath =
        @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
    private static readonly string LocalAppData =
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    private static readonly string SettingsDirectory = Path.Combine(LocalAppData, "IT-Notifier");
    private static readonly string SettingsPath = Path.Combine(SettingsDirectory, "preferences.json");
    private static readonly string LegacySettingsPath = Path.Combine(
        LocalAppData,
        "Infra-Notifier",
        "preferences.json");

    private static bool _initialised;

    public static string Preference { get; private set; } = "System";
    public static bool IsDark { get; private set; }
    public static event EventHandler? ThemeChanged;

    public static void Initialise()
    {
        if (_initialised)
            return;

        try
        {
            if (!File.Exists(SettingsPath) && File.Exists(LegacySettingsPath))
            {
                Directory.CreateDirectory(SettingsDirectory);
                File.Copy(LegacySettingsPath, SettingsPath, overwrite: false);
            }

            if (File.Exists(SettingsPath))
            {
                using var document = JsonDocument.Parse(File.ReadAllText(SettingsPath));
                var root = document.RootElement;
                var hasCurrentSchema =
                    root.TryGetProperty("Version", out var versionElement) &&
                    versionElement.ValueKind == JsonValueKind.Number &&
                    versionElement.GetInt32() == SettingsSchemaVersion;

                if (hasCurrentSchema &&
                    root.TryGetProperty("Theme", out var themeElement) &&
                    themeElement.ValueKind == JsonValueKind.String)
                {
                    var saved = themeElement.GetString();
                    if (IsValidPreference(saved))
                        Preference = saved!;
                }
                else
                {
                    // Older builds persisted "Light" as the initial preference.
                    // Migrate that legacy value to the requested Windows-following default once.
                    Preference = "System";
                    SavePreference();
                }
            }
        }
        catch (Exception ex)
        {
            Preference = "System";
            System.Diagnostics.Debug.WriteLine("Could not read theme preference: " + ex.Message);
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
        SavePreference();
        Apply();
    }

    private static void SavePreference()
    {
        try
        {
            var directory = Path.GetDirectoryName(SettingsPath)!;
            Directory.CreateDirectory(directory);
            var temporaryPath = SettingsPath + ".tmp";
            File.WriteAllText(
                temporaryPath,
                JsonSerializer.Serialize(new
                {
                    Version = SettingsSchemaVersion,
                    Theme = Preference
                }, new JsonSerializerOptions
                {
                    WriteIndented = true
                }));
            File.Move(temporaryPath, SettingsPath, overwrite: true);
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine("Could not save theme preference: " + ex.Message);
        }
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
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine("Could not read Windows app theme: " + ex.Message);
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
            var themeChanged = IsDark != isDark;
            IsDark = isDark;

            var dictionaries = application.Resources.MergedDictionaries;

            // Both current theme dictionaries define ColourCanvasBrush. The old
            // WindowBackgroundBrush lookup never matched, leaving Light.xaml in
            // the collection and allowing it to override the newly inserted theme.
            var existing = dictionaries.FirstOrDefault(dictionary =>
                dictionary.Contains("ColourCanvasBrush"));

            if (existing is not null)
            {
                if (!string.Equals(existing.Source?.OriginalString, source, StringComparison.OrdinalIgnoreCase))
                    existing.Source = new Uri(source, UriKind.Relative);

                if (themeChanged)
                    ThemeChanged?.Invoke(null, EventArgs.Empty);
                return;
            }

            dictionaries.Add(new ResourceDictionary
            {
                Source = new Uri(source, UriKind.Relative)
            });

            if (themeChanged)
                ThemeChanged?.Invoke(null, EventArgs.Empty);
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

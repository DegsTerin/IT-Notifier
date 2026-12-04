using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace ITNotifier.Services;

/// <summary>
/// Creates a Start-menu shortcut carrying the AppUserModelID and toast activator
/// metadata required by Windows Shell for unpackaged desktop app notifications.
/// </summary>
internal static class NotificationShortcutRegistrar
{
    private const string AppUserModelIdRoot = @"Software\Classes\AppUserModelId";
    private const string ClsidRoot = @"Software\Classes\CLSID";
    private const string ProgramsFolder = @"Microsoft\Windows\Start Menu\Programs";
    private static readonly Guid AppUserModelIdKey = new("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
    private static readonly Guid ShellLinkClassId = new("00021401-0000-0000-C000-000000000046");

    public static void EnsureShortcut(string executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath) || !File.Exists(executablePath))
            throw new FileNotFoundException("IT-Notifier executable was not found.", executablePath);

        var registration = FindRegistration(executablePath);
        if (registration is null)
            throw new InvalidOperationException("Windows App SDK did not create an unpackaged notification activator registration.");

        SetCurrentProcessExplicitAppUserModelID(registration.Value.AppUserModelId);

        var programs = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            ProgramsFolder);
        Directory.CreateDirectory(programs);

        var shortcutPath = Path.Combine(programs, "IT-Notifier.lnk");
        CreateShortcut(
            shortcutPath,
            executablePath,
            registration.Value.AppUserModelId,
            registration.Value.ActivatorId);
    }

    private static (string AppUserModelId, Guid ActivatorId)? FindRegistration(string executablePath)
    {
        using var appIds = Registry.CurrentUser.OpenSubKey(AppUserModelIdRoot);
        if (appIds is null)
            return null;

        foreach (var appId in appIds.GetSubKeyNames())
        {
            using var appKey = appIds.OpenSubKey(appId);
            var activatorText = appKey?.GetValue("CustomActivator") as string;
            if (!Guid.TryParse(activatorText, out var activatorId))
                continue;

            using var clsidKey = Registry.CurrentUser.OpenSubKey(
                $@"{ClsidRoot}\{{{activatorId}}}\LocalServer32");
            var command = clsidKey?.GetValue(null) as string;
            if (string.IsNullOrWhiteSpace(command))
                continue;

            var registeredExecutable = ExtractExecutablePath(command);
            if (string.Equals(
                Path.GetFullPath(registeredExecutable),
                Path.GetFullPath(executablePath),
                StringComparison.OrdinalIgnoreCase))
            {
                return (appId, activatorId);
            }
        }

        return null;
    }

    private static string ExtractExecutablePath(string command)
    {
        command = Environment.ExpandEnvironmentVariables(command.Trim());
        if (command.StartsWith('"'))
        {
            var endQuote = command.IndexOf('"', 1);
            return endQuote > 1 ? command[1..endQuote] : command.Trim('"');
        }

        var executableExtension = command.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
        return executableExtension >= 0
            ? command[..(executableExtension + 4)]
            : command;
    }

    private static void CreateShortcut(
        string shortcutPath,
        string executablePath,
        string appUserModelId,
        Guid activatorId)
    {
        var shellLink = (IShellLinkW)new ShellLinkComObject();
        try
        {
            shellLink.SetPath(executablePath);
            shellLink.SetWorkingDirectory(Path.GetDirectoryName(executablePath) ?? AppContext.BaseDirectory);
            shellLink.SetDescription("IT-Notifier infrastructure monitoring");

            var propertyStore = (IPropertyStore)shellLink;
            SetStringProperty(propertyStore, new PropertyKey(AppUserModelIdKey, 5), appUserModelId);
            SetGuidProperty(propertyStore, new PropertyKey(AppUserModelIdKey, 26), activatorId);
            Marshal.ThrowExceptionForHR(propertyStore.Commit());

            ((IPersistFile)shellLink).Save(shortcutPath, true);
        }
        finally
        {
            Marshal.FinalReleaseComObject(shellLink);
        }
    }

    private static void SetStringProperty(IPropertyStore store, PropertyKey key, string value)
    {
        var variant = PropVariant.FromString(value);
        try { Marshal.ThrowExceptionForHR(store.SetValue(ref key, ref variant)); }
        finally { variant.Clear(); }
    }

    private static void SetGuidProperty(IPropertyStore store, PropertyKey key, Guid value)
    {
        var variant = PropVariant.FromGuid(value);
        try { Marshal.ThrowExceptionForHR(store.SetValue(ref key, ref variant)); }
        finally { variant.Clear(); }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLinkComObject { }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW
    {
        void GetPath();
        void GetIDList();
        void SetIDList();
        void GetDescription();
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string description);
        void GetWorkingDirectory();
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string directory);
        void GetArguments();
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string arguments);
        void GetHotkey();
        void SetHotkey(short hotkey);
        void GetShowCmd();
        void SetShowCmd(int showCommand);
        void GetIconLocation();
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string iconPath, int iconIndex);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    [ComImport, Guid("0000010B-0000-0000-C000-000000000046"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPersistFile
    {
        void GetClassID(out Guid classId);
        void IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string fileName, uint mode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string fileName, bool remember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string fileName);
        void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string fileName);
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),
     InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        int SetValue(ref PropertyKey key, ref PropVariant value);
        int Commit();
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PropertyKey(Guid formatId, uint propertyId)
    {
        public Guid FormatId = formatId;
        public uint PropertyId = propertyId;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PropVariant
    {
        [FieldOffset(0)] private ushort _type;
        [FieldOffset(8)] private IntPtr _pointer;

        public static PropVariant FromString(string value) => new()
        {
            _type = 31, // VT_LPWSTR
            _pointer = Marshal.StringToCoTaskMemUni(value)
        };

        public static PropVariant FromGuid(Guid value)
        {
            var pointer = Marshal.AllocCoTaskMem(Marshal.SizeOf<Guid>());
            Marshal.StructureToPtr(value, pointer, false);
            return new PropVariant { _type = 72, _pointer = pointer }; // VT_CLSID
        }

        public void Clear()
        {
            PropVariantClear(ref this);
            _pointer = IntPtr.Zero;
            _type = 0;
        }

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PropVariant variant);
    }
}
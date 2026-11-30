using System.Runtime.InteropServices;

namespace ITNotifier.Services;

internal static class WindowsCredentialReader
{
    private const uint GenericCredential = 1;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct NativeCredential
    {
        public uint Flags;
        public uint Type;
        public IntPtr TargetName;
        public IntPtr Comment;
        public long LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public IntPtr TargetAlias;
        public IntPtr UserName;
    }

    [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CredRead(
        string target,
        uint type,
        uint flags,
        out IntPtr credential);

    [DllImport("Advapi32.dll", SetLastError = false)]
    private static extern void CredFree(IntPtr credential);

    public static string? Read(string target)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows Credential Manager is only available on Windows.");

        var credential = ReadCredential(target);
        if (!string.IsNullOrWhiteSpace(credential))
            return credential;

        // Keep existing installations working after the product credential target was renamed.
        if (string.Equals(target, "IT-Notifier/Grafana", StringComparison.OrdinalIgnoreCase))
            return ReadCredential("InfraNotifier/Grafana");

        return null;
    }

    private static string? ReadCredential(string target)
    {
        if (!CredRead(target, GenericCredential, 0, out var credentialPointer))
            return null;

        try
        {
            var credential = Marshal.PtrToStructure<NativeCredential>(credentialPointer);
            if (credential.CredentialBlob == IntPtr.Zero || credential.CredentialBlobSize == 0)
                return null;

            var characterCount = checked((int)credential.CredentialBlobSize / sizeof(char));
            return Marshal.PtrToStringUni(credential.CredentialBlob, characterCount)?.TrimEnd('\\0');
        }
        finally
        {
            CredFree(credentialPointer);
        }
    }
}

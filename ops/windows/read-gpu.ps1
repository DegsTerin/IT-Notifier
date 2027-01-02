# Read-only diagnostic. Match performance-counter LUIDs to DXGI on each run.
# No process, device serial, adapter LUID or machine identifier leaves the host.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class NotifierGraphics {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct Description {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string Name;
        public uint Vendor, Device, Subsystem, Revision;
        public UIntPtr DedicatedVideo, DedicatedSystem, Shared;
        public uint Low, High, Flags;
    }

    // Methods preceding the two queries reserve their COM vtable slots.
    [ComImport, Guid("770aae78-f26f-4dba-a829-253c83d1b387"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Factory {
        void SetPrivateData(); void SetPrivateDataInterface(); void GetPrivateData(); void GetParent();
        void EnumAdapters(); void MakeWindowAssociation(); void GetWindowAssociation();
        void CreateSwapChain(); void CreateSoftwareAdapter();
        [PreserveSig] int EnumAdapters1(uint index, out Adapter adapter);
    }

    [ComImport, Guid("29038f61-3839-4626-91fd-086879011a05"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Adapter {
        void SetPrivateData(); void SetPrivateDataInterface(); void GetPrivateData(); void GetParent();
        void EnumOutputs(); void GetDesc(); void CheckInterfaceSupport();
        void GetDesc1(out Description desc);
    }

    [DllImport("dxgi.dll", ExactSpelling=true)]
    private static extern int CreateDXGIFactory1(ref Guid iid, out Factory factory);

    public static IEnumerable<Description> Read() {
        var iid = typeof(Factory).GUID;
        Factory factory;
        Marshal.ThrowExceptionForHR(CreateDXGIFactory1(ref iid, out factory));
        try {
            for (uint n=0; n<32; n++) {
                Adapter adapter;
                int hr = factory.EnumAdapters1(n, out adapter);
                if (hr == unchecked((int)0x887A0002)) yield break;
                Marshal.ThrowExceptionForHR(hr);
                Description d;
                try { adapter.GetDesc1(out d); }
                finally { Marshal.ReleaseComObject(adapter); }
                if ((d.Flags & 2) == 0) yield return d;
            }
        } finally { Marshal.ReleaseComObject(factory); }
    }
}
'@

function Read-EngineSample {
    $sample = @{}
    foreach ($row in Get-CimInstance -ClassName Win32_PerfRawData_GPUPerformanceCounters_GPUEngine) {
        if ($sample.ContainsKey($row.Name)) { throw 'Ambiguous GPU counter' }
        $sample[$row.Name] = $row
    }
    return $sample
}

$before = Read-EngineSample
Start-Sleep -Milliseconds 1100
$after = Read-EngineSample
$memory = Get-CimInstance -ClassName Win32_PerfRawData_GPUPerformanceCounters_GPUAdapterMemory
$results = foreach ($adapter in [NotifierGraphics]::Read()) {
    $prefix = 'luid_0x{0:X8}_0x{1:X8}_phys_' -f $adapter.High,$adapter.Low
    $adapters = @($memory | Where-Object { $_.Name.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) })
    $usage = $null
    $dedicated = $null
    $shared = $null
    if ($adapters.Count -eq 1) {
        $matched = $adapters[0]
        $dedicated = $matched.DedicatedUsage
        $shared = $matched.SharedUsage
        $pattern = '^pid_([0-9]+)_' + [regex]::Escape($matched.Name) + '_eng_([0-9]+)_engtype_'
        $engines = @{}
        $seen = @{}
        $valid = $true
        # A counter appearing or disappearing mid-sample makes the engine
        # total incomplete. Do not turn lost activity into a recovery.
        foreach ($name in $before.Keys) {
            if ($name -match $pattern -and !$after.ContainsKey($name)) { $valid = $false; break }
        }
        foreach ($name in $after.Keys) {
            if ($name -notmatch $pattern) { continue }
            $engine = $Matches[2]
            $pair = $engine + '/' + $Matches[1]
            if ($seen.ContainsKey($pair)) { $valid = $false; break }
            $seen[$pair] = $true
            $a = $before[$name]
            $b = $after[$name]
            if (!$a -or $null -eq $a.RunningTime -or $null -eq $b.RunningTime) { $valid = $false; break }
            $elapsed = [decimal]$b.Timestamp_Sys100NS - [decimal]$a.Timestamp_Sys100NS
            $delta = [decimal]$b.RunningTime - [decimal]$a.RunningTime
            if ($elapsed -le 0 -or $elapsed -gt 50000000 -or $delta -lt 0 -or $delta -gt $elapsed) { $valid = $false; break }
            $engines[$engine] = [double]$engines[$engine] + [double]($delta / $elapsed)
        }
        if ($valid -and $engines.Count) {
            $peak = ($engines.Values | Measure-Object -Maximum).Maximum
            if ($peak -le 1) { $usage = [math]::Round(100 * $peak, 3) }
        }
    }
    [pscustomobject]@{
        model = '{0:X4}:{1:X4}' -f $adapter.Vendor,$adapter.Device
        usage = $usage
        dedicatedUsed = $dedicated
        dedicatedTotal = $adapter.DedicatedVideo.ToUInt64()
        sharedUsed = $shared
    }
}
[pscustomobject]@{
    observedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    adapters = @($results)
} | ConvertTo-Json -Depth 3 -Compress

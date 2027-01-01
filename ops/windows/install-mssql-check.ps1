#Requires -RunAsAdministrator
# Install only on the reviewed default instance with the existing exporter configuration.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:ProgramFiles 'windows_exporter'
$config = Join-Path $root 'config.yaml'
$inputs = Join-Path $root 'textfile_inputs'
$script = Join-Path $root 'it-notifier-check-mssql.ps1'
$task = 'IT-Notifier SQL Server connectivity'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$original = [IO.File]::ReadAllText($config)
$before = 'enabled: "[defaults],mssql"'
$after = 'enabled: "[defaults],mssql,textfile"'
if ($original -notmatch '^collectors:\s+enabled: "\[defaults\],mssql(,textfile)?"\s*$' -or
    (Get-ChildItem -Force $inputs | Where-Object Name -ne 'it-notifier-mssql.prom') -or
    (Get-Item $inputs).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
    throw 'Unexpected exporter configuration or input directory. Review before installing.'
}

$executable = Join-Path $PSHOME 'powershell.exe'
$action = New-ScheduledTaskAction -Execute $executable -Argument ('-NoProfile -NonInteractive -File "' + $script + '"')
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType S4U -RunLevel Limited
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 55)
$acl = Get-Acl $inputs
$rule = [Security.AccessControl.FileSystemAccessRule]::new($identity.User, 'Modify', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.SetAccessRule($rule)
Set-Acl -Path $inputs -AclObject $acl
if ($PSScriptRoot -ne $root) { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'check-mssql.ps1') -Destination $script -Force }
Register-ScheduledTask -TaskName $task -Action $action -Principal $principal -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $task
if ($original.Contains($before)) {
    Copy-Item -LiteralPath $config -Destination "$config.before-it-notifier-textfile" -ErrorAction Stop
    try {
        [IO.File]::WriteAllText($config, $original.Replace($before, $after))
        Restart-Service -Name windows_exporter -ErrorAction Stop
    } catch {
        [IO.File]::WriteAllText($config, $original)
        Restart-Service -Name windows_exporter
        throw
    }
}

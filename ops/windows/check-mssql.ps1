# Run under the approved Windows identity. Shared memory restricts the check to this host.
[CmdletBinding()]
param([switch]$Once)
$ErrorActionPreference = 'Stop'
$output = Join-Path $env:ProgramFiles 'windows_exporter\textfile_inputs\it-notifier-mssql.prom'

function Write-ConnectivityCheck {
    $connection = [System.Data.SqlClient.SqlConnection]::new(
        'Data Source=lpc:.;Initial Catalog=master;Integrated Security=SSPI;Connect Timeout=3;Pooling=False;Application Name=IT-Notifier')
    try {
        $connection.Open()
        $command = $connection.CreateCommand()
        $command.CommandTimeout = 3
        $command.CommandText = 'SELECT 1'
        if ($command.ExecuteScalar() -ne 1) { throw 'Unexpected query result.' }
        $up = 1
    } catch {
        $failure = $_.Exception.GetBaseException()
        # A rejected login, a timeout or a probe fault cannot establish an outage.
        if ($failure -isnot [System.Data.SqlClient.SqlException] -or
            (Get-Service -Name MSSQLSERVER).Status -ne 'Stopped') {
            throw 'SQL Server connectivity check inconclusive.'
        }
        $up = 0
    } finally {
        $connection.Dispose()
    }

    $at = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $lines = @(
        '# TYPE it_notifier_mssql_up gauge'
        "it_notifier_mssql_up $up"
        '# TYPE it_notifier_mssql_check_timestamp_seconds gauge'
        "it_notifier_mssql_check_timestamp_seconds $at"
        ''
    )
    # The exporter must never see a partial result or a new timestamp on an old result.
    $temp = "$output.$([guid]::NewGuid()).tmp"
    try {
        [IO.File]::WriteAllText($temp, ($lines -join "`n"), [Text.Encoding]::ASCII)
        if ([IO.File]::Exists($output)) {
            [IO.File]::Replace($temp, $output, [System.Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temp, $output)
        }
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

Write-ConnectivityCheck
if (!$Once) {
    Start-Sleep -Seconds 30
    Write-ConnectivityCheck
}

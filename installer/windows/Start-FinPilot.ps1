param(
    [ValidateRange(1024, 65535)][int]$Port = 4180,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$installRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$data = Join-Path $installRoot 'data'
New-Item -ItemType Directory -Path $data -Force | Out-Null
$url = "http://127.0.0.1:$Port/"
$runningInfo = Join-Path $data "server-$Port.json"
$errorLog = Join-Path $data "server-$Port-error.log"

function Test-FinPilot {
    try {
        $dashboard = Invoke-RestMethod -Uri ($url + 'api/dashboard') -TimeoutSec 1
        return $dashboard.company.id -eq 'co_furniture' -and $dashboard.accountId -eq 'acc_main'
    } catch { return $false }
}

$mutex = New-Object System.Threading.Mutex($false, "Local\FinPilot-$Port")
$locked = $false
try {
    try {
        $locked = $mutex.WaitOne(15000)
    } catch [System.Threading.AbandonedMutexException] {
        $locked = $true
    }
    if (-not $locked) { throw 'FinPilot is still starting. Try again in a moment.' }

    $alreadyRunning = $false
    if (Test-Path -LiteralPath $runningInfo -PathType Leaf) {
        try {
            $previous = Get-Content -LiteralPath $runningInfo -Raw | ConvertFrom-Json
            $oldProcess = Get-Process -Id $previous.ProcessId -ErrorAction Stop
            $alreadyRunning = $oldProcess.StartTime.ToUniversalTime().Ticks.ToString() -eq $previous.StartTimeUtcTicks -and (Test-FinPilot)
        } catch { $alreadyRunning = $false }
    }

    if (-not $alreadyRunning) {
        $env:PORT = [string]$Port
        $env:FINPILOT_DB = Join-Path $data 'banking.sqlite'
        $runtime = Join-Path $PSScriptRoot 'runtime\node.exe'
        $serverArguments = @{
            FilePath = $runtime
            ArgumentList = 'src/server.mjs'
            WorkingDirectory = $PSScriptRoot
            WindowStyle = 'Hidden'
            RedirectStandardOutput = Join-Path $data "server-$Port.log"
            RedirectStandardError = $errorLog
            PassThru = $true
        }
        $process = Start-Process @serverArguments
        $deadline = [DateTime]::UtcNow.AddSeconds(12)
        $started = $false
        while ([DateTime]::UtcNow -lt $deadline) {
            $process.Refresh()
            if ($process.HasExited) { break }
            if (Test-FinPilot) { $started = $true; break }
            Start-Sleep -Milliseconds 200
        }
        if (-not $started) {
            if (-not $process.HasExited) { Stop-Process -Id $process.Id }
            throw "FinPilot could not start on port $Port. See $errorLog"
        }
        @{ ProcessId = $process.Id; StartTimeUtcTicks = $process.StartTime.ToUniversalTime().Ticks.ToString() } |
            ConvertTo-Json | Set-Content -LiteralPath $runningInfo -Encoding UTF8
    }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}

Write-Host "FinPilot is running at $url"
if (-not $NoBrowser) { Start-Process $url }

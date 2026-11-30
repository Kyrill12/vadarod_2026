param(
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'FinPilot'),
    [switch]$NoShortcut,
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$payload = Join-Path $PSScriptRoot 'payload'
if (-not (Test-Path -LiteralPath (Join-Path $payload 'runtime\node.exe') -PathType Leaf)) {
    throw 'Extract the entire FinPilot ZIP before running Install.cmd.'
}

$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$versions = Join-Path $InstallRoot 'versions'
$data = Join-Path $InstallRoot 'data'
New-Item -ItemType Directory -Path $versions, $data -Force | Out-Null

# Keep the old installation usable until the new copy is complete.
$releaseId = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $payload 'release.json')).Hash.Substring(0, 16).ToLowerInvariant()
$app = Join-Path $versions $releaseId
if (-not (Test-Path -LiteralPath $app -PathType Container)) {
    $incoming = Join-Path $versions ('incoming-' + [guid]::NewGuid().ToString('N'))
    Copy-Item -LiteralPath $payload -Destination $incoming -Recurse
    Move-Item -LiteralPath $incoming -Destination $app
}

$launcher = Join-Path $app 'Start-FinPilot.ps1'
if (-not $NoShortcut) {
    $shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'FinPilot.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoLogo -NoProfile -ExecutionPolicy Bypass -File "' + $launcher + '"'
    $shortcut.WorkingDirectory = $app
    $shortcut.WindowStyle = 7
    $shortcut.Description = 'Launch FinPilot'
    $shortcut.Save()
}

Write-Host "FinPilot installed: $app"
if (-not $NoLaunch) { & $launcher }

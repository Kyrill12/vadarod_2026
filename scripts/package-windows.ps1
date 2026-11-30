param(
    [string]$OutputFile,
    [string]$RuntimeArchive
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$nodeVersion = '26.13.1'
$archiveFolder = "node-v$nodeVersion-win-x64"
$runtimeChecksum = 'E2EDDA75BFB089654705CF65A13B58933BFD5F57148E8EBDA916F58A2474F1F7'
if (-not $OutputFile) { $OutputFile = Join-Path $repo 'dist\FinPilot-Windows-x64.zip' }
$OutputFile = [IO.Path]::GetFullPath($OutputFile)
$stageRoot = Join-Path $repo '.local\installer-build'
New-Item -ItemType Directory -Path $stageRoot, (Split-Path -Parent $OutputFile) -Force | Out-Null
$stageRoot = (Resolve-Path -LiteralPath $stageRoot).Path
$stage = Join-Path $stageRoot ([guid]::NewGuid().ToString('N'))
$release = Join-Path $stage 'release'
$payload = Join-Path $release 'payload'
$runtime = Join-Path $payload 'runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null

try {
    if (-not $RuntimeArchive) {
        $RuntimeArchive = Join-Path $stage "$archiveFolder.zip"
        Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$nodeVersion/$archiveFolder.zip" -OutFile $RuntimeArchive
    }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $RuntimeArchive).Hash -ne $runtimeChecksum) {
        throw "Incorrect checksum for the official Node.js $nodeVersion Windows x64 ZIP."
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $distribution = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $RuntimeArchive).Path)
    try {
        foreach ($name in 'node.exe', 'LICENSE') {
            $entry = $distribution.GetEntry("$archiveFolder/$name")
            if (-not $entry) { throw "The official Node.js ZIP is missing $name." }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $runtime $name), $false)
        }
    } finally { $distribution.Dispose() }

    foreach ($name in 'src', 'public', 'package.json', 'package-lock.json') {
        Copy-Item -LiteralPath (Join-Path $repo $name) -Destination $payload -Recurse
    }
    $fixtureFolder = Join-Path $payload 'banking-fixtures'
    New-Item -ItemType Directory -Path $fixtureFolder | Out-Null
    Copy-Item -LiteralPath (Join-Path $repo 'banking-fixtures\banking.sqlite') -Destination $fixtureFolder
    $installer = Join-Path $repo 'installer\windows'
    foreach ($name in 'Install.cmd', 'Install.ps1', 'README.txt') {
        Copy-Item -LiteralPath (Join-Path $installer $name) -Destination $release
    }
    Copy-Item -LiteralPath (Join-Path $installer 'Start-FinPilot.ps1') -Destination $payload

    Push-Location $payload
    try {
        & npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Unable to assemble the Node.js dependencies.' }
    } finally { Pop-Location }

    $fileHashes = @(
        Get-ChildItem -LiteralPath $payload -Recurse -File | Where-Object { $_.FullName -notmatch '[\\/]node_modules[\\/]' } |
            Sort-Object FullName | ForEach-Object {
                [ordered]@{ path = $_.FullName.Substring($payload.Length + 1); sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash }
            }
    )
    [ordered]@{ node = $nodeVersion; architecture = 'win-x64'; files = $fileHashes } |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $payload 'release.json') -Encoding UTF8
    $assembled = Join-Path $stage 'FinPilot-Windows-x64.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($release, $assembled, [IO.Compression.CompressionLevel]::Optimal, $false)
    Move-Item -LiteralPath $assembled -Destination $OutputFile -Force
    Get-Item -LiteralPath $OutputFile | Select-Object FullName, Length
    Get-FileHash -LiteralPath $OutputFile -Algorithm SHA256 | Select-Object Algorithm, Hash
} finally {
    $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $resolvedStage) -eq $stageRoot -and (Split-Path -Leaf $resolvedStage) -match '^[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}

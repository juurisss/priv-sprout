param(
    [ValidateRange(1, 65535)][int]$Port = 3000,
    [switch]$NoBrowser,
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$runtimeRoot = Join-Path $projectRoot '.runtime'
$localNodeDir = Join-Path $runtimeRoot 'node'
$localNode = Join-Path $localNodeDir 'node.exe'

function Test-NodeInstallation([string]$Executable) {
    if (-not $Executable -or -not (Test-Path -LiteralPath $Executable)) { return $false }
    try {
        $version = & $Executable --version
        return $LASTEXITCODE -eq 0 -and $version -match '^v(\d+)\.' -and [int]$Matches[1] -ge 18
    } catch { return $false }
}

function Find-Npm([string]$Executable) {
    $bundled = Join-Path (Split-Path -Parent $Executable) 'npm.cmd'
    if (Test-Path -LiteralPath $bundled) { return $bundled }
    $command = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    return $null
}

function Install-LocalNode {
    Write-Host 'Installing Node.js LTS and npm locally for Sprout...'
    Write-Host 'The first setup needs an internet connection. No administrator rights are needed.'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $machine = $env:PROCESSOR_ARCHITECTURE
    if ($env:PROCESSOR_ARCHITEW6432) { $machine = $env:PROCESSOR_ARCHITEW6432 }
    $architecture = switch ($machine) {
        'ARM64' { 'arm64' }
        'AMD64' { 'x64' }
        'x86' { 'x86' }
        default { throw "Unsupported Windows architecture: $machine" }
    }
    $releases = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 60
    $release = $releases | Where-Object { $_.lts -and $_.files -contains "win-$architecture-zip" } | Select-Object -First 1
    if (-not $release -or $release.version -notmatch '^v\d+\.\d+\.\d+$') {
        throw 'No compatible Node.js LTS download was found for this computer.'
    }
    $archiveName = "node-$($release.version)-win-$architecture.zip"
    $downloadRoot = "https://nodejs.org/dist/$($release.version)"
    New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
    $staging = Join-Path $runtimeRoot ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $staging | Out-Null
    try {
        $archive = Join-Path $staging $archiveName
        Write-Host "Downloading $archiveName from nodejs.org..."
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri "$downloadRoot/$archiveName" -OutFile $archive -TimeoutSec 300
        $checksums = (Invoke-WebRequest -UseBasicParsing -Uri "$downloadRoot/SHASUMS256.txt" -TimeoutSec 60).Content
        $pattern = '(?m)^([a-fA-F0-9]{64})\s+\*?' + [regex]::Escape($archiveName) + '\s*$'
        if ($checksums -notmatch $pattern) { throw 'The official checksum for the Node.js download is missing.' }
        $expectedHash = $Matches[1]
        if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
            throw 'The Node.js download failed its checksum check. Please run start.bat again.'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath $staging
        $extracted = Join-Path $staging "node-$($release.version)-win-$architecture"
        New-Item -ItemType Directory -Path $localNodeDir -Force | Out-Null
        # Copy only the verified distribution into Sprout's private runtime.
        Get-ChildItem -LiteralPath $extracted -Force | Copy-Item -Destination $localNodeDir -Recurse -Force
    } finally {
        # Delete only the unique staging directory created above, within .runtime.
        $resolvedStaging = [IO.Path]::GetFullPath($staging)
        $allowedRoot = [IO.Path]::GetFullPath($runtimeRoot) + [IO.Path]::DirectorySeparatorChar
        if ($resolvedStaging.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolvedStaging) -match '^[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $resolvedStaging -Recurse -Force
        }
    }
}

try {
    if (-not $PSBoundParameters.ContainsKey('Port') -and $env:PORT) {
        $Port = [int]$env:PORT
        if ($Port -lt 1 -or $Port -gt 65535) { throw 'PORT must be between 1 and 65535.' }
    }
    $node = $null
    $installed = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($installed -and (Test-NodeInstallation $installed.Source)) { $node = $installed.Source }
    elseif (Test-NodeInstallation $localNode) { $node = $localNode }
    if (-not $node -or -not (Find-Npm $node)) {
        Install-LocalNode
        $node = $localNode
    }
    if (-not (Test-NodeInstallation $node)) { throw 'Node.js setup did not complete. Please run start.bat again.' }
    $npm = Find-Npm $node
    if (-not $npm) { throw 'npm is missing from the Node.js installation.' }
    $env:PATH = (Split-Path -Parent $node) + ';' + $env:PATH
    Write-Host "Using Node.js $(& $node --version)"

    $manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
    $dependencyCount = @($manifest.dependencies.PSObject.Properties).Where({ $_ }).Count + @($manifest.devDependencies.PSObject.Properties).Where({ $_ }).Count
    if ($dependencyCount -gt 0) {
        Write-Host 'Installing project dependencies...'
        & $npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Check your internet connection and retry.' }
    } else {
        Write-Host 'Sprout has no package dependencies to install.'
    }
    if ($CheckOnly) { Write-Host 'All prerequisites are ready.'; exit 0 }

    $url = "http://localhost:$Port"
    $existing = $null
    try { $existing = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/" -TimeoutSec 3 } catch { }
    if ($existing) {
        $expected = Get-Content -LiteralPath (Join-Path $projectRoot 'public\index.html') -Raw -Encoding UTF8
        if ($existing.Content -cne $expected) { throw "Port $Port is already used by another app. Run start.bat -Port 3001 instead." }
        Write-Host "Sprout is already running at $url"
        if (-not $NoBrowser) { Start-Process $url }
        exit 0
    }
    $env:HOST = '127.0.0.1'
    $env:PORT = [string]$Port
    Write-Host "Starting Sprout at $url"
    Write-Host 'Keep this window open. Press Ctrl+C to stop the server.'
    if (-not $NoBrowser) { Start-Process $url }
    & $node (Join-Path $projectRoot 'server.js')
    exit $LASTEXITCODE
} catch {
    Write-Host "Sprout setup failed: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

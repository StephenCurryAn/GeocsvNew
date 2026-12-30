param(
    [string]$LandScope = 'D:\Land\LandCodex\landscope',
    [string]$Config,
    [switch]$Prepare,
    [switch]$ApiOnly,
    [string]$DataRoot = $env:GEOCSV_DATA_ROOT
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$env:LANDSCOPE_ROOT = (Resolve-Path $LandScope).Path
if (!$env:MORPH_PYTHON) { $env:MORPH_PYTHON = "$env:LANDSCOPE_ROOT\.analysis\Scripts\python.exe" }
if (!$DataRoot) { $DataRoot = Join-Path (Split-Path -Parent $root) 'GeoCSV-Data' }
if (!$Config) {
    $Config = Join-Path $DataRoot 'config\research.env'
    if (!(Test-Path -LiteralPath $Config)) { $Config = Join-Path $root '.env' }
}
if (Test-Path -LiteralPath $Config) { $env:DOTENV_CONFIG_PATH = (Resolve-Path -LiteralPath $Config).Path }
$env:DATABASE_URL = "postgresql://geocsv:geocsv_local_dev@127.0.0.1:5458/geocsv"
$env:PORT = '3022'
$env:RESEARCH_API = 'http://127.0.0.1:3022'
$env:RESEARCH_ALLOWED_ORIGINS = 'http://127.0.0.1:5182,http://localhost:5182'
$env:RESEARCH_LOCAL_ONLY = '1'
# Keep runtime assets outside disposable checkouts. Explicit paths take precedence.
$resources = @{
    RESEARCH_ASSETS = 'assets'
    RESEARCH_BGE_DIR = 'models\bge'
    CHICAGO_311_DIR = 'samples\chicago311'
}
foreach ($entry in $resources.GetEnumerator()) {
    $directory = Join-Path $DataRoot $entry.Value
    if (![Environment]::GetEnvironmentVariable($entry.Key) -and (Test-Path -LiteralPath $directory -PathType Container)) {
        [Environment]::SetEnvironmentVariable($entry.Key, (Resolve-Path -LiteralPath $directory).Path, 'Process')
    }
}
$node = (Get-Command node).Source
$providedSetup = $env:RESEARCH_ADMIN_SETUP_CODE
Push-Location $root
try {
    if ($ApiOnly -and $Prepare) { throw 'Use -Prepare on a full startup only.' }
    $ports = if ($ApiOnly) { 3022 } else { 3022,5182 }
    if (Get-NetTCPConnection -State Listen -LocalPort $ports -ErrorAction SilentlyContinue) {
        throw "Port in use ($ports). Check existing services before launching this checkout."
    }
    # Reuse the running database, frontend, installed dependencies and data on an API-only start.
    if (!$ApiOnly) {
        foreach ($dir in 'client','server') {
            if (!(Test-Path "$dir\node_modules")) {
                npm --prefix $dir ci
                if ($LASTEXITCODE) { throw "npm ci failed in $dir" }
            }
        }
        if ($Prepare -or !(Test-Path client/public/research/units.json) -or !(Test-Path client/public/research/context.geojson)) {
            & $env:MORPH_PYTHON -B scripts/prepare_research.py
            if ($LASTEXITCODE) { throw 'Display pack preparation failed' }
        }
        if (!(Test-Path client/public/research/wf/manifest.json) -and (Test-Path "$env:LANDSCOPE_ROOT\.raster\pivot\gis_osm_roads_free_1.shp")) {
            & $env:MORPH_PYTHON -B scripts/sample_weifang.py --root $env:LANDSCOPE_ROOT --out client/public/research/wf
            if ($LASTEXITCODE) { Write-Warning 'Weifang sample unavailable' }
        }
        docker compose -f compose.yaml -f compose.research.yaml up -d --wait research-db
        if ($LASTEXITCODE) { throw 'Start Docker Desktop and check the database' }
    }
    New-Item -ItemType Directory -Force -Path .tmp | Out-Null
    # Provision a local, single-use bootstrap secret outside the web root.
    if (!$providedSetup) {
        $setupFile = Join-Path $root '.tmp\admin-setup.txt'
        if (!(Test-Path -LiteralPath $setupFile)) {
            $bytes = New-Object byte[] 32
            $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            [IO.File]::WriteAllText($setupFile, [BitConverter]::ToString($bytes).Replace('-', ''))
        }
        $env:RESEARCH_ADMIN_SETUP_CODE = [IO.File]::ReadAllText($setupFile).Trim()
    }
    $api = Start-Process -FilePath $node -ArgumentList '-r','ts-node/register','src/index.ts' -WorkingDirectory "$root\server" -WindowStyle Hidden -RedirectStandardOutput "$root\.tmp\express.log" -RedirectStandardError "$root\.tmp\express.err" -PassThru
    Remove-Item Env:RESEARCH_ADMIN_SETUP_CODE -ErrorAction SilentlyContinue
    if (!$ApiOnly) {
        $web = Start-Process -FilePath $node -ArgumentList 'node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5182','--strictPort' -WorkingDirectory "$root\client" -WindowStyle Hidden -RedirectStandardOutput "$root\.tmp\vite.log" -RedirectStandardError "$root\.tmp\vite.err" -PassThru
        Write-Output "web PID $($web.Id)"
    }
    Write-Output "API PID $($api.Id)"
    $probe = if ($ApiOnly) { 'http://127.0.0.1:3022/api/health' } else { 'http://127.0.0.1:5182/api/research/status' }
    foreach ($attempt in 1..50) {
        if ($api.HasExited -or (!$ApiOnly -and $web.HasExited)) { throw 'Service exited. See .tmp logs.' }
        Start-Sleep -Seconds 1
        try {
            $status = Invoke-RestMethod $probe -TimeoutSec 3
            if ($ApiOnly -and $status.status -eq 'success') { Write-Output 'http://127.0.0.1:3022'; return }
            if ($status.status) { Write-Output 'http://127.0.0.1:5182/?studio'; return }
        } catch { continue }
    }
    throw 'Service startup timed out. See .tmp logs.'
} finally {
    $env:RESEARCH_ADMIN_SETUP_CODE = $providedSetup
    Pop-Location
}

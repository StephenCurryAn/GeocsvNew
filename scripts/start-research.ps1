param(
    [string]$LandScope = 'D:\Land\LandCodex\landscope',
    [string]$Config = 'D:\GeoCSV\.env',
    [switch]$Prepare
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$env:LANDSCOPE_ROOT = (Resolve-Path $LandScope).Path
if (!$env:MORPH_PYTHON) { $env:MORPH_PYTHON = "$env:LANDSCOPE_ROOT\.analysis\Scripts\python.exe" }
if (!$PSBoundParameters.ContainsKey('Config') -and (Test-Path -LiteralPath "$root\.env")) {
    $Config = "$root\.env"
} elseif (!$PSBoundParameters.ContainsKey('Config') -and (Test-Path -LiteralPath "$root\..\14-spatial-evidence\.env")) {
    $Config = (Resolve-Path -LiteralPath "$root\..\14-spatial-evidence\.env").Path
}
if (Test-Path $Config) { $env:DOTENV_CONFIG_PATH = $Config }
$env:DATABASE_URL = "postgresql://geocsv:geocsv_local_dev@127.0.0.1:5458/geocsv"
$env:PORT = '3021'
$env:RESEARCH_API = 'http://127.0.0.1:3021'
$env:RESEARCH_ALLOWED_ORIGINS = 'http://127.0.0.1:5181,http://localhost:5181'
$env:RESEARCH_LOCAL_ONLY = '1'
# This research DB already references files uploaded from the previous checkout.
$previousAssets = Join-Path $root '..\11-dataset-library\.research-assets'
if (!$env:RESEARCH_ASSETS -and (Test-Path -LiteralPath $previousAssets)) {
    $env:RESEARCH_ASSETS = (Resolve-Path -LiteralPath $previousAssets).Path
}
$previousModel = Join-Path $root '..\14-spatial-evidence\.tmp\bge'
if (!$env:RESEARCH_BGE_DIR -and (Test-Path -LiteralPath $previousModel)) {
    $env:RESEARCH_BGE_DIR = (Resolve-Path -LiteralPath $previousModel).Path
}
$node = (Get-Command node).Source
Push-Location $root
try {
    if (Get-NetTCPConnection -State Listen -LocalPort 3021,5181 -ErrorAction SilentlyContinue) {
        throw 'Port 3021 or 5181 in use. Check existing services before launching this checkout.'
    }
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
    New-Item -ItemType Directory -Force -Path .tmp | Out-Null
    $api = Start-Process -FilePath $node -ArgumentList '-r','ts-node/register','src/index.ts' -WorkingDirectory "$root\server" -WindowStyle Hidden -RedirectStandardOutput "$root\.tmp\express.log" -RedirectStandardError "$root\.tmp\express.err" -PassThru
    $web = Start-Process -FilePath $node -ArgumentList 'node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5181','--strictPort' -WorkingDirectory "$root\client" -WindowStyle Hidden -RedirectStandardOutput "$root\.tmp\vite.log" -RedirectStandardError "$root\.tmp\vite.err" -PassThru
    Write-Output "API PID $($api.Id), web PID $($web.Id)"
    foreach ($attempt in 1..50) {
        if ($api.HasExited -or $web.HasExited) { throw 'Service exited. See .tmp logs.' }
        Start-Sleep -Seconds 1
        try {
            $status = Invoke-RestMethod 'http://127.0.0.1:5181/api/research/status' -TimeoutSec 3
            if ($status.status) { Write-Output 'http://127.0.0.1:5181/?studio'; return }
        } catch { continue }
    }
    throw 'Service startup timed out. See .tmp logs.'
} finally { Pop-Location }

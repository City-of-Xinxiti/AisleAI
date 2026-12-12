# Dot-source this script: . ./scripts/activate-dev.ps1
$aisleRoot = Split-Path $PSScriptRoot -Parent
$aislePaths = @(
    (Join-Path $aisleRoot '.venv/Scripts'),
    (Join-Path $aisleRoot '.tools/go/bin'),
    (Join-Path $aisleRoot '.tools/node-v24.24.0-win-x64'),
    (Join-Path $aisleRoot '.tools/uv'),
    'C:/Program Files/Git/cmd'
)
foreach ($aislePath in $aislePaths) {
    if (!(Test-Path -LiteralPath $aislePath)) { throw "Missing environment directory: $aislePath" }
}
$env:PATH = (($aislePaths + ($env:PATH -split ';') | Select-Object -Unique) -join ';')
$env:VIRTUAL_ENV = Join-Path $aisleRoot '.venv'
$env:GOROOT = Join-Path $aisleRoot '.tools/go'
$env:GOPATH = Join-Path $aisleRoot '.tools/go-work'
$env:GOCACHE = Join-Path $aisleRoot '.tools/go-cache'
$env:GOMODCACHE = Join-Path $aisleRoot '.tools/go-work/pkg/mod'
$env:GOTOOLCHAIN = 'local'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $aisleRoot '.tools/python'
$env:UV_CACHE_DIR = Join-Path $aisleRoot '.tools/uv-cache'
$env:npm_config_cache = Join-Path $aisleRoot '.tools/npm-cache'
# Keep globally installed npm tools local to this workspace if needed later.
$env:npm_config_prefix = Join-Path $aisleRoot '.tools/npm-global'
Write-Host 'AisleAI environment loaded for this terminal.'

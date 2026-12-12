# Runs the host from a signed-in desktop session (Session 0 cannot capture the screen).
# Environment comes from <repo>\host.env.ps1 when present; otherwise the defaults below apply.
#
#   powershell -ExecutionPolicy Bypass -File streaming\host\scripts\run-local.ps1
#   or double-click streaming\host\scripts\run-local.cmd
param(
    [string]$EnvFile = "",
    [switch]$SkipCheck
)

$ErrorActionPreference = "Stop"
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
Set-Location $repoRoot

if (-not $EnvFile) {
    $candidate = Join-Path $repoRoot "host.env.ps1"
    if (Test-Path $candidate) { $EnvFile = $candidate }
}
if ($EnvFile) {
    if (-not (Test-Path $EnvFile)) { throw "env file not found: $EnvFile" }
    Write-Host "loading environment from $EnvFile"
    # Dot-sourcing is blocked by ExecutionPolicy on unsigned files; parse the file instead.
    Invoke-Expression (Get-Content -LiteralPath $EnvFile -Raw -Encoding UTF8)

} else {
    Write-Host "no host.env.ps1 found; using defaults and current environment"
}

if (-not $env:ORZMC_CLIENT_ARGS) {
    Write-Host ""
    Write-Host "Set your camera account first, for example in host.env.ps1:" -ForegroundColor Yellow
    Write-Host '  $env:ORZMC_CLIENT_ARGS="client -v 26.3 -u <camera-account>"' -ForegroundColor Yellow
    Write-Host "Offline mode: the username is the identity. Do not reuse a player account." -ForegroundColor Yellow
    exit 2
}
if ($env:ORZMC_CLIENT_ARGS -match "<camera-account>") {
    Write-Host "ORZMC_CLIENT_ARGS still contains the placeholder <camera-account>." -ForegroundColor Red
    exit 2
}

if (-not $env:HOST_OUT) {
    $env:HOST_OUT = Join-Path $env:TEMP "orzmc-host.jsonl"
}
Write-Host "host events will be written to $env:HOST_OUT"

if (-not $SkipCheck) {
    Write-Host ""
    Write-Host "=== environment check ===" -ForegroundColor Cyan
    & node "streaming/broadcast/scripts/check-host.mjs"
    if ($LASTEXITCODE -ne 0) {
        Write-Host ""
        Write-Host "Environment check failed. Fix the FAIL items above, then run again." -ForegroundColor Red
        Write-Host "Tip: run this from the desktop session, not from a service/SSH session (Session 0)." -ForegroundColor Yellow
        exit 1
    }
}

Write-Host ""
Write-Host "=== starting host (Ctrl+C to stop) ===" -ForegroundColor Cyan
Write-Host "After the client opens: Multiplayer -> OrzMC Dev -> Join (servers.dat is pre-seeded)." -ForegroundColor Yellow
Write-Host ""
& node "streaming/host/scripts/run.mjs"
exit $LASTEXITCODE

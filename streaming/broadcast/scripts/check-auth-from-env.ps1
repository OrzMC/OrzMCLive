# Loads host.env.ps1 and verifies the YouTube credentials without creating a stream or pushing.
#   powershell -ExecutionPolicy Bypass -File streaming\broadcast\scripts\check-auth-from-env.ps1
param([string]$EnvFile = "")
$ErrorActionPreference = "Stop"
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
if (-not $EnvFile) { $EnvFile = Join-Path $repoRoot "host.env.ps1" }
if (-not (Test-Path $EnvFile)) { throw "env file not found: $EnvFile" }
. $EnvFile

if (-not $env:HTTPS_PROXY -and -not $env:https_proxy) {
    $env:HTTPS_PROXY = "http://127.0.0.1:7897"
}

& node (Join-Path $PSScriptRoot "check-youtube-auth.mjs")
exit $LASTEXITCODE

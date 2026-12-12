# Loads host.env.ps1 (client id/secret + proxy) and starts the OAuth helper, so the refresh token
# never has to be copied between files or chats.
#
#   powershell -ExecutionPolicy Bypass -File streaming\broadcast\scripts\authorize-from-env.ps1
#   ... -Manual     # 服务器/无浏览器：打印 URL，手动粘贴 code
#   ... -Readonly   # 只申请 youtube.readonly（仅健康检查）
param(
    [string]$EnvFile = "",
    [switch]$Manual,
    [switch]$Readonly,
    [switch]$Check
)

$ErrorActionPreference = "Stop"
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
if (-not $EnvFile) { $EnvFile = Join-Path $repoRoot "host.env.ps1" }
if (-not (Test-Path $EnvFile)) { throw "env file not found: $EnvFile" }
Write-Host "loading $EnvFile"
. $EnvFile

$report = { param($v) if (-not $v) { "<empty>" } elseif ($v -match "^<.*>$") { "<placeholder>" } else { "<set>" } }
if (-not $env:YOUTUBE_CLIENT_ID -or -not $env:YOUTUBE_CLIENT_SECRET) {
    throw ("host.env.ps1 缺少 YOUTUBE_CLIENT_ID/YOUTUBE_CLIENT_SECRET (client_id={0}, client_secret={1}); 文件: {2}" -f (
        & $report $env:YOUTUBE_CLIENT_ID), (& $report $env:YOUTUBE_CLIENT_SECRET), $EnvFile)
}

if ($Check) {
    "client_id     : {0} (len {1})" -f (& $report $env:YOUTUBE_CLIENT_ID), ("" + $env:YOUTUBE_CLIENT_ID).Length
    "client_secret : {0} (len {1})" -f (& $report $env:YOUTUBE_CLIENT_SECRET), ("" + $env:YOUTUBE_CLIENT_SECRET).Length
    "refresh_token : {0} (len {1})" -f (& $report $env:YOUTUBE_REFRESH_TOKEN), ("" + $env:YOUTUBE_REFRESH_TOKEN).Length
    $proxyText = $env:HTTPS_PROXY
    if (-not $proxyText) { $proxyText = $env:https_proxy }
    if (-not $proxyText) { $proxyText = "<unset>" }
    "proxy         : {0}" -f $proxyText
    exit 0
}

if (-not $env:HTTPS_PROXY -and -not $env:https_proxy) {
    $env:HTTPS_PROXY = "http://127.0.0.1:7897"
    Write-Host "未设置 HTTPS_PROXY，默认使用 $env:HTTPS_PROXY（端口不同请改 host.env.ps1 或先手动设置）" -ForegroundColor Yellow
}

$helperArgs = @()
if ($Manual) { $helperArgs += "--manual" }
if ($Readonly) { $helperArgs += "--readonly" }

Write-Host ""
Write-Host "授权完成后，把打印出的 refresh token 粘到 host.env.ps1 的 YOUTUBE_REFRESH_TOKEN。" -ForegroundColor Cyan
Write-Host ""

& node (Join-Path $PSScriptRoot "authorize-youtube.mjs") @helperArgs
exit $LASTEXITCODE

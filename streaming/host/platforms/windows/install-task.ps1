# Registers a scheduled task that starts the host runner at boot and keeps it alive.
# Usage:
#   powershell -ExecutionPolicy Bypass -File install-task.ps1 -RepoRoot "E:\path\to\OrzMCLive" -EnvFile "E:\path\to\host.env.ps1"
param(
    [Parameter(Mandatory = $true)][string]$RepoRoot,
    [Parameter(Mandatory = $true)][string]$EnvFile,
    [string]$TaskName = "OrzMC-Broadcast"
)

$runner = Join-Path $RepoRoot "streaming\host\scripts\run.mjs"
if (-not (Test-Path $runner)) { throw "runner not found: $runner" }
if (-not (Test-Path $EnvFile)) { throw "env file not found: $EnvFile" }

$node = (Get-Command node -ErrorAction Stop).Source
# A tiny wrapper loads the env file, then starts the runner; the task only knows the wrapper.
$wrapper = Join-Path $env:TEMP "orzmc-broadcast-wrapper.ps1"
@"
. '$EnvFile'
Set-Location '$RepoRoot'
& '$node' '$runner'
"@ | Set-Content -Encoding UTF8 $wrapper

$action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$wrapper`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -RunLevel Highest -Force | Out-Null

Write-Host "Registered scheduled task '$TaskName'."
Write-Host "Start now:  Start-ScheduledTask -TaskName $TaskName"
Write-Host "Stop:       Stop-ScheduledTask -TaskName $TaskName"

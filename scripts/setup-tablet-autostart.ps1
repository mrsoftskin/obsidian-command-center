# Registers (or removes) a logon task that keeps the tablet view's server up.
#
# Optional. Without it, `npm run tablet` from the project folder works fine --
# this just means the iPad has something to talk to from the moment you log in,
# without a terminal window sitting open.
#
#   .\setup-tablet-autostart.ps1            install
#   .\setup-tablet-autostart.ps1 -Status    show current state / last run result
#   .\setup-tablet-autostart.ps1 -Remove    unregister
#   .\setup-tablet-autostart.ps1 -Port 8080 -Token "somesecret"
#
# Unlike the refresh tasks this one is a long-running process, so it has no
# execution time limit and restarts itself if it ever dies. Like them, it runs
# as you while logged on, so no password is stored.
#
# Register-ScheduledTask needs an elevated (Run as administrator) PowerShell.

[CmdletBinding()]
param(
  [switch]$Remove,
  [switch]$Status,
  [int]$Port = 7373,
  [string]$Token = ""
)

$ErrorActionPreference = "Stop"
$TaskName = "CommandCenter-Tablet"
$repo = Split-Path -Parent $PSScriptRoot
$server = Join-Path $repo "web\server.mjs"

function Show-Status {
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $task) { Write-Host ("{0,-22} not installed" -f $TaskName); return }
  $info = Get-ScheduledTaskInfo -TaskName $TaskName
  $result = if ($info.LastTaskResult -eq 0 -or $info.LastTaskResult -eq 267009) { "ok" } else { "exit $($info.LastTaskResult)" }
  Write-Host ("{0,-22} {1,-9} last: {2}  ({3})" -f $TaskName, $task.State, $info.LastRunTime, $result)
}

if ($Status) { Show-Status; return }

if ($Remove) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "removed $TaskName"
  } else {
    Write-Host "$TaskName was not installed"
  }
  return
}

if (-not (Test-Path $server)) { throw "Missing $server" }

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "node was not found on PATH. Install Node, or run 'npm run tablet' manually." }

# The client bundle must exist before the server can serve it. Build it now so a
# fresh clone does not autostart into a server that only ever returns the
# "run npm run tablet:build" hint.
Write-Host "building the client bundle ..."
Push-Location $repo
try {
  & $node (Join-Path $repo "esbuild.web.mjs")
  if ($LASTEXITCODE -ne 0) { throw "esbuild.web.mjs failed (exit $LASTEXITCODE)" }
} finally {
  Pop-Location
}

# Env vars cannot be set on a scheduled-task action directly, so wrap the server
# in a cmd invocation that sets them first.
$envPrefix = "set CC_TABLET_PORT=$Port&&"
if ($Token) { $envPrefix += "set CC_TABLET_TOKEN=$Token&&" }
$cmd = "$envPrefix`"$node`" `"$server`""

$action = New-ScheduledTaskAction -Execute "cmd.exe" `
  -Argument ("/c " + $cmd) -WorkingDirectory $repo

$trigger = New-ScheduledTaskTrigger -AtLogOn
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

# ExecutionTimeLimit 0 = run forever; the refresh tasks cap at 15 min because
# they are batch jobs, but killing a server after 15 minutes would defeat it.
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -Hidden

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}

try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings `
    -Description "Command Center tablet view server (port $Port)" -ErrorAction Stop | Out-Null
  Write-Host "installed $TaskName -> node web/server.mjs on port $Port"
} catch {
  Write-Host "FAILED to install ${TaskName}: $($_.Exception.Message)"
  if ("$($_.Exception.Message)" -match "Access is denied") {
    Write-Host "  Registering a scheduled task needs an elevated PowerShell."
    Write-Host "  Or just run 'npm run tablet' from the project folder when you want it."
  }
  return
}

Write-Host ""
Write-Host "Starting it now so you do not have to log out and back in ..."
Start-ScheduledTask -TaskName $TaskName
Write-Host ""
Write-Host "Allow the port through the firewall once (elevated):"
Write-Host "  New-NetFirewallRule -DisplayName `"Command Center tablet`" -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -Profile Private"
Write-Host ""
Show-Status

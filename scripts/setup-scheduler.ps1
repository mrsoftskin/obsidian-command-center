# Registers (or removes) the Command Center auto-refresh scheduled tasks.
#
# NOTE: you probably do not need this. The plugin now refreshes itself on a
# timer while Obsidian is open (Settings -> Command Center -> Auto-refresh),
# which needs no admin rights and does no work while you are not looking at the
# dashboard. Use this script only if you want refreshes to continue when
# Obsidian is CLOSED - and note that Register-ScheduledTask requires an
# elevated (Run as administrator) PowerShell.
#
#   .\setup-scheduler.ps1            install both tasks
#   .\setup-scheduler.ps1 -Status    show current state / last run result
#   .\setup-scheduler.ps1 -Remove    unregister both tasks
#
# Two tasks on purpose:
#   CommandCenter-Fast  every 10 min  local only (vault scan, git, usage) - no network
#   CommandCenter-Slow  every 60 min  network (RSS/YouTube feeds, Gmail, Calendar)
#
# Runs only while you are logged on, so no stored password is needed, and hidden
# so no console window flashes every 10 minutes.

[CmdletBinding()]
param(
  [switch]$Remove,
  [switch]$Status,
  [int]$FastMinutes = 10,
  [int]$SlowMinutes = 60
)

$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$tasks = @(
  @{ Name = "CommandCenter-Fast"; Script = "refresh-fast.ps1"; Minutes = $FastMinutes },
  @{ Name = "CommandCenter-Slow"; Script = "refresh-slow.ps1"; Minutes = $SlowMinutes }
)

function Show-Status {
  foreach ($t in $tasks) {
    $task = Get-ScheduledTask -TaskName $t.Name -ErrorAction SilentlyContinue
    if (-not $task) { Write-Host ("{0,-22} not installed" -f $t.Name); continue }
    $info = Get-ScheduledTaskInfo -TaskName $t.Name
    $result = if ($info.LastTaskResult -eq 0) { "ok" } else { "exit $($info.LastTaskResult)" }
    Write-Host ("{0,-22} {1,-9} last: {2}  ({3})  next: {4}" -f `
        $t.Name, $task.State, $info.LastRunTime, $result, $info.NextRunTime)
  }
}

if ($Status) { Show-Status; return }

if ($Remove) {
  foreach ($t in $tasks) {
    if (Get-ScheduledTask -TaskName $t.Name -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $t.Name -Confirm:$false
      Write-Host "removed $($t.Name)"
    } else {
      Write-Host "$($t.Name) was not installed"
    }
  }
  return
}

foreach ($t in $tasks) {
  $scriptPath = Join-Path $here $t.Script
  if (-not (Test-Path $scriptPath)) { throw "Missing $scriptPath" }

  $action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument ("-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File `"{0}`"" -f $scriptPath)

  # Repeat indefinitely. PS 5.1 wants an explicit long duration rather than MaxValue.
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) `
    -RepetitionInterval (New-TimeSpan -Minutes $t.Minutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
  $atLogon = New-ScheduledTaskTrigger -AtLogOn

  # Interactive principal = runs as you, while logged on, no password stored.
  $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -Hidden

  if (Get-ScheduledTask -TaskName $t.Name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $t.Name -Confirm:$false
  }

  # Register-ScheduledTask surfaces "Access is denied" as a non-terminating
  # CimException, so without this try/catch the script cheerfully reported
  # "installed" for a task that was never created.
  try {
    Register-ScheduledTask -TaskName $t.Name -Action $action -Trigger @($trigger, $atLogon) `
      -Principal $principal -Settings $settings `
      -Description "Command Center dashboard auto-refresh ($($t.Script))" -ErrorAction Stop | Out-Null
    Write-Host "installed $($t.Name): every $($t.Minutes) min -> $($t.Script)"
  } catch {
    Write-Host "FAILED to install $($t.Name): $($_.Exception.Message)"
    if ("$($_.Exception.Message)" -match "Access is denied") {
      Write-Host "  Registering a scheduled task needs an elevated PowerShell."
      Write-Host "  Either re-run this script as administrator, or just use the"
      Write-Host "  plugin's built-in Auto-refresh (Settings -> Command Center),"
      Write-Host "  which needs no admin rights."
    }
  }
}

Write-Host ""
Write-Host "Done. Check anytime with:  .\setup-scheduler.ps1 -Status"
Write-Host "Remove with:               .\setup-scheduler.ps1 -Remove"
Show-Status

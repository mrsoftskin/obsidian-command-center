# Runs every refresh script in sequence. Wire this to Task Scheduler (or run it
# from the "Sync vault" tile) to keep the whole dashboard current.
$ErrorActionPreference = "Continue"
$here = $PSScriptRoot

Write-Host "== Command Center refresh =="
foreach ($s in @(
    "refresh-projects.ps1",
    "refresh-sessions.ps1",
    "refresh-actions.ps1",
    "refresh-usage.ps1",
    "refresh-news.ps1",
    "refresh-calendar.ps1",
    "refresh-gmail.ps1",
    # Last: the briefing summarises whatever the scripts above just wrote.
    "refresh-briefing.ps1"
  )) {
  Write-Host "- $s"
  try { & (Join-Path $here $s) } catch { Write-Host "  ERROR: $($_.Exception.Message)" }
}
Write-Host "== done =="

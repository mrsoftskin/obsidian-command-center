# Network refresh: RSS/YouTube feeds and the Google APIs. Run hourly, not every
# few minutes - refresh-news alone fans out to ~28 feeds per run.
$ErrorActionPreference = "Continue"
$here = $PSScriptRoot

# refresh-briefing runs last: it reads the files the three above just wrote.
foreach ($s in @("refresh-news.ps1", "refresh-calendar.ps1", "refresh-gmail.ps1", "refresh-briefing.ps1")) {
  try { & (Join-Path $here $s) } catch { Write-Host "  ERROR in ${s}: $($_.Exception.Message)" }
}

# Fast refresh: safe to run often (every ~10 minutes). Scans the vault and your
# git repos, re-rolls the Claude usage cache, and reads live Claude Code activity.
#
# Everything here is local except refresh-limits, which makes ONE sub-second API
# probe to read the plan's rate-limit headers. That is deliberate: the 5-hour
# session window is the entire point of the limits card, so parking it in the
# 60-minute slow group would make it useless. It is nothing like the slow group's
# ~28 RSS feeds plus Google API calls, which is what the local-only rule was for.
$ErrorActionPreference = "Continue"
$here = $PSScriptRoot

foreach ($s in @(
    "refresh-projects.ps1",
    "refresh-actions.ps1",
    "refresh-sessions.ps1",
    "refresh-sessions-live.ps1",
    "refresh-usage.ps1",
    "refresh-limits.ps1"
  )) {
  try { & (Join-Path $here $s) } catch { Write-Host "  ERROR in ${s}: $($_.Exception.Message)" }
}

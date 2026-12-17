# Populates calendar.json from the Google Calendar API (read-only).
#
# One-time setup:  node scripts\lib\google-auth.mjs   (same login as Gmail)
# Tune which calendars appear via scripts\calendar-config.json.
. "$PSScriptRoot\_common.ps1"

$env:CC_DATA_DIR = Get-DataDir
& node (Join-Path $PSScriptRoot "lib\calendar.mjs")
# See refresh-gmail.ps1: capture at once, and treat a $null code as "node missing".
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 127 }
if ($code -eq 2) {
  Write-Host "  Google is not authorised yet. Run: node scripts\lib\google-auth.mjs"
} elseif ($code -ne 0) {
  Write-Host "  refresh-calendar failed (exit $code)"
}
exit $code

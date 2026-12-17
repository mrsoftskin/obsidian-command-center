# Populates gmail-highlights.json via the Gmail API (read-only scope).
#
# One-time setup:  node scripts\lib\google-auth.mjs
# The refresh token lives in %LOCALAPPDATA%\CommandCenter\, never in the vault.
# Tune what shows up by editing scripts\gmail-config.json.
. "$PSScriptRoot\_common.ps1"

$env:CC_DATA_DIR = Get-DataDir
& node (Join-Path $PSScriptRoot "lib\gmail.mjs")
# Capture immediately: any later command overwrites $LASTEXITCODE. It is also
# $null when `node` is not on PATH, and `exit $null` would report success.
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 127 }
if ($code -eq 2) {
  Write-Host "  Gmail is not authorised yet. Run: node scripts\lib\google-auth.mjs"
} elseif ($code -ne 0) {
  Write-Host "  refresh-gmail failed (exit $code)"
}
exit $code

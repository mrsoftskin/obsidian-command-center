# Builds usage.json from the local Claude Code session logs (~/.claude/projects).
# Delegates to Node: the logs are hundreds of MB and PowerShell 5.1 is far too
# slow to stream them. Node is already required to build the plugin.
. "$PSScriptRoot\_common.ps1"

$env:CC_DATA_DIR = Get-DataDir
$script = Join-Path $PSScriptRoot "lib\usage.mjs"

Write-Host "  aggregating Claude usage (first run parses everything, later runs use the cache)..."
& node $script
# Capture at once ($LASTEXITCODE is clobbered by the next command) and treat a
# $null code as "node not on PATH" so the failure is not reported as success.
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 127 }
if ($code -ne 0) { Write-Host "  refresh-usage failed (exit $code)" }
exit $code

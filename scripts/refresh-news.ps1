# Builds a personalised, tiered news + YouTube feed (news.json).
# Delegates to Node: it needs concurrent HTTP, Atom/RSS parsing, and YouTube
# channel resolution, all of which are painful in Windows PowerShell 5.1.
#
# Tune your feed by editing scripts\news-sources.json.
. "$PSScriptRoot\_common.ps1"

$env:CC_DATA_DIR = Get-DataDir
$script = Join-Path $PSScriptRoot "lib\news.mjs"

Write-Host "  fetching feeds and videos..."
& node $script
# See refresh-usage.ps1 for why this is captured and $null-guarded.
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 127 }
if ($code -ne 0) { Write-Host "  refresh-news failed (exit $code)" }
exit $code

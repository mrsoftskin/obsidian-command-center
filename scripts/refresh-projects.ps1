# Builds project-board.json + scorecard.json: vault folder scan enriched with
# real git status from the mapped code repos (scripts\project-repos.json).
# Read-only on both the vault and every repo.
. "$PSScriptRoot\_common.ps1"

$env:CC_DATA_DIR = Get-DataDir
$env:CC_VAULT = $script:Vault
& node (Join-Path $PSScriptRoot "lib\projects.mjs")
# See refresh-usage.ps1 for why this is captured and $null-guarded.
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 127 }
if ($code -ne 0) { Write-Host "  refresh-projects failed (exit $code)" }
exit $code

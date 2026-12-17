# Writes the daily briefing card (briefing.json) using the LOCAL Ollama model.
#
# Reads the JSON the other refresh scripts already produced, so run this LAST.
# Nothing leaves the machine: inference happens on the local GPU. If Ollama is
# not running the script still writes the card, with the computed counts and a
# note explaining why the prose is missing.
. "$PSScriptRoot\_common.ps1"

$env:CC_DATA_DIR = Get-DataDir
$script = Join-Path $PSScriptRoot "lib\briefing.mjs"

Write-Host "  asking the local model for a briefing..."
& node $script
if ($LASTEXITCODE -ne 0) { Write-Host "  refresh-briefing failed (exit $LASTEXITCODE)" }

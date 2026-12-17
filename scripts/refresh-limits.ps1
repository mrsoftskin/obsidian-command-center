# Writes limits.json: Claude plan usage for the 5-hour session window and the
# 7-day window.
#
# Thin wrapper around lib\limits.mjs (Node) for the same reason as the other
# lib-backed refreshes: the plugin's runner only spawns refresh-*.ps1, and this
# needs fetch().
#
# The numbers come from `anthropic-ratelimit-unified-*` response headers on a
# deliberately tiny probe request - there is no local file, no `claude usage`
# subcommand, and count_tokens returns no rate-limit headers. See lib\limits.mjs.

$ErrorActionPreference = "Stop"
Write-Host "refresh-limits"
& node (Join-Path $PSScriptRoot "lib\limits.mjs")

# Writes live-sessions.json: which projects Claude Code is actively working in,
# from the mtimes of ~/.claude/projects/<encoded-cwd>/*.jsonl.
#
# Distinct from refresh-sessions.ps1, which archives what you HAVE worked on from
# the vault transcripts. This one is the live signal, and is cheap enough
# (one readdir + stat per project folder) to run on the fast cadence.

$ErrorActionPreference = "Stop"
Write-Host "refresh-sessions-live"
& node (Join-Path $PSScriptRoot "lib\live-sessions.mjs")

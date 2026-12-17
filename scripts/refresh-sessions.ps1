# Builds recent-sessions.json from the auto-archived Claude Code transcripts in
# each Projects/<name>/Conversations/ folder. Pure PowerShell, read-only.
. "$PSScriptRoot\_common.ps1"
$ErrorActionPreference = "Stop"

$Take = 8
$projectsRoot = Join-Path $script:Vault "Projects"

$files = Get-ChildItem -Path $projectsRoot -Recurse -File -Filter *.md -ErrorAction SilentlyContinue |
  Where-Object { $_.DirectoryName -match "\\Conversations$" } |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First $Take

$sessions = @()
foreach ($f in $files) {
  # Project = the top-level folder under Projects/.
  $rel = $f.FullName.Substring($projectsRoot.Length).TrimStart('\')
  $project = ($rel -split '\\')[0]

  # Title = first markdown H1, else the filename. Read as UTF-8 (.NET default)
  # so non-ASCII titles are not mangled by PS 5.1's Windows-1252 default.
  $title = $f.BaseName
  $content = [System.IO.File]::ReadAllText($f.FullName)
  if ($content -match '(?m)^\#\s+(.+)$') { $title = $Matches[1].Trim() }

  $vaultRel = "Projects/" + ($rel -replace '\\', '/')
  $vaultRel = $vaultRel -replace '\.md$', ''

  $sessions += [ordered]@{
    project = $project; title = $title
    when = $f.LastWriteTime.ToString("o"); path = $vaultRel
  }
}

Write-JsonFile ([ordered]@{ generatedAt = (Now-Iso); sessions = @($sessions) }) "recent-sessions.json"
Write-Host "refresh-sessions: $($sessions.Count) recent sessions."

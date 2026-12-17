# Shared helpers for the Command Center refresh scripts.
# Dot-source this at the top of each script:  . "$PSScriptRoot\_common.ps1"

$script:Vault = if ($env:CC_VAULT) { $env:CC_VAULT } else { "C:\path\to\your\vault" }

# CC_DATA_DIR is honoured by every Node script, so the PowerShell side has to
# honour it too - otherwise pointing a test run at a scratch directory still
# wrote action-queue.json and recent-sessions.json into the live vault.
$script:DataDir = if ($env:CC_DATA_DIR) {
  $env:CC_DATA_DIR
} else {
  Join-Path $Vault ".obsidian\plugins\command-center\data"
}

function Get-DataDir {
  if (-not (Test-Path $script:DataDir)) {
    New-Item -ItemType Directory -Force -Path $script:DataDir | Out-Null
  }
  return $script:DataDir
}

# Writes an object as pretty JSON, UTF-8 WITHOUT BOM (Obsidian/JSON.parse safe).
function Write-JsonFile {
  param([Parameter(Mandatory)] $Object, [Parameter(Mandatory)] [string] $Name)
  $path = Join-Path (Get-DataDir) $Name
  $json = $Object | ConvertTo-Json -Depth 10
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($path, $json, $enc)
  Write-Host "  wrote $Name"
}

function Now-Iso { (Get-Date).ToString("o") }

# NOTE: to force a value to a JSON array for 0/1-element collections, wrap it
# inline at the ConvertTo-Json call site with @( ... ). Do NOT route it through a
# helper function: a function enumerates its output on return and unwraps the
# single-element array, so ConvertTo-Json then emits an object instead of [ ].

# Runs headless Claude with a JSON-only prompt, extracts the JSON, validates it,
# and writes it ONLY if it parses. A failed/empty run leaves the old file intact
# so the card keeps showing last-known-good data instead of an error.
#
# NOTE ON AUTH: these use the claude.ai Google connectors (Gmail / Calendar).
# Those are tied to your claude.ai login and may NOT be present in a headless
# `claude -p` run. If a card stops updating, run the prompt once interactively
# to confirm the connector is reachable from the CLI, or adjust -Tools.
function Save-ClaudeJson {
  param(
    [Parameter(Mandatory)] [string] $Prompt,
    [Parameter(Mandatory)] [string] $Tools,
    [Parameter(Mandatory)] [string] $Name
  )
  Write-Host "  querying Claude for $Name ..."
  $raw = & claude -p $Prompt --allowedTools $Tools 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $raw) {
    Write-Host "  Claude returned nothing for $Name (kept existing file)."
    return
  }
  $text = ($raw -join "`n").Trim()
  # Strip ```json ... ``` fences if the model added them.
  $text = $text -replace '(?s)^```[a-zA-Z]*\s*', '' -replace '(?s)\s*```$', ''
  # Grab the outermost JSON object if there is surrounding prose.
  $start = $text.IndexOf('{'); $end = $text.LastIndexOf('}')
  if ($start -ge 0 -and $end -gt $start) { $text = $text.Substring($start, $end - $start + 1) }
  try {
    $null = $text | ConvertFrom-Json
  } catch {
    Write-Host "  Claude output for $Name was not valid JSON (kept existing file)."
    return
  }
  $path = Join-Path (Get-DataDir) $Name
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($path, $text, $enc)
  Write-Host "  wrote $Name"
}

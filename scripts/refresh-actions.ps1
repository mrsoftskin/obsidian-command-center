# Builds action-queue.json from unchecked "- [ ]" tasks in your project notes.
# Pure PowerShell, read-only. Excludes Code Graph dumps and Conversations.
. "$PSScriptRoot\_common.ps1"
$ErrorActionPreference = "Stop"

# How many tasks the card carries. The full count is reported separately, so a
# cap never silently understates how much is actually open.
$Cap = if ($env:CC_ACTION_CAP) { [int]$env:CC_ACTION_CAP } else { 40 }
$projectsRoot = Join-Path $script:Vault "Projects"

# Obsidian Tasks priority emoji, built from code points so this file stays pure
# ASCII. Windows PowerShell 5.1 decodes a BOM-less script as ANSI, which would
# mangle raw emoji literals and make the -match checks silently never fire.
$EmojiHigh = [System.Char]::ConvertFromUtf32(0x23EB)  # up double triangle
$EmojiLow = [System.Char]::ConvertFromUtf32(0x1F53D)  # down button

$notes = Get-ChildItem -Path $projectsRoot -Recurse -File -Filter *.md -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "\\Code Graph\\" -and $_.FullName -notmatch "\\Conversations\\" }

$vaultRootLen = $script:Vault.Length

$items = @()
foreach ($f in $notes) {
  $rel = $f.FullName.Substring($projectsRoot.Length).TrimStart('\')
  $project = ($rel -split '\\')[0]

  # Vault-relative POSIX path, which is what Obsidian's vault API expects when
  # the plugin reads the note back to tick a task off.
  $vaultPath = $f.FullName.Substring($vaultRootLen).TrimStart('\') -replace '\\', '/'

  # Read as UTF-8 (.NET default) so em-dashes / accents / emoji survive. Windows
  # PowerShell 5.1's Select-String/Get-Content would mis-decode as Windows-1252.
  $content = [System.IO.File]::ReadAllText($f.FullName)
  $lines = $content -split "`r?`n"
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $line = $lines[$i]
    if ($line -notmatch '^\s*[-*]\s+\[ \]\s+(.+)$') { continue }
    $text = $Matches[1].Trim()
    if (-not $text) { continue }

    # Priority ladder, first match wins.
    #
    # The old version was two keyword tests (urgent/asap/blocker vs
    # someday/later) and NOTHING ELSE, so every one of the 25 open tasks came out
    # "med": the sort became a no-op and every icon rendered identically. These
    # rules are built from how the tasks are actually written - severity codes
    # from audit docs (SECURITY_AUDIT L-6, TEST_SUITE_PLAN M7), explicit
    # deferrals ("watch item only", "do NOT start ... until"), and security /
    # housekeeping vocabulary.
    $priority = "med"

    if ($text.Contains($EmojiHigh)) {
      # An explicit Obsidian Tasks marker is the author speaking; nothing infers over it.
      $priority = "high"
    }
    elseif ($text.Contains($EmojiLow)) {
      $priority = "low"
    }
    elseif ($text -match '(?i)\b(urgent|asap|blocker|immediately)\b' -or $text -match '!!') {
      $priority = "high"
    }
    elseif ($text -match '(?i)(watch item|do not start|don''t start|someday|nice to have|revisit if|revisit when|optional\b|when .{0,40}(outgrows|grows))') {
      # Explicitly deferred by the note itself - the strongest low signal there is.
      $priority = "low"
    }
    elseif ($text -match '(?i)\b([HC])-?\d+\b' -and $text -match '(?i)(AUDIT|PLAN|AUDIT|AUDIT)') {
      # Severity-coded audit finding: H-3 / C2 = high or critical.
      $priority = "high"
    }
    elseif ($text -match '(?i)\bL-?\d+\b' -and $text -match '(?i)(AUDIT|PLAN|BACKLOG|RUNBOOK)') {
      $priority = "low"
    }
    elseif ($text -match '(?i)(root account|break-glass|\bMFA\b|\bFIDO2\b|secret scanning|push protection|credential|\bRCE\b|data loss|prod(uction)? outage)') {
      # Account-takeover / prod-integrity class. Rare, and always worth surfacing.
      $priority = "high"
    }
    elseif ($text -match '(?i)\b(minors?|tidiness|hygiene|cleanup|clean up|dead code|cosmetic|nit)\b') {
      $priority = "low"
    }

    $status = if ($text -match '(?i)\bblocked\b') { "blocked" } else { "todo" }

    $items += [ordered]@{
      # file/line/raw let the dashboard tick the task off in the source note.
      # `raw` is the verification key: the plugin re-reads the note and refuses
      # to write unless that exact line is still there, so an edit since the last
      # scan can never make it check the wrong box.
      # The note is the useful grouping axis, not the project: in practice every
      # task lives under one project but is spread across a handful of notes,
      # and a 116-item master backlog is a very different thing from 10 items
      # captured in a founder meeting.
      note     = $f.BaseName
      id       = "$vaultPath#$i"
      title    = $text
      project  = $project
      priority = $priority
      status   = $status
      file     = $vaultPath
      line     = $i
      raw      = $line
    }
  }
}

# High priority first, blocked ahead of todo.
$order = @{ high = 0; med = 1; low = 2 }
$totalOpen = @($items).Count
$ranked = $items |
  Sort-Object @{ Expression = { $order[$_.priority] } }, @{ Expression = { if ($_.status -eq "blocked") { 0 } else { 1 } } }

# Real totals per note and per priority, counted BEFORE the cap so the card's
# filter chips report what exists rather than what survived the cut.
#
# Counted with an explicit loop, not Group-Object: these items are ordered
# dictionaries, and Group-Object -Property looks for a PSObject *property*, so
# it silently grouped all 134 under the empty string.
$noteTotals = @{}
$priorityTotals = @{}
$blockedTotal = 0
foreach ($it in $ranked) {
  $n = [string]$it.note
  $p = [string]$it.priority
  if ($noteTotals.ContainsKey($n)) { $noteTotals[$n] += 1 } else { $noteTotals[$n] = 1 }
  if ($priorityTotals.ContainsKey($p)) { $priorityTotals[$p] += 1 } else { $priorityTotals[$p] = 1 }
  if ($it.status -eq "blocked") { $blockedTotal += 1 }
}

# Round-robin the cap across notes so one oversized backlog cannot fill every
# slot (the master backlog alone holds 116 of the 134). Each note keeps its own
# priority order; this only interleaves which ones get picked.
$buckets = @{}
foreach ($it in $ranked) {
  $n = [string]$it.note
  if (-not $buckets.ContainsKey($n)) { $buckets[$n] = New-Object System.Collections.ArrayList }
  [void]$buckets[$n].Add($it)
}
$noteNames = $buckets.Keys | Sort-Object   # deterministic: hashtable order is not
$picked = New-Object System.Collections.ArrayList
$round = 0
while ($picked.Count -lt $Cap) {
  $addedThisRound = $false
  foreach ($n in $noteNames) {
    if ($picked.Count -ge $Cap) { break }
    if ($round -lt $buckets[$n].Count) {
      [void]$picked.Add($buckets[$n][$round])
      $addedThisRound = $true
    }
  }
  if (-not $addedThisRound) { break }
  $round++
}

# Re-sort the selection so the card still leads with what matters.
$items = $picked |
  Sort-Object @{ Expression = { $order[$_.priority] } }, @{ Expression = { if ($_.status -eq "blocked") { 0 } else { 1 } } }

Write-JsonFile ([ordered]@{
    generatedAt   = (Now-Iso)
    totalOpen     = $totalOpen
    byNote        = $noteTotals
    byPriority    = $priorityTotals
    blockedTotal  = $blockedTotal
    items         = @($items)
  }) "action-queue.json"
Write-Host "refresh-actions: $(@($items).Count) shown of $totalOpen open across $($noteTotals.Keys.Count) note(s); $($priorityTotals['high']) high, $blockedTotal blocked."

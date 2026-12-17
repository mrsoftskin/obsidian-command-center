# Command Center

A Claude Code "command center" dashboard for Obsidian, inspired by
[handrovermeulen/Obsidian-Dashboard](https://github.com/handrovermeulen/Obsidian-Dashboard).
It renders a dedicated, app-like pane with live project status (incl. real git
status), a Claude token-usage card built from your local session logs, a
personalised tiered news + YouTube feed, an action queue, Gmail highlights,
Google Calendar, a skills launcher, and recent Claude sessions.

**New to this repo? Start with [SETUP.md](SETUP.md)** for a linear, copy-paste
walkthrough from clone to a working dashboard. This file is the technical
reference — architecture, data contracts, extension points.

This folder is the **dev workspace** — keep it outside your Obsidian vault so
`node_modules` never gets swept into a sync tool. The build ships compiled
output into the vault's plugin folder; see SETUP.md for exactly how to point
it at your own vault.

## Architecture

```
Refresh script  ->  writes JSON  ->  plugin polls + renders card
(PowerShell shim                      (Preact, in a dedicated
 -> Node)          data/*.json        Obsidian ItemView pane)
```

- **Frontend:** TypeScript + Preact, bundled with esbuild into a single
  CommonJS `main.js`. No Tailwind, no runtime deps beyond Preact. Styling is a
  hand-authored fixed dark theme (`styles.css`) that deliberately does NOT follow
  the Obsidian theme, so the look is stable like the reference video.
- **Data:** the plugin reads JSON files from its own
  `.obsidian/plugins/command-center/data/` folder and re-reads them on an
  interval (default 20s). It never writes them — the refresh scripts do.
- **Backend:** thin PowerShell wrappers in `scripts/` (the plugin's script
  runner only allows `refresh-*.ps1`) delegating to Node scripts in
  `scripts/lib/` for anything that needs real parsing, HTTP, or git — 5.1 is
  the wrong tool for streaming hundreds of MB of logs or hitting an API.
  Calendar and Gmail use the Google APIs directly with their own OAuth
  (see below), not the claude.ai MCP connectors — those are unreachable from
  a headless `claude -p` run (verified: `claude mcp list` shows them
  connected, but a non-interactive session sees zero MCP tools).

## Build

```powershell
npm install
npm run dev      # watch mode: rebuilds on save, ships to the vault plugin dir
npm run build    # one-off production build (minified)
npm run typecheck
```

Output goes to
`C:\path\to\your\vault\.obsidian\plugins\command-center\`
(`main.js`, `styles.css`, `manifest.json`). Override the target with the
`OBSIDIAN_PLUGIN_DIR` env var if the vault moves.

After a build, **reload Obsidian** (Ctrl+R, or toggle the plugin off/on in
Settings -> Community plugins) to pick up the new `main.js`. The plugin is
already enabled in `community-plugins.json`.

Open it via the ribbon icon (grid) or the command palette:
**"Open Command Center"**. Settings (operator name, tagline, data folder,
scripts folder, refresh interval) live under Settings -> Command Center.

## Data files (the contract)

Each card reads one JSON file from the data folder. Every file carries
`generatedAt` (ISO-8601) so cards show freshness and a "stale" dot. See
`src/types.ts` for the exact shapes.

| File | Card | Written by |
|------|------|------------|
| `scorecard.json` | KPI row | refresh-projects |
| `project-board.json` | Project Board | refresh-projects |
| `action-queue.json` | Action Queue | refresh-actions |
| `recent-sessions.json` | Recent Claude Sessions | refresh-sessions |
| `news.json` | News & Signals | refresh-news (feeds + YouTube) |
| `usage.json` | Claude Usage | refresh-usage (local Claude logs) |
| `briefing.json` | Briefing | refresh-briefing (local Ollama model) |
| `calendar.json` | Calendar | refresh-calendar (Google Calendar API) |
| `gmail-highlights.json` | Email Highlights | refresh-gmail (Gmail API) |
| `skills.json` | Skills launcher | hand-edited config |
| `limits.json` | Plan Limits (tablet) | refresh-limits (plan rate-limit headers) |
| `live-sessions.json` | Live Sessions (tablet) | refresh-sessions-live (`~/.claude` mtimes) |

## Plan limits (`limits.json`)

`refresh-limits.ps1` runs `scripts/lib/limits.mjs` and reports how much of the
Max plan's **5-hour session window** and **7-day window** is used, so the tablet
answers "how much have I got left" without running `/usage` on the desktop.

There is no local source for this. `~/.claude` stores no usage state, the
transcripts log no rate-limit data, there is no `claude usage` subcommand, and
`/v1/messages/count_tokens` returns no rate-limit headers. The numbers exist only
as `anthropic-ratelimit-unified-*` headers on a real inference call, so the
script makes one deliberately tiny probe (Haiku, `max_tokens: 1`, one character
in) and reads the headers off the response.

Two things worth knowing:

- **The windows are account-wide, not per-model.** The same 5h/7d claims come
  back whichever model is probed, and Anthropic exposes no separate Opus/Fable
  weekly percentage in these headers — so this cannot report one.
  `binding` names which window is currently the constraint.
- **It authenticates with the Claude Code OAuth token** from
  `~/.claude/.credentials.json`, strictly read-only — it never writes, refreshes,
  or rotates that file. Claude Code refreshes the token itself in normal use.
  If the token has expired the script says so and leaves the previous
  `limits.json` in place rather than clobbering it.

Because the 5-hour window is the whole point, this runs in `refresh-fast`
(~10 min) rather than the hourly slow group — the one exception to that group
being local-only.

## Live sessions (`live-sessions.json`)

`refresh-sessions-live.ps1` runs `scripts/lib/live-sessions.mjs`, which reads the
mtimes of `~/.claude/projects/<encoded-cwd>/*.jsonl` to report which projects
Claude Code is working in **right now**. Every message touches the transcript, so
newest-mtime is an accurate liveness signal with a crisp active/idle boundary.

Distinct from `recent-sessions.json`, which is built from the vault's archived
transcripts and answers "what did I work on". The real working directory is read
from the `cwd` field *inside* the transcript rather than decoded from the folder
name — that encoding maps `\`, `:` and spaces all to `-`, so it cannot be
reversed unambiguously. Note `cwd` first appears a few lines in, after the
opening `operation` records.

This must run **before** `refresh-projects`, which reads the file to decide which
projects count as active (see below).

## Project board (git status)

`refresh-projects.ps1` runs `scripts/lib/projects.mjs`. It scans the vault's
`Projects/` folders and, for any project mapped in **`scripts/project-repos.json`**,
enriches it with real read-only git status: branch, upstream, ahead/behind,
uncommitted-file count, and the last commit. Status prefers real signal over
mtime (uncommitted work or unpushed commits beat a stale "active" from a recent
note edit).

Each project with a mapped repo gets three launcher buttons on hover: open a
Claude Code session there (Windows Terminal), open it in VS Code, or reveal it
in Explorer — see `{ "type": "vscode" | "claude" | "reveal", "path": "..." }`
in `src/runner.ts`.

**`status` and `activeNow` are separate fields, deliberately.** `status` is a
priority ladder where git signal wins, so a repo with uncommitted work reports
`"3 uncommitted"` and never reaches the `"active"` rung. The scorecard's active
count therefore must NOT be `status === "active"` — computed that way it read
**0 while three repos were in active use**, because having changes in a repo is
what disqualified it. `activeNow` is computed independently from three signals,
any of which counts: a live Claude session (`live-sessions.json`), a commit in
the last 3 days, or a vault note edited in the last 3 days. The live-session
signal is the one that matters most — a repo you are coding in right now has no
new commit yet and no touched note.

Each scorecard stat also carries an `items` array naming what it counted, so a
card can expand "4 unpushed" into which four.

## Claude usage card

`refresh-usage.ps1` runs `scripts/lib/usage.mjs` (Node, not PowerShell - the logs
are hundreds of MB). It streams `~/.claude/projects/**/*.jsonl`, dedupes by
assistant `message.id` (the same message is written more than once per file, so
counting raw lines double-counts), buckets by **local** day, and prices each
message at current rates including the 5m/1h cache-write split. A per-file cache
keyed by (mtime, size) means the first run takes ~4s and later runs ~0.25s.
Bump `CACHE_VERSION` in that file whenever the row shape or bucketing changes.

Cost is labelled "API-equivalent" on purpose: on a Max plan it is what the same
tokens would have cost on the API, not what you were billed.

## Personalised news + YouTube

`refresh-news.ps1` runs `scripts/lib/news.mjs`. Edit **`scripts/news-sources.json`**
to tune the feed - that is the only file you should need to touch. Each source is
one of:

- `"rss": "<url>"` - a direct RSS/Atom feed
- `"q": "<query>"` - a Google News search (no API key needed)
- `"yt": "@handle"` - a YouTube channel (the handle is resolved to a channel id
  once and cached in `yt-channels.json`)

Items are scored by tier, keyword hits, recency, and - for tier 1 - a bonus for
headlines containing actual figures ("commentary without data is noise"). Each
tier has its own `cap` so tier 1 cannot starve the others, and `minVideos`
guarantees a floor of videos.

If a file is missing or invalid, its card shows an empty state and the rest of
the dashboard keeps working.

## Briefing card (local model)

`refresh-briefing.ps1` runs `scripts/lib/briefing.mjs`, which reads the JSON the
other refresh scripts already wrote and asks a **local Ollama model** for a short
read of the day. It runs last in both `refresh-all` and `refresh-slow`.

This one is deliberately local. The digest it builds contains mail subjects,
calendar entries and project state, none of which should go to a hosted API. The
model runs on this machine's GPU and nothing leaves the box.

Configure it in **`scripts/llm-config.json`**:

| Key | Meaning |
|---|---|
| `enabled` | Set false to skip generation entirely (the card still shows counts) |
| `host` | Ollama endpoint, default `http://127.0.0.1:11434` |
| `model` | Preferred tag from `ollama list` |
| `modelFallbacks` | Tried in order if `model` is not pulled. The first tag that exists wins, so pulling a faster build switches the pipeline over with no edit here |
| `numCtx` | Context window handed to the model (VRAM cost) |
| `cacheTtlHours` | Responses are cached by digest hash in `llm-cache.json` |

Env overrides for a one-off run: `CC_LLM_MODEL`, `CC_LLM_HOST`, `CC_LLM_DISABLE=1`.

Two properties worth preserving:

- **Numbers are computed in JS, never by the model.** `briefing.facts` (overdue
  actions, unread mail, dirty repos, the next meeting) is derived in
  `buildFacts()`. The model only writes prose, so it cannot invent a figure.
- **A dead model degrades, it does not break.** If Ollama is not running or the
  tag is not pulled, the script still writes `briefing.json` with the facts,
  `degraded: true`, and the reason. The card renders the counts and a quiet note.

The digest stamps every calendar row `TODAY` / `TOMORROW` / a dated weekday. A
bare "Mon 6:00 PM" reads as today to the model, which then reports a future event
as tonight's. The `focus` array also carries `minItems` in its schema: without a
floor the model intermittently satisfies the schema with `"focus": []`.

## Google auth (Gmail + Calendar)

One OAuth **Desktop app** client with two read-only scopes covers both. Run once:

```powershell
node scripts\lib\google-auth.mjs
```

It reuses a stored client id/secret if present, opens your browser, and writes the
refresh token to `%LOCALAPPDATA%\CommandCenter\google-credentials.json` -
deliberately **outside** the OneDrive-synced vault.

- Gmail requests `format=metadata`, so Google returns headers plus Gmail's
  one-line `snippet` — never the full message body. Be aware the snippet *is*
  derived from the body (it is the preview line Gmail shows in the inbox list),
  and it is written into `gmail-highlights.json` inside the vault. If that is
  more than you want synced, drop the `snippet` field in `scripts/lib/gmail.mjs`.
  Filter which threads appear at all via `scripts\gmail-config.json`.
- Calendar uses the API with `singleEvents=true`, so Google expands recurring
  events server-side with correct timezones. Filter via `scripts\calendar-config.json`.
- **If the OAuth consent screen is left in "Testing", Google expires the refresh
  token every 7 days.** Publishing the app (Google Auth Platform -> Audience ->
  Publish app) removes that. Until then, re-run `google-auth.mjs` when the cards
  stop updating; `google.mjs` detects the `invalid_grant` and says so explicitly
  rather than failing silently.

## Auto-refresh (scheduled tasks)

```powershell
scripts\setup-scheduler.ps1           # install
scripts\setup-scheduler.ps1 -Status   # check state / last result
scripts\setup-scheduler.ps1 -Remove   # uninstall
```

Two tasks, split by cost:

| Task | Every | Runs | Network |
|---|---|---|---|
| `CommandCenter-Fast` | 10 min | `refresh-fast.ps1` (projects, actions, sessions, usage) | no |
| `CommandCenter-Slow` | 60 min | `refresh-slow.ps1` (news, calendar, gmail, briefing) | yes |

They run hidden, as you, only while logged on (so no stored password), and
`refresh-news` alone fans out to ~28 feeds - which is why it is not on the 10
minute cadence.

## Refresh scripts

```powershell
# run everything once
scripts\refresh-all.ps1

# or the split groups the scheduler uses (see Auto-refresh above)
scripts\refresh-fast.ps1   # local only: projects, actions, sessions, usage
scripts\refresh-slow.ps1   # network: news, calendar, gmail

# or individually
scripts\refresh-projects.ps1
scripts\refresh-actions.ps1
scripts\refresh-sessions.ps1
scripts\refresh-usage.ps1
scripts\refresh-news.ps1
scripts\refresh-calendar.ps1
scripts\refresh-gmail.ps1
scripts\refresh-briefing.ps1   # run LAST: it reads what the others wrote
```

They target the vault named by `$env:CC_VAULT` (falls back to a hardcoded
default in `_common.ps1` — change that default for your own setup, or always
set the env var).

## Tablet view (iPad as a second screen)

A read-only, glanceable rendering of the plan limits, usage, scorecard, live
Claude sessions and repo status, served over the LAN so an iPad can sit next to
the desk as an ambient monitor. The headline card is **Plan Limits** — the
5-hour and 7-day windows with reset countdowns, which is the thing worth having
on a second screen while you work.

Tapping a scorecard tile expands it to show which projects it counted.

```powershell
npm run tablet          # build the client, then serve on port 7373
```

It prints the URL to open on the tablet, e.g. `http://192.168.7.52:7373/`.
Virtual adapters (Hyper-V, WSL, VirtualBox) are filtered out of that list —
they publish LAN-looking addresses the iPad can never reach.

**On the iPad:** open the URL in Safari, then Share -> *Add to Home Screen*. It
launches full-screen with no browser chrome, takes a Screen Wake Lock so it does
not black out mid-session (iOS 16.4+; below that, turn off Settings -> Display &
Brightness -> Auto-Lock), and repolls on wake. It re-reads the data every 20s and
dims rather than blanking if the desktop sleeps, so the last good numbers stay on
screen.

**Firewall.** Windows blocks the inbound port by default. Once, elevated:

```powershell
New-NetFirewallRule -DisplayName "Command Center tablet" -Direction Inbound `
  -Action Allow -Protocol TCP -LocalPort 7373 -Profile Private
```

**Options** (all env vars):

| Var | Default | Meaning |
|---|---|---|
| `CC_TABLET_PORT` | `7373` | listen port |
| `CC_TABLET_HOST` | `0.0.0.0` | bind address; `127.0.0.1` makes it local-only |
| `CC_TABLET_TOKEN` | *(unset)* | require `?k=<token>`; sets a cookie so the iPad only types it once |
| `CC_VAULT` / `CC_DATA_DIR` | as `_common.ps1` | where the JSON is read from |

**Autostart** (optional, elevated — the server is otherwise just `npm run tablet`):

```powershell
scripts\setup-tablet-autostart.ps1            # install + start now
scripts\setup-tablet-autostart.ps1 -Status
scripts\setup-tablet-autostart.ps1 -Remove
```

The server is deliberately a **viewer only**: it reads the same `data/*.json` the
plugin reads and never writes them, and it spawns nothing. The refresh scripts
stay the only writers, so an open port on the LAN carries no code-execution
surface. Its client bundle is built separately from the plugin's
(`esbuild.web.mjs` -> `web/dist/app.js`, a browser IIFE rather than Obsidian CJS);
the two share `src/types.ts` and `src/util.ts` so the data contracts are defined
once.

Note the headline figure is **output tokens**, not total tokens. ~95% of the
token count is cache reads, so leading with it reads as "burned 5B tokens" when
the honest work-done number is two orders of magnitude smaller. Context volume
still gets a tile, labelled for what it is.

## Adding a card

1. Add the JSON shape to `src/types.ts` and the file name to `DATA_FILES` in
   `src/data.ts`.
2. Create `src/components/MyCard.tsx` (copy an existing card — they all follow
   the `Card` + `isReady()` + `EmptyState` pattern).
3. Render it in `src/app.tsx` inside the relevant tab.
4. Write a `scripts/refresh-mycard.ps1` that emits the JSON, and add it to
   `refresh-all.ps1`.

## Adding a launcher tile

Edit `data/skills.json`. Each tile has an `action`:

- `{ "type": "refresh" }` - re-read all data files now
- `{ "type": "script", "file": "refresh-all.ps1" }` - run a script (desktop only)
- `{ "type": "command", "command": "<obsidian-command-id>" }`
- `{ "type": "open", "path": "Projects/Example/00 - Index" }` - open a note
- `{ "type": "url", "url": "https://..." }`

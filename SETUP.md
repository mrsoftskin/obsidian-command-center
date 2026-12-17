# Setup guide

Step-by-step instructions to replicate this dashboard for yourself. Written for
Windows + PowerShell 5.1, since that's what every script here targets.
`README.md` is the technical reference (architecture, data contracts); this
file is the linear "get it running" path.

## 0. Prerequisites

| Tool | Check | Get it |
|---|---|---|
| Obsidian | any recent version | obsidian.md |
| Node.js 18+ | `node --version` | nodejs.org |
| Git | `git --version` | git-scm.com |
| Windows PowerShell 5.1 | built into Windows | — |

Optional, for the launcher tiles and richer project cards:

| Tool | Used for |
|---|---|
| [Claude Code CLI](https://code.claude.com) (`claude` on PATH) | Recent Sessions card, the "Claude" launcher button |
| [VS Code](https://code.visualstudio.com) (`code` on PATH) | the "Code" launcher button |
| [Windows Terminal](https://aka.ms/terminal) (`wt` on PATH) | the "Claude" button opens a `wt` tab; falls back to a plain `cmd` window if missing |

## 1. Clone and install

```powershell
git clone https://github.com/<you>/command-center.git
cd command-center
npm install
```

This folder is a **dev workspace** — keep it separate from your vault (don't
clone it *inside* the vault). The build ships compiled output *into* the
vault; the vault itself stays untouched otherwise.

## 2. Point it at your vault

Every script resolves the vault path the same way: `$env:CC_VAULT` if set,
else a hardcoded fallback. Set the env var once for your user so you never
have to pass it manually:

```powershell
[Environment]::SetEnvironmentVariable("CC_VAULT", "C:\path\to\your\vault", "User")
```

Restart your terminal after setting it. (Or just edit the fallback default in
`scripts\_common.ps1` and `esbuild.config.mjs` — either works, the env var is
cleaner if you ever move vaults.)

## 3. Build and install the plugin

```powershell
npm run build
```

This compiles `src/` to `main.js` and copies `main.js` + `styles.css` +
`manifest.json` into
`<your vault>\.obsidian\plugins\command-center\`, seeding
`data\*.json` from `seed\` on first run (synthetic example data, so the
dashboard looks alive before you configure anything real).

In Obsidian: **Settings → Community plugins** → turn off Restricted mode if
needed → find **Command Center** → enable it. Open it from the ribbon icon
(grid) or the command palette: **"Open Command Center"**.

For active development, use `npm run dev` instead — it watches `src/` and
rebuilds on save. Reload Obsidian (Ctrl+R) after each build to pick up the
new `main.js`.

## 4. Wire up the project board (optional but recommended)

Edit **`scripts\project-repos.json`** — map each vault project folder name to
its real code repo path on disk:

```json
{
  "repos": {
    "MyProject": "C:/code/my-project",
    "AnotherOne": "C:/code/another-one"
  }
}
```

Only projects listed here get git status (branch, dirty count, ahead/behind)
and the Claude/Code/reveal launcher buttons. Anything not listed still shows
up on the board from its vault notes alone, just without git enrichment.

Run it:

```powershell
scripts\refresh-projects.ps1
```

## 5. Claude usage card (zero setup)

Reads your local `~/.claude/projects/**/*.jsonl` session logs — nothing to
configure. First run parses everything (a few seconds even at hundreds of MB);
later runs use a per-file cache and finish in well under a second.

```powershell
scripts\refresh-usage.ps1
```

Cost shown is **API-equivalent**, not what you were billed — useful on a flat-rate
plan to see what the same usage would cost on pay-per-token.

## 6. Personalised news + YouTube feed

Edit **`scripts\news-sources.json`**. Group your sources into tiers (however
many you want — the shipped example uses 3), and each source is one of:

```jsonc
{ "name": "Some Blog", "rss": "https://example.com/feed.xml" }
{ "name": "Topic search", "q": "your search terms" }        // Google News, no API key
{ "name": "A YouTuber", "yt": "@theirhandle" }               // resolved + cached automatically
```

Each tier can set `cap` (max items from that tier) and the top-level config
sets `minVideos` (floor on how many videos survive the cut, so articles can't
crowd every video out). Run it:

```powershell
scripts\refresh-news.ps1
```

## 7. Gmail + Calendar (optional, ~10 minutes)

Both use one Google OAuth client with two read-only scopes. Skip this section
entirely if you don't want those cards — they degrade to an empty state.

### 7a. Create the OAuth client

1. [console.cloud.google.com](https://console.cloud.google.com) → create a
   project.
2. **APIs & Services → Library** → enable **Gmail API** and **Google Calendar
   API**.
3. **APIs & Services → OAuth consent screen** (or **Google Auth Platform →
   Audience** on the newer console) → **External** → fill in an app name and
   your email.
4. **Credentials → Create credentials → OAuth client ID → Desktop app** →
   create. Copy the **Client ID** and **Client secret** — you'll paste these
   into a local prompt in step 7b, not into any file or chat.
5. **Strongly recommended:** click **Publish app** on the consent screen. In
   "Testing" status, Google expires your refresh token every **7 days** and
   you'll have to redo step 7b weekly. Publishing removes that; you don't need
   Google's app *verification*, just the publish click. You'll see an
   "unverified app" warning when you authorize in step 7b — that's expected
   for your own app; click through it.

### 7b. Authorize

```powershell
node scripts\lib\google-auth.mjs
```

Paste the client ID and secret when prompted (the secret is masked as you
type). Your browser opens; approve read-only Gmail + Calendar access. The
refresh token is written to `%LOCALAPPDATA%\CommandCenter\google-credentials.json`
— **outside** any synced folder (OneDrive, Dropbox, iCloud, etc.) by design.
Never commit this file or paste its contents anywhere.

### 7c. Configure and run

Edit `scripts\gmail-config.json` (Gmail search query + subject/sender
exclusions) and `scripts\calendar-config.json` (which calendars to include,
days ahead, event exclusions) to taste, then:

```powershell
scripts\refresh-gmail.ps1
scripts\refresh-calendar.ps1
```

If you ever see `invalid_grant` in the output, your token expired (see the
Testing-status note above) — just re-run `google-auth.mjs`; it reuses your
stored client so you won't need to re-paste the secret.

## 8. Auto-refresh (recommended)

```powershell
scripts\setup-scheduler.ps1
```

Installs two hidden, logged-on-only scheduled tasks — no password stored:

| Task | Every | Runs |
|---|---|---|
| `CommandCenter-Fast` | 10 min | local only: projects, tasks, sessions, usage |
| `CommandCenter-Slow` | 60 min | network: news, calendar, gmail |

```powershell
scripts\setup-scheduler.ps1 -Status   # check last run / next run
scripts\setup-scheduler.ps1 -Remove   # uninstall cleanly
```

## 9. Customize the launcher tiles

Edit `<your vault>\.obsidian\plugins\command-center\data\skills.json` directly
(it's generated output, not tracked in this repo — edit it in place). Each
tile:

```json
{ "id": "unique-id", "label": "Button text", "description": "subtitle",
  "icon": "bolt", "accent": "#4c8dff",
  "action": { "type": "script", "file": "refresh-fast.ps1" } }
```

Action types: `refresh` (re-read data), `script` (run a `refresh-*.ps1` — the
plugin only allows that naming pattern, for safety), `open` (a vault note),
`url`, `command` (an Obsidian command id), `vscode` / `claude` / `reveal` (a
folder path — VS Code / a Claude Code session in Windows Terminal / Explorer).

## Troubleshooting

- **A card says "No data yet"** — its refresh script hasn't run. Run it
  manually and check the terminal output for errors.
- **Skills tiles look broken/overlapping** — reload Obsidian fully (not just
  Ctrl+R); this was an Obsidian button-styling conflict fixed early on, but a
  half-reloaded plugin can still show it once.
- **PowerShell shows mojibake / wrong characters** — a `.ps1` file was saved
  without a BOM and contains non-ASCII literals. Windows PowerShell 5.1 reads
  BOM-less scripts as Windows-1252; either add a UTF-8 BOM or keep the source
  pure ASCII (build any needed Unicode via `[char]::ConvertFromUtf32`).
- **A refresh script silently emits wrong JSON** — never route array output
  through a PowerShell helper *function*; PS unwraps a 1-element array when a
  function returns it. Build arrays inline with `@(...)` at the
  `ConvertTo-Json` call site.
- **`google-auth.mjs` opens the browser but nothing happens after approving**
  — check the terminal for the actual error; usually a mismatched or revoked
  client, or the port getting blocked by a firewall prompt you missed.

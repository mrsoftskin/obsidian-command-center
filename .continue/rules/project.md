---
name: Command Center conventions
alwaysApply: true
---

# Obsidian Command Center — house rules

Follow these. They are not preferences, they are things that break if ignored.

## Stack

- Frontend is **TypeScript + Preact**, bundled by esbuild into a single CJS `main.js`.
- **No runtime dependencies except `preact`.** Do not add a package to solve
  something a helper function can solve. No icon library (icons are inline SVG in
  `src/icons.tsx`), no date library (helpers live in `src/util.ts`).
- Refresh scripts are **plain Node ESM** (`scripts/lib/*.mjs`), also dependency
  free, behind thin PowerShell wrappers.

## Data flow (do not invert this)

Scripts in `scripts/` **write** JSON into the plugin's `data/` folder. Cards
**read** it and never write. The plugin polls that folder on an interval, because
it lives inside `.obsidian/` where Obsidian does not fire vault change events.
Polling is required, not a workaround.

Every data file carries `generatedAt` (ISO string). Shapes are declared in
`src/types.ts` and that file is the contract between the two halves.

## Cards

- A new card means: shape in `src/types.ts`, file name in `DATA_FILES` in
  `src/data.ts`, component in `src/components/`, placement in `src/app.tsx`,
  styles appended to `styles.css`.
- Wrap every card in `<Boundary>` and validate its own slot with `isReady()`.
- Coerce unknown JSON arrays through `asArr()`. A valid-but-wrong-shape file must
  degrade to an empty list, never throw during render.
- Use the `cc-` class prefix and the CSS variables at the top of `styles.css`
  (`--cc-surface`, `--cc-text-2`, `--cc-muted`, `--cc-warn`, ...). The theme is a
  fixed dark theme and deliberately does not follow the Obsidian theme.

## PowerShell 5.1 traps

Scripts run under Windows PowerShell 5.1, not 7.

- No `&&` or `||`. Use `;` and `if ($?) { }`.
- Write JSON with `[System.IO.File]::WriteAllText(path, json, UTF8Encoding($false))`.
  A BOM breaks `JSON.parse`.
- Never return an array from a PS helper function: it enumerates on return and
  unwraps single-element arrays, so `ConvertTo-Json` emits an object and the card
  crashes. Wrap inline at the call site: `@( ... )`.
- Keep script source pure ASCII.

## Local model

`scripts/lib/llm.mjs` talks to Ollama on this machine. Two invariants:

- **Numbers are computed in JS, never by the model.** The model writes prose only.
- **A dead model degrades, it does not break.** Every entry point returns null on
  failure and callers keep last-known-good data.

## Style

- No emojis anywhere. No em dashes in prose.
- Comments explain *why*, not *what*. Match the density of the surrounding file.
- After changing anything in `src/`, `npx tsc --noEmit` must pass.

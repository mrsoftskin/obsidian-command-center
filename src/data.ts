import { normalizePath } from "obsidian";
import type CommandCenterPlugin from "./main";

// The set of JSON files the dashboard knows how to render. Each maps to a card.
export const DATA_FILES = [
  "scorecard",
  "briefing",
  "action-queue",
  "project-board",
  "calendar",
  "gmail-highlights",
  "news",
  "recent-sessions",
  "skills",
  "usage",
  "limits",
  "live-sessions",
] as const;

export type DataName = (typeof DATA_FILES)[number];
export type DataBundle = Partial<Record<DataName, unknown>>;

/** Drop a leading UTF-8 BOM (PowerShell / some editors add one; JSON.parse rejects it). */
function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/**
 * Reads the dashboard's JSON data files from disk and keeps an in-memory copy.
 *
 * Data lives inside the plugin's own folder (`.obsidian/plugins/command-center/
 * data/`), which Obsidian does NOT emit vault change-events for. So we poll on
 * an interval, re-reading the (tiny) files and diffing raw text; listeners are
 * only notified when something actually changed. A transient read failure keeps
 * the last-known-good data rather than clobbering the card.
 */
export class DataStore {
  plugin: CommandCenterPlugin;
  data: DataBundle = {};
  private listeners = new Set<() => void>();
  private timer: number | null = null;
  private sig: Partial<Record<DataName, string | undefined>> = {};
  private present: Partial<Record<DataName, boolean>> = {};
  private fail: Partial<Record<DataName, number>> = {};
  private errSig: Partial<Record<DataName, string | undefined>> = {};
  private refreshing = false;
  private rerun = false;

  constructor(plugin: CommandCenterPlugin) {
    this.plugin = plugin;
  }

  dataDir(): string {
    // Always the plugin's own data folder — the refresh scripts write there too.
    return normalizePath(`${this.plugin.manifest.dir ?? ".obsidian/plugins/command-center"}/data`);
  }

  /** Registers a listener AND fires it once, so a subscriber that attaches after
   *  the initial load (Preact effects run deferred) still sees current data. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    fn();
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  private async ensureDir() {
    const adapter = this.plugin.app.vault.adapter;
    const dir = this.dataDir();
    try {
      if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
    } catch {
      /* best-effort */
    }
  }

  /** Single-flight: a trigger arriving mid-pass schedules exactly one trailing
   *  pass, so the newest on-disk state is always read without overlapping runs. */
  async refreshAll(): Promise<void> {
    if (this.refreshing) {
      this.rerun = true;
      return;
    }
    this.refreshing = true;
    try {
      do {
        this.rerun = false;
        await this.doRefresh();
      } while (this.rerun);
    } finally {
      this.refreshing = false;
    }
  }

  private async doRefresh(): Promise<void> {
    const adapter = this.plugin.app.vault.adapter;
    const dir = this.dataDir();
    let changed = false;

    for (const name of DATA_FILES) {
      const filePath = `${dir}/${name}.json`;
      try {
        const exists = await adapter.exists(filePath);
        if (!exists) {
          this.fail[name] = 0;
          this.errSig[name] = undefined;
          if (this.present[name] !== false) {
            this.data[name] = { missing: true };
            this.present[name] = false;
            this.sig[name] = undefined;
            changed = true;
          }
          continue;
        }

        const raw = await adapter.read(filePath);
        // A good read clears any pending transient-failure state.
        this.fail[name] = 0;
        this.errSig[name] = undefined;
        if (this.present[name] && this.sig[name] === raw) continue; // unchanged
        this.sig[name] = raw;
        this.present[name] = true;
        try {
          this.data[name] = JSON.parse(stripBom(raw));
        } catch {
          this.data[name] = { error: "invalid JSON" };
        }
        changed = true;
      } catch (e) {
        // Transient exists/read failure (OneDrive hydration, AV lock, EPERM):
        // keep last-known-good, force a real re-read next poll, and only surface
        // an error after it persists — and then only once (dedup by message).
        this.fail[name] = (this.fail[name] ?? 0) + 1;
        this.sig[name] = undefined;
        if (this.fail[name] >= 3) {
          const es = `err:${String(e)}`;
          if (this.errSig[name] !== es) {
            this.data[name] = { error: String(e) };
            this.errSig[name] = es;
            changed = true;
          }
        }
      }
    }

    if (changed) this.emit();
  }

  pollMs(): number {
    return Math.max(5, this.plugin.settings.pollSeconds || 20) * 1000;
  }

  async start(): Promise<void> {
    await this.ensureDir();
    await this.refreshAll();
    this.timer = window.setInterval(() => void this.refreshAll(), this.pollMs());
  }

  /** Rebuild the poll interval so a changed refresh-interval setting takes effect
   *  on a live view (no-op if not currently polling). */
  restart(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = window.setInterval(() => void this.refreshAll(), this.pollMs());
    }
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}

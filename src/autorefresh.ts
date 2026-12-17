import { Platform } from "obsidian";
import type CommandCenterPlugin from "./main";
import { runScript } from "./runner";

/**
 * Runs the refresh scripts on a timer from inside the plugin.
 *
 * Deliberately not Windows Task Scheduler: registering a task there needs admin
 * rights, and the dashboard only matters while Obsidian is open, so refreshing
 * when it is closed is pure waste. This also means "install" is just a setting.
 *
 * Two cadences, matching the two script groups:
 *   fast (refresh-fast.ps1) - local only: vault scan, git, Claude usage
 *   slow (refresh-slow.ps1) - network: RSS/YouTube, Calendar, Gmail, briefing
 */
export class AutoRefresh {
  private plugin: CommandCenterPlugin;
  private fastTimer: number | null = null;
  private slowTimer: number | null = null;
  lastFast: number | null = null;
  lastSlow: number | null = null;

  constructor(plugin: CommandCenterPlugin) {
    this.plugin = plugin;
  }

  private get s() {
    return this.plugin.settings;
  }

  /** (Re)build both timers from current settings. Safe to call repeatedly. */
  apply(): void {
    this.stop();
    if (!this.s.autoRefresh || !Platform.isDesktopApp) return;

    const fastMs = Math.max(2, this.s.autoRefreshFastMinutes || 10) * 60_000;
    const slowMs = Math.max(15, this.s.autoRefreshSlowMinutes || 60) * 60_000;

    this.fastTimer = window.setInterval(() => this.runFast(), fastMs);
    this.slowTimer = window.setInterval(() => this.runSlow(), slowMs);

    // Kick off shortly after load so a session that has been closed for a while
    // shows current data, without competing with Obsidian's own startup work.
    window.setTimeout(() => {
      if (this.s.autoRefresh) this.runFast();
    }, 20_000);
    if (this.s.autoRefreshSlowOnStart) {
      window.setTimeout(() => {
        if (this.s.autoRefresh) this.runSlow();
      }, 90_000);
    }
  }

  runFast(): void {
    this.lastFast = Date.now();
    runScript(this.plugin, "refresh-fast.ps1", [], { quiet: true });
  }

  runSlow(): void {
    this.lastSlow = Date.now();
    runScript(this.plugin, "refresh-slow.ps1", [], { quiet: true });
  }

  stop(): void {
    if (this.fastTimer !== null) window.clearInterval(this.fastTimer);
    if (this.slowTimer !== null) window.clearInterval(this.slowTimer);
    this.fastTimer = null;
    this.slowTimer = null;
  }
}

import { App, PluginSettingTab, Setting } from "obsidian";
import type CommandCenterPlugin from "./main";

export interface CommandCenterSettings {
  operatorName: string;
  tagline: string;
  scriptsFolder: string; // absolute path to the refresh scripts (for launcher tiles)
  pollSeconds: number;
  autoRefresh: boolean;
  autoRefreshFastMinutes: number; // local scan: vault, git, Claude usage
  autoRefreshSlowMinutes: number; // network: feeds, Google, briefing
  autoRefreshSlowOnStart: boolean;
}

export const DEFAULT_SETTINGS: CommandCenterSettings = {
  operatorName: "Carson",
  tagline: "softskyn // command center",
  scriptsFolder: "C:/path/to/command-center/scripts",
  pollSeconds: 20,
  autoRefresh: true,
  autoRefreshFastMinutes: 10,
  autoRefreshSlowMinutes: 60,
  autoRefreshSlowOnStart: true,
};

export class SettingsTab extends PluginSettingTab {
  plugin: CommandCenterPlugin;

  constructor(app: App, plugin: CommandCenterPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Operator name")
      .setDesc("Shown in the hero banner.")
      .addText((t) =>
        t.setValue(this.plugin.settings.operatorName).onChange(async (v) => {
          this.plugin.settings.operatorName = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Tagline")
      .setDesc("Sub-label under your name in the hero.")
      .addText((t) =>
        t.setValue(this.plugin.settings.tagline).onChange(async (v) => {
          this.plugin.settings.tagline = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Scripts folder")
      .setDesc("Absolute path to the refresh scripts, used by launcher tiles that run scripts.")
      .addText((t) =>
        t.setValue(this.plugin.settings.scriptsFolder).onChange(async (v) => {
          this.plugin.settings.scriptsFolder = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Refresh interval (seconds)")
      .setDesc("How often the dashboard re-reads its data files. Minimum 5.")
      .addText((t) =>
        t.setValue(String(this.plugin.settings.pollSeconds)).onChange(async (v) => {
          const n = parseInt(v, 10);
          const next = Number.isFinite(n) ? Math.max(5, n) : 20;
          if (next === this.plugin.settings.pollSeconds) return;
          this.plugin.settings.pollSeconds = next;
          await this.plugin.saveSettings();
          this.plugin.getView()?.store.restart(); // apply cadence to the live view
        }),
      );

    containerEl.createEl("h3", { text: "Auto-refresh" });
    containerEl.createEl("p", {
      text:
        "Runs the refresh scripts on a timer while Obsidian is open. This replaces a " +
        "Windows scheduled task (which needs admin rights) and avoids doing work when " +
        "you are not looking at the dashboard.",
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName("Enable auto-refresh")
      .setDesc("Keep the dashboard's data current automatically.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.autoRefresh).onChange(async (v) => {
          this.plugin.settings.autoRefresh = v;
          await this.plugin.saveSettings();
          this.plugin.autoRefresh?.apply();
        }),
      );

    new Setting(containerEl)
      .setName("Local scan (minutes)")
      .setDesc("refresh-fast: vault notes, git status, Claude usage. No network. Minimum 2.")
      .addText((t) =>
        t.setValue(String(this.plugin.settings.autoRefreshFastMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          this.plugin.settings.autoRefreshFastMinutes = Number.isFinite(n) ? Math.max(2, n) : 10;
          await this.plugin.saveSettings();
          this.plugin.autoRefresh?.apply();
        }),
      );

    new Setting(containerEl)
      .setName("Network fetch (minutes)")
      .setDesc(
        "refresh-slow: RSS/YouTube feeds, Calendar, Gmail, briefing. Minimum 15 - the feed " +
          "run alone hits roughly 28 sources.",
      )
      .addText((t) =>
        t.setValue(String(this.plugin.settings.autoRefreshSlowMinutes)).onChange(async (v) => {
          const n = parseInt(v, 10);
          this.plugin.settings.autoRefreshSlowMinutes = Number.isFinite(n) ? Math.max(15, n) : 60;
          await this.plugin.saveSettings();
          this.plugin.autoRefresh?.apply();
        }),
      );

    new Setting(containerEl)
      .setName("Fetch feeds on startup")
      .setDesc("Also run the network group ~90s after Obsidian starts.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.autoRefreshSlowOnStart).onChange(async (v) => {
          this.plugin.settings.autoRefreshSlowOnStart = v;
          await this.plugin.saveSettings();
          this.plugin.autoRefresh?.apply();
        }),
      );
  }
}

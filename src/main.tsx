import { Plugin, WorkspaceLeaf } from "obsidian";
import { CommandCenterView, VIEW_TYPE } from "./view";
import { CommandCenterSettings, DEFAULT_SETTINGS, SettingsTab } from "./settings";
import { AutoRefresh } from "./autorefresh";

export default class CommandCenterPlugin extends Plugin {
  settings!: CommandCenterSettings;
  autoRefresh!: AutoRefresh;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new CommandCenterView(leaf, this));

    this.addRibbonIcon("layout-dashboard", "Open Command Center", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-command-center",
      name: "Open Command Center",
      callback: () => void this.activateView(),
    });

    this.addCommand({
      id: "refresh-command-center",
      name: "Refresh Command Center data",
      callback: () => void this.getView()?.store.refreshAll(),
    });

    this.addCommand({
      id: "run-refresh-fast",
      name: "Run local refresh now (projects, tasks, usage)",
      callback: () => this.autoRefresh.runFast(),
    });

    this.addCommand({
      id: "run-refresh-slow",
      name: "Fetch feeds now (news, calendar, mail, briefing)",
      callback: () => this.autoRefresh.runSlow(),
    });

    this.addSettingTab(new SettingsTab(this.app, this));

    this.autoRefresh = new AutoRefresh(this);
    // Wait for layout-ready so the timers do not compete with Obsidian startup.
    this.app.workspace.onLayoutReady(() => this.autoRefresh.apply());
  }

  onunload(): void {
    this.autoRefresh?.stop();
  }

  /** The live dashboard view, if one is open AND loaded. Returns null for a
   *  deferred leaf (Obsidian 1.7.2+ defers background tabs; its view is a
   *  DeferredView without our `.store`), so callers no-op instead of throwing. */
  getView(): CommandCenterView | null {
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const view = leaf?.view;
    return view instanceof CommandCenterView ? view : null;
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf(true); // open in a new tab
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

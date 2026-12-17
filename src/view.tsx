import { ItemView, WorkspaceLeaf } from "obsidian";
import { render } from "preact";
import { App as Dashboard } from "./app";
import { DataStore } from "./data";
import type CommandCenterPlugin from "./main";

export const VIEW_TYPE = "command-center-view";

export class CommandCenterView extends ItemView {
  plugin: CommandCenterPlugin;
  store: DataStore;

  constructor(leaf: WorkspaceLeaf, plugin: CommandCenterPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.store = new DataStore(plugin);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return "Command Center";
  }
  getIcon(): string {
    return "layout-dashboard";
  }

  async onOpen(): Promise<void> {
    const container = this.contentEl;
    container.empty();
    container.addClass("cc-root");
    render(<Dashboard plugin={this.plugin} store={this.store} />, container);
    await this.store.start();
  }

  async onClose(): Promise<void> {
    this.store.stop();
    render(null, this.contentEl); // unmount Preact tree
    this.contentEl.empty();
    this.contentEl.removeClass("cc-root");
  }
}

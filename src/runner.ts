import { Notice, Platform } from "obsidian";
import type CommandCenterPlugin from "./main";
import type { SkillAction } from "./types";

// Only these basenames may be launched as scripts. skills.json is local config,
// but the vault is OneDrive-synced, so a synced/edited tile should not be able
// to run an arbitrary path.
const SCRIPT_ALLOW = /^refresh-[\w-]+\.ps1$/;
const URL_ALLOW = ["http:", "https:", "obsidian:"];

/**
 * Executes a launcher tile's action. Script execution is desktop-only and runs
 * an allowlisted refresh script from the configured scripts folder. Nothing here
 * reaches the network on its own; the scripts decide that.
 */
export async function runAction(plugin: CommandCenterPlugin, action: SkillAction): Promise<void> {
  switch (action.type) {
    case "refresh": {
      await plugin.getView()?.store.refreshAll();
      new Notice("Command Center: data re-read from disk.");
      return;
    }
    case "command": {
      // @ts-expect-error commands is available at runtime
      const ok = plugin.app.commands?.executeCommandById?.(action.command);
      if (!ok) new Notice(`Command not found: ${action.command}`);
      return;
    }
    case "url": {
      let u: URL;
      try {
        u = new URL(action.url);
      } catch {
        new Notice("Invalid URL in skills.json");
        return;
      }
      if (!URL_ALLOW.includes(u.protocol)) {
        new Notice(`Blocked non-web URL: ${u.protocol}`);
        return;
      }
      window.open(action.url, "_blank", "noopener,noreferrer");
      return;
    }
    case "open": {
      await plugin.app.workspace.openLinkText(action.path, "", false);
      return;
    }
    case "vscode":
      launchInFolder(plugin, action.path, "vscode");
      return;
    case "claude":
      launchInFolder(plugin, action.path, "claude");
      return;
    case "reveal":
      launchInFolder(plugin, action.path, "reveal");
      return;
    case "script": {
      if (!Platform.isDesktopApp) {
        new Notice("Scripts can only run on desktop.");
        return;
      }
      runScript(plugin, action.file, action.args ?? []);
      return;
    }
  }
}

/**
 * Directories these actions may open. skills.json lives in the OneDrive-synced
 * vault, so a synced or edited tile must not be able to point the launcher at
 * anything on disk - the same rule `script` already enforces via SCRIPT_ALLOW.
 * Roots are the dev workspace (parent of the scripts folder), the vault itself,
 * and every code folder the project board already knows about.
 */
function allowedRoots(plugin: CommandCenterPlugin): string[] {
  const nodePath = require("path") as typeof import("path");
  const roots: string[] = [];

  try {
    roots.push(nodePath.resolve(nodePath.dirname(plugin.settings.scriptsFolder)));
  } catch {
    /* ignore */
  }
  try {
    const adapter = plugin.app.vault.adapter as unknown as { getBasePath?: () => string };
    if (typeof adapter.getBasePath === "function") roots.push(nodePath.resolve(adapter.getBasePath()));
  } catch {
    /* ignore */
  }

  // Mapped repos, as published in project-board.json by refresh-projects.
  const board = plugin.getView()?.store.data["project-board"] as
    | { projects?: { repo?: string }[] }
    | undefined;
  for (const p of board?.projects ?? []) {
    if (p?.repo) {
      try {
        roots.push(nodePath.resolve(p.repo));
      } catch {
        /* ignore */
      }
    }
  }
  return roots.filter(Boolean);
}

function isInsideAllowedRoot(full: string, roots: string[]): boolean {
  const nodePath = require("path") as typeof import("path");
  return roots.some((root) => {
    const rel = nodePath.relative(root, full);
    // "" means full === root; a rel that climbs out or is absolute is outside.
    return rel === "" || (!rel.startsWith("..") && !nodePath.isAbsolute(rel));
  });
}

/**
 * Opens an existing folder in VS Code / a Claude Code session / Explorer.
 * The folder must exist, be a directory, contain no shell/wt delimiter, and sit
 * inside a known root. Nothing here ever builds a shell command line.
 */
function launchInFolder(
  plugin: CommandCenterPlugin,
  dir: string,
  mode: "vscode" | "claude" | "reveal",
): void {
  if (!Platform.isDesktopApp) {
    new Notice("Only available on desktop.");
    return;
  }
  try {
    const cp = require("child_process") as typeof import("child_process");
    const nodeFs = require("fs") as typeof import("fs");
    const nodePath = require("path") as typeof import("path");

    const full = nodePath.resolve(dir);
    let stat;
    try {
      stat = nodeFs.statSync(full);
    } catch {
      new Notice(`Folder not found: ${full}`);
      return;
    }
    if (!stat.isDirectory()) {
      new Notice("That path is not a folder.");
      return;
    }

    // Windows Terminal runs its own second parse and treats ';' as a subcommand
    // delimiter ANYWHERE in an argument, even mid-token (microsoft/terminal#13264),
    // so an args array is not sufficient protection for `wt`. Reject the shell
    // and wt delimiters outright rather than relying on any one callee's parser.
    if (/[;&|<>^%"\r\n]/.test(full)) {
      new Notice("Blocked: folder name contains a shell delimiter.");
      return;
    }

    const roots = allowedRoots(plugin);
    if (roots.length && !isInsideAllowedRoot(full, roots)) {
      new Notice(`Blocked: ${nodePath.basename(full)} is outside your known project folders.`);
      return;
    }

    // NEVER route `full` through cmd.exe. cmd re-parses its command line with its
    // own metacharacter rules, and libuv only adds protective quotes when an
    // argument contains a space, tab or quote - so a space-free path containing
    // '&' is passed verbatim and cmd splits on it, running the tail as a command.
    // Quoting does not help either: cmd ignores the backslash-escaped quotes
    // libuv emits. Every launch below either spawns a real binary directly or
    // passes the directory as `cwd`, so no shell ever sees the path.
    let cmd: string;
    let args: string[];
    if (mode === "vscode") {
      // Resolve Code.exe rather than the `code.cmd` batch shim.
      const candidates = [
        process.env.LOCALAPPDATA &&
          nodePath.join(process.env.LOCALAPPDATA, "Programs", "Microsoft VS Code", "Code.exe"),
        process.env.ProgramFiles &&
          nodePath.join(process.env.ProgramFiles, "Microsoft VS Code", "Code.exe"),
        process.env["ProgramFiles(x86)"] &&
          nodePath.join(process.env["ProgramFiles(x86)"], "Microsoft VS Code", "Code.exe"),
      ].filter(Boolean) as string[];
      const exe = candidates.find((p) => {
        try {
          return nodeFs.existsSync(p);
        } catch {
          return false;
        }
      });
      if (!exe) {
        new Notice("VS Code not found. Install it, or open the folder manually.");
        return;
      }
      cmd = exe;
      args = [full];
    } else if (mode === "claude") {
      // `wt -d <dir>` is safe: wt is a real executable, not a shell.
      cmd = "wt";
      args = ["-d", full, "claude"];
    } else {
      cmd = "explorer";
      args = [full];
    }

    const child = cp.spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: mode !== "claude" });
    child.on("error", (err) => {
      if (mode === "claude") {
        // Windows Terminal missing: fall back to a plain console window. The
        // directory is passed as cwd, never interpolated into the command line.
        const fb = cp.spawn("cmd", ["/c", "start", "", "cmd", "/k", "claude"], {
          cwd: full,
          detached: true,
          stdio: "ignore",
        });
        fb.on("error", (e2) => new Notice(`Could not start Claude: ${e2.message}`));
        fb.unref();
      } else {
        new Notice(`Could not launch: ${err.message}`);
      }
    });
    child.unref();
    new Notice(
      mode === "vscode"
        ? `Opening ${nodePath.basename(full)} in VS Code...`
        : mode === "claude"
          ? `Starting Claude in ${nodePath.basename(full)}...`
          : `Revealing ${nodePath.basename(full)}...`,
    );
  } catch (e) {
    new Notice(`Could not launch: ${String(e)}`);
  }
}

/**
 * Spawns an allowlisted refresh script.
 *
 * `quiet` suppresses the toasts: the auto-refresh timer calls this on a loop, and
 * a Notice every few minutes would be worse than no auto-refresh at all. Exit
 * code 2 means "not authorised yet" (Google), which is an expected state during
 * setup rather than a failure worth interrupting the user about.
 */
export function runScript(
  plugin: CommandCenterPlugin,
  file: string,
  args: string[] = [],
  opts: { quiet?: boolean } = {},
): void {
  const quiet = !!opts.quiet;
  const say = (msg: string) => {
    if (!quiet) new Notice(msg);
  };
  try {
    const cp = require("child_process") as typeof import("child_process");
    const nodePath = require("path") as typeof import("path");

    // Must be a plain allowlisted basename inside the scripts folder.
    if (nodePath.isAbsolute(file) || file.includes("..") || !SCRIPT_ALLOW.test(file)) {
      new Notice(`Blocked: "${file}" is not an allowed refresh script.`);
      return;
    }
    const base = nodePath.resolve(plugin.settings.scriptsFolder);
    const full = nodePath.resolve(base, file);
    const rel = nodePath.relative(base, full);
    if (rel.startsWith("..") || nodePath.isAbsolute(rel)) {
      new Notice("Blocked: script path escapes the scripts folder.");
      return;
    }

    say(`Running ${file}...`);
    const child = cp.spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File", full, ...args],
      { detached: true, stdio: "ignore", windowsHide: true },
    );
    child.on("error", (err) => say(`Failed to run ${file}: ${err.message}`));
    child.on("exit", (code) => {
      if (code === 0) {
        say(`${file} finished. Refreshing...`);
        void plugin.getView()?.store.refreshAll();
      } else if (code === 2) {
        // Not authorised (Google). Expected until google-auth.mjs is run.
        say(`${file}: not authorised yet.`);
      } else {
        say(`${file} exited with code ${code}.`);
      }
    });
    child.unref();
  } catch (e) {
    say(`Could not launch script: ${String(e)}`);
  }
}

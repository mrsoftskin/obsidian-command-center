import { Notice, TFile } from "obsidian";
import type CommandCenterPlugin from "./main";
import type { ActionItem } from "./types";

/**
 * Ticks a task off in the note it came from.
 *
 * This is the one place the dashboard WRITES to the vault, so it is deliberately
 * conservative:
 *   * it edits a single line, never rewrites the file;
 *   * it refuses unless that line is still byte-identical to what the scan saw,
 *     so a note edited since the last refresh can never get the wrong box ticked
 *     (line numbers go stale the moment anyone inserts a line above);
 *   * it goes through Obsidian's vault API rather than raw fs, so Obsidian's own
 *     file handling, sync and undo history all see the change normally.
 *
 * Returns true when the note was changed.
 */
export async function completeTask(
  plugin: CommandCenterPlugin,
  item: ActionItem,
): Promise<boolean> {
  if (!item.file || typeof item.line !== "number" || !item.raw) {
    new Notice("This task has no source location - run refresh-actions again.");
    return false;
  }

  const file = plugin.app.vault.getAbstractFileByPath(item.file);
  if (!(file instanceof TFile)) {
    new Notice(`Note not found: ${item.file}`);
    return false;
  }

  let changed = false;
  let mismatch = false;

  const transform = (data: string): string => {
    // Preserve the file's existing line endings; splitting on /\r?\n/ and
    // rejoining with "\n" would silently rewrite every line of a CRLF note.
    const eol = data.includes("\r\n") ? "\r\n" : "\n";
    const lines = data.split(/\r?\n/);
    const current = lines[item.line as number];

    if (current !== item.raw) {
      mismatch = true;
      return data; // unchanged
    }
    // Only the checkbox marker changes; the rest of the line is untouched.
    lines[item.line as number] = current.replace(/\[ \]/, "[x]");
    changed = true;
    return lines.join(eol);
  };

  try {
    const vault = plugin.app.vault as unknown as {
      process?: (f: TFile, fn: (d: string) => string) => Promise<string>;
    };
    if (typeof vault.process === "function") {
      // Atomic read-modify-write (Obsidian 1.6+): avoids clobbering a concurrent edit.
      await vault.process(file, transform);
    } else {
      const data = await plugin.app.vault.read(file);
      const next = transform(data);
      if (next !== data) await plugin.app.vault.modify(file, next);
    }
  } catch (e) {
    new Notice(`Could not update ${item.file}: ${String(e)}`);
    return false;
  }

  if (mismatch) {
    new Notice("That note changed since the last scan - refreshing instead of guessing.");
    plugin.autoRefresh?.runFast();
    return false;
  }
  return changed;
}

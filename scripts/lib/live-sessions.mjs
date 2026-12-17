/**
 * Live Claude Code activity -> live-sessions.json
 *
 * Which projects Claude is working in *right now*, derived from the mtimes of
 * `~/.claude/projects/<encoded-cwd>/*.jsonl`. Every message Claude writes touches
 * the transcript, so "newest mtime in the folder" is an accurate liveness signal
 * with a crisp active/idle boundary.
 *
 * This is NOT recent-sessions.json. That one is built from the vault's archived
 * transcripts on a 10-minute refresh and answers "what did I work on"; this
 * answers "what is running", which is the thing worth glancing at mid-work.
 *
 * Cheap by construction: one readdir + stat per project folder (single digits of
 * folders, tens of files), plus a small head/tail read of one file per folder.
 * Nothing like the full-corpus scan usage.mjs does.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VAULT = process.env.CC_VAULT || "C:/path/to/your/vault";
const DATA_DIR =
  process.env.CC_DATA_DIR || path.join(VAULT, ".obsidian", "plugins", "command-center", "data");
const ROOT = path.join(os.homedir(), ".claude", "projects");

/** Idle longer than this and a project is no longer "active". */
const ACTIVE_MINUTES = Number(process.env.CC_ACTIVE_MINUTES || 10);
/** Don't list projects that haven't been touched in this long. */
const KEEP_DAYS = 14;

/**
 * Recovers the real working directory from inside the transcript.
 *
 * The folder name is a lossy encoding of the path — `\`, `:` and spaces all
 * become `-`, so `c--Users-you-Command-Center` cannot be decoded back
 * to a name unambiguously (a project whose name contains a hyphen is
 * indistinguishable from one containing a space). Every transcript line carries
 * the true `cwd`, so read it instead of trying to reverse the encoding.
 */
function readCwd(file) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(8192);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const firstLine = buf.subarray(0, n).toString("utf8").split("\n")[0];
      const cwd = JSON.parse(firstLine).cwd;
      return typeof cwd === "string" && cwd ? cwd : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Last model named in the tail of a transcript — what the session is running on. */
function readModel(file, size) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const len = Math.min(size, 65536);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, Math.max(0, size - len));
      const text = buf.toString("utf8");
      let model = null;
      const re = /"model"\s*:\s*"([^"]+)"/g;
      let m;
      while ((m = re.exec(text))) {
        // Ignore the "<synthetic>" placeholder Claude Code writes for local-only turns.
        if (m[1] && m[1] !== "<synthetic>") model = m[1];
      }
      return model;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function scan() {
  const now = Date.now();
  const rows = [];

  let dirs;
  try {
    dirs = fs.readdirSync(ROOT, { withFileTypes: true });
  } catch {
    return { rows: [], missing: true };
  }

  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path.join(ROOT, d.name);

    let newest = 0;
    let newestFile = null;
    let newestSize = 0;
    let streams = 0;

    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      let st;
      try {
        st = fs.statSync(path.join(dir, f));
      } catch {
        continue;
      }
      if (st.mtimeMs > newest) {
        newest = st.mtimeMs;
        newestFile = path.join(dir, f);
        newestSize = st.size;
      }
      if (now - st.mtimeMs < ACTIVE_MINUTES * 60_000) streams++;
    }

    if (!newest) continue;
    const idleMinutes = (now - newest) / 60_000;
    if (idleMinutes > KEEP_DAYS * 1440) continue;

    const cwd = newestFile ? readCwd(newestFile) : null;
    rows.push({
      // Fall back to the encoded folder name only when the transcript had no cwd.
      name: cwd ? path.basename(cwd) : d.name,
      cwd,
      lastActivity: new Date(newest).toISOString(),
      idleMinutes: Math.round(idleMinutes * 10) / 10,
      active: idleMinutes <= ACTIVE_MINUTES,
      // Transcript files touched in the active window. Subagents get their own
      // file under the parent's folder, so this counts streams of work, not
      // distinct Claude Code sessions — labelled accordingly on the card.
      streams,
      model: newestFile ? readModel(newestFile, newestSize) : null,
    });
  }

  rows.sort((a, b) => Date.parse(b.lastActivity) - Date.parse(a.lastActivity));
  return { rows, missing: false };
}

const { rows, missing } = scan();

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(
  path.join(DATA_DIR, "live-sessions.json"),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      activeMinutes: ACTIVE_MINUTES,
      activeCount: rows.filter((r) => r.active).length,
      ...(missing ? { note: "no ~/.claude/projects folder found" } : {}),
      sessions: rows,
    },
    null,
    2,
  ),
  "utf8",
);
console.log(`  wrote live-sessions.json (${rows.filter((r) => r.active).length} active)`);

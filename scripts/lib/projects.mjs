// Builds project-board.json (and scorecard.json) from the vault's Projects/
// folders, enriched with real git status from the mapped code repos.
//
// All git calls are strictly read-only plumbing - this never mutates a repo.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOS_FILE = path.join(HERE, "..", "project-repos.json");
const VAULT = process.env.CC_VAULT || "C:/path/to/your/vault";
const DATA_DIR = process.env.CC_DATA_DIR || path.join(VAULT, ".obsidian/plugins/command-center/data");
const PROJECTS_ROOT = path.join(VAULT, "Projects");

// Mirrors the clusters in _Home.md.
const GROUPS = {
  "My Project": "Work",
  Home: "Personal",
};

function git(repo, args) {
  return execFileSync(
    "git",
    // --no-optional-locks keeps `status` from refreshing the index on disk, which
    // is what makes this genuinely read-only (the file header claims as much) and
    // avoids fighting a concurrently-running editor for index.lock.
    ["--no-optional-locks", "-C", repo, ...args],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 8000,
      // Default is 1 MiB: a repo with a few thousand changed paths overflows it,
      // execFileSync throws ENOBUFS, and the old catch reported a CLEAN repo.
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    },
  ).trim();
}

function gitInfo(repo) {
  // Three distinct states, not two. Collapsing them meant a timed-out, locked,
  // or missing repo rendered identically to a pristine one (clean, 0 ahead,
  // 0 behind) with no hint that git was never actually read.
  if (!repo) return null; // not mapped: nothing to report
  // A mapped folder that simply is not version-controlled is a normal state, and
  // distinct from a mapping that points nowhere - the first needs no action, the
  // second means project-repos.json is wrong.
  if (!fs.existsSync(repo)) return { repo, gitError: "ENOPATH" };
  if (!fs.existsSync(path.join(repo, ".git"))) return { repo, gitError: "ENOREPO" };
  try {
    const status = git(repo, ["status", "--porcelain=v1", "--branch"]);
    const lines = status.split("\n");
    const head = lines[0] || "";
    const rest = lines.slice(1).filter(Boolean);

    let branch = "";
    let ahead = 0;
    let behind = 0;
    let upstream = null;
    // True when `ahead` was derived locally because git had no upstream to
    // compare against - the UI says "unpushed (no upstream)" rather than
    // implying a push target exists.
    let localOnly = false;

    // Parsed by splitting rather than one regex: a `[^.\s]+` branch capture stops
    // at the first dot, and since the later groups are optional the match still
    // SUCCEEDS - so `release.v2` or `fix/bug.123` silently yielded a truncated
    // name and zeroed ahead/behind with no error path. Dots are legal in git refs
    // (only "..", leading and trailing "." are not).
    if (head.startsWith("## ")) {
      let rawHead = head.slice(3);
      if (rawHead.startsWith("No commits yet on ")) rawHead = rawHead.slice(18);

      if (rawHead === "HEAD (no branch)") {
        // Must precede the "..." split: a detached head has no upstream.
        branch = "detached";
      } else {
        // Tracking info is the only bracketed suffix, and "[" is illegal in a ref.
        const tr = rawHead.match(/ \[(.+)\]$/);
        const track = tr ? tr[1] : "";
        const namePart = tr ? rawHead.slice(0, tr.index) : rawHead;

        // Ref names cannot contain "..", so "..." is an unambiguous separator.
        const sep = namePart.lastIndexOf("...");
        branch = sep >= 0 ? namePart.slice(0, sep) : namePart;
        upstream = sep >= 0 ? namePart.slice(sep + 3) || null : null;

        ahead = Number((track.match(/ahead (\d+)/) || [])[1] || 0);
        behind = Number((track.match(/behind (\d+)/) || [])[1] || 0);

        // git only emits the [...] tracking suffix when an upstream is set AND
        // reachable. With no upstream, or a deleted one, it refuses to compute
        // counts - so unpushed work on a local-only branch silently read as 0.
        // Count it ourselves in exactly those two cases.
        if (branch !== "detached" && (upstream === null || /gone/.test(track))) {
          try {
            const n = git(repo, ["rev-list", "--count", "HEAD", "--not", "--remotes"]);
            ahead = Number(n) || 0;
            localOnly = ahead > 0;
          } catch {
            /* empty repo (exit 128) - leave ahead at 0 */
          }
        }
      }
    }

    let lastCommit = "";
    let lastCommitAt = "";
    try {
      const log = git(repo, ["log", "-1", "--format=%s%x1f%cI"]);
      const [subj, iso] = log.split("\x1f");
      lastCommit = (subj || "").slice(0, 90);
      lastCommitAt = iso || "";
    } catch {
      /* empty repo */
    }

    return {
      repo,
      branch,
      upstream,
      ahead,
      behind,
      localOnly,
      // Porcelain ENTRIES, not files: an untracked directory collapses to one
      // line. The UI says "N changed", which is accurate for entries; counting
      // files would need -uall and can be pathological on big untracked trees.
      dirty: rest.length,
      lastCommit,
      lastCommitAt,
    };
  } catch (err) {
    // Do NOT zero the counters here: a timeout, an over-large status, git not on
    // PATH, or a repo mid-rebase would otherwise be indistinguishable from a
    // clean, fully-pushed repo. Report the failure instead.
    return { repo, gitError: String(err?.code || err?.message || err).slice(0, 80) };
  }
}

/** Newest .md edit, ignoring machine-generated dumps. */
function lastEdit(dir) {
  let newest = 0;
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name === "Code Graph" || e.name === "Conversations") continue;
        walk(full);
      } else if (e.name.endsWith(".md")) {
        try {
          const t = fs.statSync(full).mtimeMs;
          if (t > newest) newest = t;
        } catch {
          /* ignore */
        }
      }
    }
  };
  walk(dir);
  return newest;
}

function main() {
  const repoMap = (() => {
    try {
      return JSON.parse(fs.readFileSync(REPOS_FILE, "utf8")).repos || {};
    } catch {
      return {};
    }
  })();

  if (!fs.existsSync(PROJECTS_ROOT)) {
    console.error(`No Projects/ folder at ${PROJECTS_ROOT}. Set CC_VAULT to your vault root.`);
    process.exit(1);
  }

  const dirs = fs
    .readdirSync(PROJECTS_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory());

  const now = Date.now();

  /**
   * Projects Claude Code is live in, from live-sessions.json (written just
   * before this in refresh-fast).
   *
   * Needed because neither of the other two signals sees a session in progress:
   * a repo you are coding in right now has no new commit yet and no touched
   * vault note, so a project read as inactive while a session was open in it. This is
   * best-effort — a missing file just means we fall back to the other two.
   */
  const liveNames = new Set();
  const livePaths = [];
  try {
    const live = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "live-sessions.json"), "utf8"));
    for (const s of live.sessions || []) {
      if (!s.active) continue;
      if (s.name) liveNames.add(String(s.name).toLowerCase());
      if (s.cwd) livePaths.push(String(s.cwd).replace(/\\/g, "/").toLowerCase());
    }
  } catch {
    /* not written yet, or unreadable — other signals still apply */
  }

  const projects = dirs
    .map((d) => {
    const name = d.name;
    const full = path.join(PROJECTS_ROOT, name);

    // 0 means "no hand-written note found". Never fall back to the folder mtime:
    // the transcript dumper creating Projects/<name>/Conversations bumps exactly
    // that, re-admitting the machine churn lastEdit() excludes on purpose. And
    // never fall back to `now`, which reads as brand-new activity.
    const updatedMs = lastEdit(full);
    const ageDays = updatedMs ? (now - updatedMs) / 86400000 : Infinity;

    let link = null;
    for (const cand of ["00 - Index", "_Index", "_index", "00 - Home"]) {
      if (fs.existsSync(path.join(full, `${cand}.md`))) {
        link = `Projects/${name}/${cand}`;
        break;
      }
    }

    const mapped = repoMap[name];
    const g = gitInfo(mapped);

    // Status prefers real signal (uncommitted work, unpushed commits) over mtime.
    let status;
    let tone;
    if (g && g.gitError === "ENOREPO") {
      status = "not a git repo";
      tone = "idle"; // not a problem, just nothing to report
    } else if (g && g.gitError) {
      status = g.gitError === "ENOPATH" ? "path not found" : "git unreadable";
      tone = "warn";
    } else if (g && g.dirty > 0) {
      status = `${g.dirty} uncommitted`;
      tone = "warn";
    } else if (g && g.ahead > 0) {
      status = `${g.ahead} unpushed`;
      tone = "warn";
    } else if (ageDays < 3) {
      status = "active";
      tone = "good";
    } else if (ageDays < 10) {
      status = "recent";
      tone = "idle";
    } else {
      status = updatedMs ? "idle" : "no notes";
      tone = "idle";
    }

    // "Worked on recently", independent of the status ladder above. Three
    // signals, any of which counts: a live Claude session, a recent commit, or a
    // recently edited vault note. Note mtime alone misses a project you have been
    // coding in without writing about it.
    const commitMs = g && g.lastCommitAt ? Date.parse(g.lastCommitAt) : NaN;
    const freshestMs = Math.max(updatedMs || 0, Number.isNaN(commitMs) ? 0 : commitMs);
    const repoLower = mapped ? mapped.replace(/\\/g, "/").toLowerCase() : null;
    const live =
      liveNames.has(name.toLowerCase()) ||
      livePaths.some((p) => repoLower && (p.startsWith(repoLower) || repoLower.startsWith(p)));
    const activeNow = live || (freshestMs > 0 && (now - freshestMs) / 86400000 < 3);

    return {
      name,
      group: GROUPS[name] || "Projects",
      status,
      tone,
      activeNow,
      updated: updatedMs ? new Date(updatedMs).toISOString() : undefined,
      link,
      hasNote: !!updatedMs,
      // The mapping is a CODE-FOLDER mapping, not a git one: the Claude / Code /
      // Reveal buttons only need a real directory, so keep `repo` even when git
      // could not be read. Previously gitInfo() returned null and `...(g || {})`
      // discarded the path, silently killing all three buttons.
      ...(mapped ? { repo: mapped } : {}),
      ...(g || {}),
    };
    })
    // A folder is only a project if it holds a hand-written note or maps to a
    // real code folder. The transcript dumper creates Projects/<cwd-basename>/
    // for whatever directory a Claude session ran in, so scratch folder names
    // were leaking onto the board and inflating the headline count.
    .filter((p) => p.hasNote || p.repo);

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DATA_DIR, "project-board.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), projects }, null, 2),
    "utf8",
  );

  const tracked = projects.filter((p) => p.branch);
  const dirtyRepos = tracked.filter((p) => p.dirty > 0);
  const unpushedRepos = tracked.filter((p) => p.ahead > 0);
  const dirty = dirtyRepos.length;
  const unpushed = unpushedRepos.length;

  // Recency, NOT `status === "active"`. The status chain above is a priority
  // ladder: a repo with uncommitted work reports "N uncommitted" and never
  // reaches the "active" branch — so any project actually being worked on is
  // disqualified from the active count by the very fact that it has changes in
  // it. That read 0 while three repos were in active use. Compute it from the
  // same age the ladder uses and let the two be independent.
  const active = projects.filter((p) => p.activeNow).length;
  // Only a genuinely broken mapping counts; "mapped folder isn't a git repo" is fine.
  const broken = projects.filter((p) => p.gitError && p.gitError !== "ENOREPO").length;
  fs.writeFileSync(
    path.join(DATA_DIR, "scorecard.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        // `items` lets a card expand a tile to show WHICH projects it counted —
        // "4 unpushed" is only actionable once you know which four.
        stats: [
          { label: "Projects", value: projects.length, tone: "default" },
          // Label matches the 3-day threshold used above, not a 7-day week.
          {
            label: "Active (3d)",
            value: active,
            tone: "good",
            items: projects.filter((p) => p.activeNow).map((p) => p.name),
          },
          {
            label: "Repos dirty",
            value: dirty,
            tone: dirty ? "warn" : "good",
            items: dirtyRepos.map((p) => `${p.name} (${p.dirty})`),
          },
          {
            label: "Unpushed",
            value: unpushed,
            tone: unpushed ? "warn" : "good",
            items: unpushedRepos.map((p) => `${p.name} (${p.ahead})`),
          },
          ...(broken
            ? [
                {
                  label: "Git unreadable",
                  value: broken,
                  tone: "bad",
                  items: projects
                    .filter((p) => p.gitError && p.gitError !== "ENOREPO")
                    .map((p) => p.name),
                },
              ]
            : []),
        ],
      },
      null,
      2,
    ),
    "utf8",
  );

  console.log(
    `projects: ${projects.length} (${tracked.length} with git, ${dirty} dirty, ${unpushed} unpushed)`,
  );
}

// Wrapped so an unexpected failure reports a message and a non-zero exit rather
// than a raw stack trace (the wrapper discards stdout, so the trace is lost).
try {
  main();
} catch (e) {
  console.error(String(e?.message || e));
  process.exit(1);
}

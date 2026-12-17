// Aggregates Claude Code local session logs into usage.json for the dashboard.
//
// Reads ~/.claude/projects/**/*.jsonl (hundreds of MB). Two things make this cheap:
//   1. A per-file cache keyed by (mtime, size) - unchanged files are never re-parsed.
//   2. Streaming line-by-line rather than loading files into memory.
//
// Dedup is MANDATORY: the same assistant message id is written more than once
// within a file (verified), so counting raw lines double-counts tokens.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOS_FILE = path.join(HERE, "..", "project-repos.json");
const PROJECTS_DIR = path.join(os.homedir(), ".claude", "projects");
const DATA_DIR =
  process.env.CC_DATA_DIR ||
  path.join(
    process.env.CC_VAULT || "C:/path/to/your/vault",
    ".obsidian/plugins/command-center/data",
  );
// The cache is ~1 MB and rewritten on every refresh. Keeping it in the plugin's
// data dir meant re-uploading it to OneDrive every few minutes, and the plugin's
// DataStore had to skip it by name. Park it in LOCALAPPDATA instead.
const CACHE_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), "CommandCenter", "cache");
const CACHE_FILE = path.join(CACHE_DIR, "usage-cache.json");
const LEGACY_CACHE_FILE = path.join(DATA_DIR, "usage-cache.json");

/** Write via a temp file + rename so a poll never observes a half-written file. */
function writeJsonAtomic(target, text) {
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, target);
}
const DAILY_DAYS = 30;
// Bump when the row shape or day-bucketing changes, so stale caches re-parse.
const CACHE_VERSION = "v4-sessionsbyproject";

const norm = (s) => String(s).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** [normalizedRoot, projectName][], longest root first so a nested root wins
 *  over its parent when a cwd matches both. */
const PROJECT_ROOTS = (() => {
  let repos = {};
  try {
    repos = JSON.parse(fs.readFileSync(REPOS_FILE, "utf8")).repos || {};
  } catch {
    repos = {};
  }
  return Object.entries(repos)
    .map(([name, dir]) => [norm(dir), name])
    .sort((a, b) => b[0].length - a[0].length);
})();

const projectCache = new Map();

/**
 * Resolve a session cwd to a canonical project name. A bare path.basename()
 * fragments one project into many: sessions run from both
 * C:\Users\you\MyApp and C:\Users\you\MyApp\server basename to
 * "MyApp" and "server", showing up as two separate, roughly-equal-sized
 * projects instead of one. Resolve against project-repos.json instead.
 */
function projectFor(cwd) {
  if (!cwd) return "unknown";
  const p = norm(cwd);
  const hit = projectCache.get(p);
  if (hit) return hit;

  let name = null;

  // 1. cwd is a mapped root, or lives inside one (deepest root wins).
  for (const [root, n] of PROJECT_ROOTS) {
    if (p === root || p.startsWith(root + "/")) {
      name = n;
      break;
    }
  }

  // 2. cwd is an ancestor of exactly one mapped root (e.g. sessions run from
  //    the parent of the actual repo). Only resolve when unambiguous.
  if (!name) {
    const under = PROJECT_ROOTS.filter(([root]) => root.startsWith(p + "/"));
    if (under.length === 1) name = under[0][1];
  }

  // 3. Not a mapped project - fall back to the last path segment.
  if (!name) name = path.basename(String(cwd).replace(/[\\/]+$/, "")) || "unknown";

  projectCache.set(p, name);
  return name;
}

/** YYYY-MM-DD in LOCAL time. Bucketing in UTC would roll "today" over in the
 *  evening and disagree with the clock in the dashboard hero. */
function localDay(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// USD per million tokens. Cache read = 0.1x input; cache write = 1.25x (5m TTL)
// or 2x (1h TTL). Verified against current pricing 2026-07-23.
const PRICES = {
  "claude-fable-5": { in: 10, out: 50 },
  "claude-mythos-5": { in: 10, out: 50 },
  "claude-opus-4-8": { in: 5, out: 25 },
  "claude-opus-4-7": { in: 5, out: 25 },
  "claude-opus-4-6": { in: 5, out: 25 },
  "claude-opus-4-5": { in: 5, out: 25 },
  // List price. Introductory pricing ($2/$10) runs through 2026-08-31 and is
  // applied per-message by priceFor() based on the message's own date.
  "claude-sonnet-5": { in: 3, out: 15 },
  "claude-sonnet-4-6": { in: 3, out: 15 },
  "claude-sonnet-4-5": { in: 3, out: 15 },
  "claude-haiku-4-5": { in: 1, out: 5 },
  "claude-3-haiku": { in: 0.25, out: 1.25 },
};
const DEFAULT_PRICE = { in: 5, out: 25 };

/**
 * Canonical model id: drop the [1m] context tag and any -YYYYMMDD release date.
 * Real transcripts carry dated ids (claude-haiku-4-5-20251001), which matched no
 * PRICES key and fell through to DEFAULT_PRICE - i.e. Opus rates, so an unmapped
 * model was not merely wrong but biased 5x expensive. The card already stripped
 * the date for display, so writer and reader also disagreed on identity.
 */
const normModel = (m) =>
  String(m || "unknown")
    .replace(/\[1m\]$/, "")
    .replace(/-\d{8}$/, "");

/** Models seen with no price entry, so the output can disclose rather than guess. */
const unpricedModels = new Set();

/** Sonnet 5 introductory pricing window (inclusive), per Anthropic's published rates. */
const SONNET5_INTRO = { until: "2026-08-31", price: { in: 2, out: 10 } };

function priceFor(model, day) {
  if (!model) return DEFAULT_PRICE;
  const base = normModel(model);
  if (base === "claude-sonnet-5" && day && day <= SONNET5_INTRO.until) {
    return SONNET5_INTRO.price;
  }
  const hit = PRICES[base];
  if (!hit) unpricedModels.add(base);
  return hit || DEFAULT_PRICE;
}

/** Equivalent-API cost in USD for one message's usage. */
function costOf(model, u, day) {
  const p = priceFor(model, day);
  const cw = u.cacheCreation || {};
  return (
    (u.input / 1e6) * p.in +
    (u.output / 1e6) * p.out +
    (u.cacheRead / 1e6) * p.in * 0.1 +
    ((cw.m5 || 0) / 1e6) * p.in * 1.25 +
    ((cw.h1 || 0) / 1e6) * p.in * 2.0
  );
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(full);
  }
  return out;
}

/** Parse one transcript file into compact rows, deduping by message id. */
async function parseFile(file) {
  const seen = new Set();
  // key: day|model|project -> totals
  const agg = new Map();
  const sessions = new Set();
  // project -> Set<sessionId>. Recorded per row rather than inferred from the
  // file's first row later, which mis-attributed (and double-counted) any
  // transcript spanning more than one project.
  const sessionsByProject = new Map();

  const rl = readline.createInterface({
    input: fs.createReadStream(file, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!line || line.charCodeAt(0) !== 123) continue; // fast skip non-'{'
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const m = o.message;
    if (!m || !m.usage) continue;
    const id = m.id;
    if (id) {
      if (seen.has(id)) continue; // duplicate write of the same message
      seen.add(id);
    }
    const u = m.usage;
    const day = localDay(o.timestamp);
    if (!day) continue;
    const model = m.model || "unknown";
    const project = projectFor(o.cwd);
    if (o.sessionId) {
      sessions.add(o.sessionId);
      if (!sessionsByProject.has(project)) sessionsByProject.set(project, new Set());
      sessionsByProject.get(project).add(o.sessionId);
    }

    const cc = u.cache_creation || {};
    const key = `${day}|${model}|${project}`;
    let r = agg.get(key);
    if (!r) {
      r = { day, model, project, input: 0, output: 0, cacheRead: 0, m5: 0, h1: 0, msgs: 0 };
      agg.set(key, r);
    }
    r.input += u.input_tokens || 0;
    r.output += u.output_tokens || 0;
    r.cacheRead += u.cache_read_input_tokens || 0;
    r.m5 += cc.ephemeral_5m_input_tokens || 0;
    r.h1 += cc.ephemeral_1h_input_tokens || 0;
    r.msgs += 1;
  }

  return {
    rows: [...agg.values()],
    sessions: [...sessions],
    sessionsByProject: Object.fromEntries(
      [...sessionsByProject].map(([p, set]) => [p, [...set]]),
    ),
  };
}

function blank() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, msgs: 0, tokens: 0 };
}
function addRow(acc, r) {
  acc.input += r.input;
  acc.output += r.output;
  acc.cacheRead += r.cacheRead;
  acc.cacheWrite += r.m5 + r.h1;
  acc.msgs += r.msgs;
  acc.tokens += r.input + r.output + r.cacheRead + r.m5 + r.h1;
  // r.day lets an introductory rate apply only to messages inside its window.
  acc.cost += costOf(
    r.model,
    {
      input: r.input,
      output: r.output,
      cacheRead: r.cacheRead,
      cacheCreation: { m5: r.m5, h1: r.h1 },
    },
    r.day,
  );
}

async function main() {
  if (!fs.existsSync(PROJECTS_DIR)) {
    console.error(`No Claude projects dir at ${PROJECTS_DIR}`);
    process.exit(1);
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  let cache = {};
  try {
    cache = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
  } catch {
    // One-time migration: adopt the old in-vault cache so the first run after
    // this change is still fast, then remove it from the synced folder.
    try {
      cache = JSON.parse(fs.readFileSync(LEGACY_CACHE_FILE, "utf8"));
      fs.unlinkSync(LEGACY_CACHE_FILE);
      console.log("  usage: moved cache out of the synced vault folder");
    } catch {
      cache = {};
    }
  }

  const files = walk(PROJECTS_DIR);
  const nextCache = {};
  let parsed = 0;
  let reused = 0;

  for (const f of files) {
    let st;
    try {
      st = fs.statSync(f);
    } catch {
      continue;
    }
    const sig = `${CACHE_VERSION}:${st.mtimeMs}:${st.size}`;
    const hit = cache[f];
    if (hit && hit.sig === sig) {
      nextCache[f] = hit;
      reused++;
      continue;
    }
    let res;
    try {
      res = await parseFile(f);
    } catch (e) {
      // An unreadable transcript (AV lock, EPERM, EIO, deleted mid-run) used to
      // reject out of the whole scan, so one bad file meant usage.json was never
      // rewritten. Skip just this file; keep its previous rows if we have them.
      if (hit) {
        nextCache[f] = hit;
        reused++;
      }
      console.error(`  usage: skipped ${path.basename(f)} (${e?.code || e?.message || e})`);
      continue;
    }
    nextCache[f] = {
      sig,
      rows: res.rows,
      sessions: res.sessions,
      sessionsByProject: res.sessionsByProject,
    };
    parsed++;
  }

  // Merge every file's rows.
  const byDay = new Map();
  const byModel = new Map();
  const byProject = new Map();
  const totals = blank();
  const allSessions = new Set();
  const projectSessions = new Map();

  for (const f of Object.keys(nextCache)) {
    const entry = nextCache[f];
    for (const s of entry.sessions || []) allSessions.add(s);
    for (const r of entry.rows || []) {
      addRow(totals, r);
      if (!byDay.has(r.day)) byDay.set(r.day, blank());
      addRow(byDay.get(r.day), r);
      // Bucket on the canonical id so a dated and undated form of the same model
      // do not render as two rows (the card strips the date for display anyway).
      const modelKey = normModel(r.model);
      if (!byModel.has(modelKey)) byModel.set(modelKey, blank());
      addRow(byModel.get(modelKey), r);
      if (!byProject.has(r.project)) byProject.set(r.project, blank());
      addRow(byProject.get(r.project), r);
      if (!projectSessions.has(r.project)) projectSessions.set(r.project, new Set());
    }
    // Use the per-project sets recorded during parsing. Attributing a whole
    // file's sessions to its FIRST row's project double-counted any transcript
    // that spanned two projects.
    for (const [proj, ids] of Object.entries(entry.sessionsByProject || {})) {
      if (!projectSessions.has(proj)) projectSessions.set(proj, new Set());
      const set = projectSessions.get(proj);
      for (const s of ids) set.add(s);
    }
  }

  writeJsonAtomic(CACHE_FILE, JSON.stringify(nextCache));

  // Window helpers (local-day based, matching the dashboard clock)
  const todayKey = localDay(new Date());

  /** N-th local calendar day back from today, DST- and boundary-safe. */
  const dayKeyBack = (n) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - n);
    return localDay(d);
  };

  const windowSum = (days) => {
    // (days - 1): a 7-day window is today plus the six before it. Using `days`
    // spanned 8 distinct local days, so last7/last30 were each a day too wide.
    const cutoff = dayKeyBack(days - 1);
    const acc = blank();
    for (const [d, v] of byDay) {
      // Upper bound guards a clock-skewed future timestamp in a transcript.
      if (d >= cutoff && d <= todayKey) {
        acc.input += v.input; acc.output += v.output; acc.cacheRead += v.cacheRead;
        acc.cacheWrite += v.cacheWrite; acc.cost += v.cost; acc.msgs += v.msgs; acc.tokens += v.tokens;
      }
    }
    return acc;
  };

  // Zero-fill the window: days with no usage are simply absent from byDay, so
  // slicing the present keys produced a non-linear x-axis - an idle day vanished
  // instead of rendering as a zero-height bar, while the card still labels the
  // chart "last 14 days".
  const daily = [];
  for (let i = DAILY_DAYS - 1; i >= 0; i--) {
    const date = dayKeyBack(i);
    const v = byDay.get(date);
    daily.push({
      date,
      tokens: v ? v.tokens : 0,
      output: v ? v.output : 0,
      cost: v ? Number(v.cost.toFixed(4)) : 0,
    });
  }

  const rank = (map, extra) =>
    [...map.entries()]
      .map(([k, v]) => ({
        name: k,
        tokens: v.tokens,
        output: v.output,
        cost: Number(v.cost.toFixed(2)),
        ...(extra ? extra(k) : {}),
      }))
      .sort((a, b) => b.tokens - a.tokens);

  const today = byDay.get(todayKey) || blank();
  const d7 = windowSum(7);
  const d30 = windowSum(30);

  const out = {
    generatedAt: new Date().toISOString(),
    scanned: { files: files.length, parsed, reused },
    // Models with no PRICES entry fall back to Opus rates, so disclose them
    // rather than letting the cost quietly overstate.
    unpricedModels: [...unpricedModels].sort(),
    totals: {
      tokens: totals.tokens,
      input: totals.input,
      output: totals.output,
      cacheRead: totals.cacheRead,
      cacheWrite: totals.cacheWrite,
      cost: Number(totals.cost.toFixed(2)),
      messages: totals.msgs,
      sessions: allSessions.size,
    },
    today: { tokens: today.tokens, output: today.output, cost: Number(today.cost.toFixed(2)), messages: today.msgs },
    last7: { tokens: d7.tokens, output: d7.output, cost: Number(d7.cost.toFixed(2)), messages: d7.msgs },
    last30: { tokens: d30.tokens, output: d30.output, cost: Number(d30.cost.toFixed(2)), messages: d30.msgs },
    // Cache writes are misses (the content had to be created), so they belong in
    // the denominator. Excluding them overstates the hit rate (~99.9% vs ~95%).
    cacheHitRatio:
      totals.cacheRead + totals.cacheWrite + totals.input > 0
        ? Number(
            (totals.cacheRead / (totals.cacheRead + totals.cacheWrite + totals.input)).toFixed(3),
          )
        : 0,
    byModel: rank(byModel).filter((m) => m.tokens > 0).slice(0, 6),
    byProject: rank(byProject, (k) => ({ sessions: (projectSessions.get(k) || new Set()).size })).slice(0, 8),
    daily,
  };

  // Atomic: the plugin polls this file every 20s, and a plain write can be
  // observed truncated (the store then records it as "invalid JSON").
  const target = path.join(DATA_DIR, "usage.json");
  writeJsonAtomic(target, JSON.stringify(out, null, 2));
  console.log(
    `usage: ${files.length} files (${parsed} parsed, ${reused} cached), ` +
      `${(totals.tokens / 1e6).toFixed(1)}M tokens, $${totals.cost.toFixed(2)} equivalent, ${allSessions.size} sessions`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

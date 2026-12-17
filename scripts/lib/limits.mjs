/**
 * Claude plan limits -> limits.json
 *
 * Reports how much of the Max plan's 5-hour session window and 7-day window is
 * used, so the tablet can show it without running /usage on the desktop.
 *
 * There is no local file and no CLI subcommand that carries this: `~/.claude`
 * stores no usage state, the transcripts log no rate-limit data, and there is no
 * `claude usage` command. The numbers only exist as `anthropic-ratelimit-unified-*`
 * response headers on a real inference call — `/v1/messages/count_tokens` returns
 * none of them, so there is no free way to ask. Hence the deliberately tiny probe
 * below (Haiku, max_tokens 1, one word in).
 *
 * The limits it reports are ACCOUNT-WIDE, not per-model: the same 5h/7d claims
 * come back whichever model is probed. Anthropic exposes no separate
 * Opus/Fable weekly percentage in these headers, so this file cannot report one.
 *
 * AUTH: reads the Claude Code OAuth token from ~/.claude/.credentials.json.
 * Strictly read-only — it never writes, refreshes, or rotates that file. Claude
 * Code refreshes the token itself in normal use, so re-reading it each run keeps
 * this valid; if the token has expired, this reports that and leaves the old
 * limits.json in place rather than clobbering it.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VAULT = process.env.CC_VAULT || "C:/path/to/your/vault";
const DATA_DIR =
  process.env.CC_DATA_DIR || path.join(VAULT, ".obsidian", "plugins", "command-center", "data");
const CRED = path.join(os.homedir(), ".claude", ".credentials.json");

// Samples live outside the synced vault: they are write-heavy (every ~10 min)
// and of no use to any other machine.
const CACHE_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), "CommandCenter", "cache");
const HIST_FILE = path.join(CACHE_DIR, "limits-history.json");

/** Enough elapsed time that a rate is signal rather than sampling noise. */
const MIN_SPAN_HOURS = 0.25;
const MAX_SAMPLES = 240;

function loadHistory() {
  try {
    const h = JSON.parse(fs.readFileSync(HIST_FILE, "utf8"));
    return Array.isArray(h) ? h : [];
  } catch {
    return [];
  }
}

/**
 * Derive a burn rate for the 5-hour window from the sample history.
 *
 * Samples are scoped to one window by its resetAt: when the window rolls the
 * utilization drops back toward zero, and mixing the two sides of that boundary
 * would read as a huge negative rate. A rolling window can also legitimately
 * fall while you are idle (old usage ages out), so a non-positive rate is
 * reported as "not climbing" rather than projected into a bogus date.
 */
function burnFor(history, current, resetAt) {
  const scoped = history.filter((s) => s.resetAt === resetAt && Number.isFinite(s.u));
  if (scoped.length < 2) return null;

  const first = scoped[0];
  const last = scoped[scoped.length - 1];
  const hours = (Date.parse(last.t) - Date.parse(first.t)) / 3600000;
  if (!Number.isFinite(hours) || hours < MIN_SPAN_HOURS) return null;

  // Utilization fraction per hour.
  const perHour = (last.u - first.u) / hours;
  const out = {
    perHour: Number(perHour.toFixed(4)),
    spanHours: Number(hours.toFixed(2)),
    samples: scoped.length,
    exhaustAt: null,
    /** True only if the cap is reached BEFORE the window resets. */
    willExhaust: false,
  };

  if (perHour > 0.0001 && current < 1) {
    const hoursLeft = (1 - current) / perHour;
    const at = new Date(Date.now() + hoursLeft * 3600000);
    out.exhaustAt = at.toISOString();
    // Past the reset the window rolls over, so you never actually hit the cap.
    const reset = resetAt ? Date.parse(resetAt) : NaN;
    out.willExhaust = !Number.isFinite(reset) || at.getTime() < reset;
  }
  return out;
}

/** Cheapest model available; the probe's own cost should be a rounding error. */
const PROBE_MODEL = process.env.CC_LIMITS_MODEL || "claude-haiku-4-5";

function readAuth() {
  const raw = JSON.parse(fs.readFileSync(CRED, "utf8"));
  const o = raw.claudeAiOauth;
  if (!o || !o.accessToken) throw new Error("no Claude Code OAuth token found");
  return o;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Unix seconds -> ISO, tolerating the header being absent. */
function resetIso(v) {
  const n = num(v);
  return n ? new Date(n * 1000).toISOString() : null;
}

/**
 * Writes limits.json only on a good read.
 *
 * A failed probe (offline, expired token, transient 429) must not overwrite a
 * good file — the card showing "12m ago" beats the card showing an error, and
 * the reader already renders staleness. Same last-known-good rule the refresh
 * scripts use everywhere else.
 */
function save(obj) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, "limits.json"), JSON.stringify(obj, null, 2), "utf8");
  console.log("  wrote limits.json");
}

async function main() {
  let auth;
  try {
    auth = readAuth();
  } catch (e) {
    console.log(`  cannot read credentials (${e.message}) — keeping existing limits.json`);
    return;
  }

  if (auth.expiresAt && auth.expiresAt < Date.now()) {
    console.log("  OAuth token expired — open Claude Code once to refresh; keeping existing file");
    return;
  }

  let res;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        authorization: `Bearer ${auth.accessToken}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "oauth-2025-04-20",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: PROBE_MODEL,
        max_tokens: 1,
        messages: [{ role: "user", content: "." }],
      }),
    });
  } catch (e) {
    console.log(`  probe failed (${e.message}) — keeping existing limits.json`);
    return;
  }

  const h = (k) => res.headers.get(`anthropic-ratelimit-unified-${k}`);
  const fiveH = h("5h-utilization");

  // A plan-limit rejection still carries the headers (with status "rejected"),
  // so their absence means something else went wrong — a capacity 429, an auth
  // problem, a model this token cannot reach. Don't turn that into a fake 0%.
  if (fiveH === null) {
    console.log(`  no rate-limit headers on HTTP ${res.status} — keeping existing limits.json`);
    return;
  }

  const sessionUtil = num(fiveH);
  const sessionReset = resetIso(h("5h-reset"));

  // Append this reading, then keep only the current window's samples: a rolled
  // window restarts near zero, and spanning that boundary would read as a large
  // negative rate.
  let history = loadHistory();
  history.push({ t: new Date().toISOString(), u: sessionUtil, resetAt: sessionReset });
  history = history.filter((s) => s.resetAt === sessionReset).slice(-MAX_SAMPLES);
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(HIST_FILE, JSON.stringify(history), "utf8");
  } catch {
    /* history is an optimisation; never fail the probe over it */
  }

  save({
    generatedAt: new Date().toISOString(),
    plan: auth.subscriptionType || null,
    tier: auth.rateLimitTier || null,
    probeModel: PROBE_MODEL,
    session: {
      utilization: sessionUtil,
      resetAt: sessionReset,
      status: h("5h-status"),
    },
    // Measured from the utilization samples above, not inferred from token
    // counts: the plan's allowance is not published in tokens, so utilization
    // is the only thing that can honestly be projected.
    burn: burnFor(history, sessionUtil, sessionReset),
    week: {
      utilization: num(h("7d-utilization")),
      resetAt: resetIso(h("7d-reset")),
      status: h("7d-status"),
    },
    // Which window is currently the binding constraint ("five_hour" / "seven_day").
    binding: h("representative-claim"),
    overall: h("status"),
    // Extra usage beyond the plan, when the account has credits for it.
    overage: {
      status: h("overage-status"),
      disabledReason: h("overage-disabled-reason"),
    },
  });
}

await main();

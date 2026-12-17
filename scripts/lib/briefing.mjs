// Builds the daily briefing card (briefing.json) using the LOCAL model.
//
// Everything this reads is personal — mail subjects, calendar entries, project
// state — which is exactly why it runs against Ollama on this machine instead
// of a hosted API. No network call leaves the box.
//
// Division of labour, deliberately strict:
//   * Every NUMBER on the card (unread count, overdue actions, dirty repos, the
//     next meeting and its time) is computed here in plain JS from the existing
//     data files. The model never sees a chance to invent a figure.
//   * The model only writes PROSE: a one-line read of the day, why a handful of
//     items matter, and a short watch-list. If it fails, the facts still render.
//
// Inputs are the JSON files the other refresh scripts already produce, so this
// script adds no new API calls and can run any time after them.

import fs from "node:fs";
import path from "node:path";
import { chat, health, loadConfig, DATA_DIR } from "./llm.mjs";

const OUT_FILE = path.join(DATA_DIR, "briefing.json");

function readData(name) {
  try {
    const raw = fs.readFileSync(path.join(DATA_DIR, `${name}.json`), "utf8");
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch {
    return null;
  }
}

const arr = (v) => (Array.isArray(v) ? v : []);
const clean = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * How stale a source may be before its numbers stop meaning "right now".
 * Time-sensitive feeds get short fuses; the vault scan can be hours old and
 * still be true. A file that exists but has not been refreshed in days is
 * worse than a missing one, because it reads as current.
 */
const STALE_AFTER_HOURS = {
  calendar: 6,
  "gmail-highlights": 6,
  "action-queue": 24,
  "project-board": 24,
  news: 24,
};

/** Age of each source in hours, plus the subset that is too old to trust. */
function sourceFreshness(d) {
  const ages = {};
  const stale = [];
  for (const [name, value] of Object.entries(d)) {
    if (!value) continue;
    const t = Date.parse(value.generatedAt ?? "");
    if (!Number.isFinite(t)) continue;
    const hours = Math.max(0, (Date.now() - t) / 3600000);
    ages[name] = Math.round(hours * 10) / 10;
    if (hours > (STALE_AFTER_HOURS[name] ?? 24)) stale.push(name);
  }
  return { ages, stale };
}

/** Local midnight, so "today" matches the dashboard clock rather than UTC. */
function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** "TODAY" / "TOMORROW" / "Mon Aug 4" — unambiguous about which day a row is on. */
function dayLabel(ms) {
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - startOfToday().getTime()) / 86400000);
  if (days === 0) return "TODAY";
  if (days === 1) return "TOMORROW";
  if (days === -1) return "YESTERDAY";
  return new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

// ------------------------------------------------------------------- facts

/**
 * Derive the hard numbers. Pure JS on purpose — see the header note.
 */
function buildFacts(d) {
  const now = new Date();
  const dayStart = startOfToday();
  const dayEnd = new Date(dayStart.getTime() + 86400000);

  const events = arr(d.calendar?.events)
    .map((e) => ({ ...e, t: Date.parse(e.start) }))
    .filter((e) => Number.isFinite(e.t))
    .sort((a, b) => a.t - b.t);
  const todayEvents = events.filter((e) => e.t >= dayStart.getTime() && e.t < dayEnd.getTime());
  const next = events.find((e) => e.t >= now.getTime());

  const actions = arr(d["action-queue"]?.items).filter((a) => a.status !== "done");
  const overdue = actions.filter((a) => {
    const t = Date.parse(a.due ?? "");
    return Number.isFinite(t) && t < dayStart.getTime();
  });
  const dueToday = actions.filter((a) => {
    const t = Date.parse(a.due ?? "");
    return Number.isFinite(t) && t >= dayStart.getTime() && t < dayEnd.getTime();
  });

  const threads = arr(d["gmail-highlights"]?.threads);
  const projects = arr(d["project-board"]?.projects);
  const news = arr(d.news?.items);

  return {
    eventsToday: todayEvents.length,
    nextEvent: next ? { title: clean(next.title, 90), start: next.start } : null,
    openActions: actions.length,
    overdueActions: overdue.length,
    dueTodayActions: dueToday.length,
    unreadMail: threads.filter((t) => t.unread).length,
    mailThreads: threads.length,
    dirtyRepos: projects.filter((p) => (p.dirty ?? 0) > 0).length,
    unpushedRepos: projects.filter((p) => (p.ahead ?? 0) > 0).length,
    tier1News: news.filter((n) => n.tier === 1).length,
    // Which of the inputs actually existed — a missing file should read as
    // "not refreshed", not as a genuine zero.
    sources: Object.entries(d)
      .filter(([, v]) => v !== null)
      .map(([k]) => k),
    // ...and which existed but are too old to state as current fact.
    sourceAges: sourceFreshness(d).ages,
    staleSources: sourceFreshness(d).stale,
  };
}

// ------------------------------------------------------------------ prompting

/** A compact, token-cheap digest. Long fields are truncated, not summarised. */
function buildDigest(d, facts) {
  const lines = [];

  lines.push(`Local time: ${new Date().toLocaleString()}`);

  // Without this the model states a four-day-old mail count as today's fact.
  if (facts.staleSources?.length) {
    const detail = facts.staleSources
      .map((s) => `${s} (${Math.round(facts.sourceAges?.[s] ?? 0)}h old)`)
      .join(", ");
    lines.push(`STALE DATA (withheld below): ${detail}.`);
  }
  lines.push("");

  // A stale section is omitted entirely rather than labelled. Telling a small
  // local model "do not state this as current" is not reliable - it quoted a
  // four-day-old unread count anyway. Withholding the rows removes the option.
  const isStale = (name) => (facts.staleSources ?? []).includes(name);

  lines.push("## Calendar");
  if (isStale("calendar")) {
    lines.push(
      `(withheld: calendar data is ${Math.round(facts.sourceAges?.calendar ?? 0)}h old. ` +
        `Say it needs refreshing; do not describe any meetings.)`,
    );
  } else {
    const events = arr(d.calendar?.events)
      .map((e) => ({ ...e, t: Date.parse(e.start) }))
      .filter((e) => Number.isFinite(e.t))
      .sort((a, b) => a.t - b.t)
      .slice(0, 10);
    // Each row is stamped TODAY / TOMORROW / a dated weekday. A bare "Mon 6:00 PM"
    // reads as today to the model, which then reports a future event as tonight's.
    lines.push(
      facts.eventsToday === 0
        ? "Nothing is scheduled today. Everything below is on a LATER day."
        : `${facts.eventsToday} event(s) today.`,
    );
    if (!events.length) lines.push("(no upcoming events)");
    for (const e of events) {
      lines.push(
        `- ${dayLabel(e.t)} ${new Date(e.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}: ` +
          `${clean(e.title, 90)}${e.location ? ` (${clean(e.location, 40)})` : ""}`,
      );
    }
  }

  lines.push("");
  lines.push("## Open actions");
  const actions = arr(d["action-queue"]?.items).filter((a) => a.status !== "done").slice(0, 15);
  if (!actions.length) lines.push("(none)");
  for (const a of actions) {
    const bits = [a.project, a.priority, a.due ? `due ${clean(a.due, 20)}` : ""].filter(Boolean);
    lines.push(`- ${clean(a.title, 110)}${bits.length ? ` [${bits.join(", ")}]` : ""}`);
  }

  lines.push("");
  lines.push("## Mail (subjects only, no bodies)");
  if (isStale("gmail-highlights")) {
    lines.push(
      `(withheld: mail data is ${Math.round(facts.sourceAges?.["gmail-highlights"] ?? 0)}h old. ` +
        `Say it needs refreshing; do not quote counts or senders.)`,
    );
  } else {
    const threads = arr(d["gmail-highlights"]?.threads).slice(0, 12);
    if (!threads.length) lines.push("(none)");
    for (const t of threads) {
      lines.push(`- ${t.unread ? "[unread] " : ""}${clean(t.from, 40)}: ${clean(t.subject, 100)}`);
    }
  }

  lines.push("");
  lines.push("## Projects");
  const projects = arr(d["project-board"]?.projects).slice(0, 12);
  if (!projects.length) lines.push("(none)");
  for (const p of projects) {
    const git = [
      p.branch ? `branch ${clean(p.branch, 30)}` : "",
      (p.dirty ?? 0) > 0 ? `${p.dirty} uncommitted` : "",
      (p.ahead ?? 0) > 0 ? `${p.ahead} unpushed` : "",
    ].filter(Boolean);
    lines.push(`- ${clean(p.name, 50)}${p.status ? ` — ${clean(p.status, 30)}` : ""}${git.length ? ` (${git.join(", ")})` : ""}`);
  }

  lines.push("");
  lines.push("## Top signals");
  const news = arr(d.news?.items)
    .filter((n) => (n.tier ?? 3) <= 2)
    .slice(0, 12);
  if (!news.length) lines.push("(none)");
  for (const n of news) {
    lines.push(`- [tier ${n.tier ?? "?"}] ${clean(n.source, 30)}: ${clean(n.title, 110)}`);
  }

  lines.push("");
  lines.push("## Precomputed counts (authoritative — do not contradict these)");
  lines.push(JSON.stringify(facts));

  return lines.join("\n");
}

const SYSTEM = [
  "You are the briefing writer for Carson's personal command-center dashboard.",
  "You are given a digest of his calendar, open actions, mail subjects, project/git state and news signals.",
  "Write a terse, high-signal daily briefing. Style rules, follow exactly:",
  "- Plain text. No emojis. No em dashes. No markdown formatting inside field values.",
  "- Concrete over vague. Name the actual meeting, repo or thread you mean.",
  "- Never invent a number, name, date or fact that is not in the digest.",
  "- If a section of the digest is empty, say nothing about it rather than speculating.",
  "- Second person ('you'), no greeting, no sign-off, no preamble.",
  "",
  "The 'headline' field is a one-sentence read of where the day actually stands,",
  "drawn from THIS digest. It is not a title, and it is not a template to copy.",
  "Bad, because they say nothing: 'Daily Briefing for Carson', 'Today's Overview'.",
  "Good in shape: name the day's main constraint, then what it leaves room for.",
  "Never reuse wording or figures from these instructions; read the digest instead.",
  "",
  "'focus' is 3 to 5 items deserving attention now, most important first. Return",
  "fewer only if the digest is nearly empty; if there are open actions, unread mail",
  "or uncommitted repos, at least one focus item must cover them.",
  "'watch' is short one-line notes on things pending on someone else or worth a",
  "later check. Leave 'watch' empty rather than padding it.",
].join("\n");

const SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    focus: {
      type: "array",
      // A floor is load-bearing: without it the model intermittently satisfies
      // the schema with "focus": [] and the card renders a headline and nothing
      // else. maxItems keeps it from padding in the other direction.
      minItems: 2,
      maxItems: 5,
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          why: { type: "string" },
          source: { type: "string", enum: ["calendar", "actions", "mail", "projects", "news"] },
        },
        required: ["title", "why", "source"],
      },
    },
    watch: { type: "array", items: { type: "string" } },
  },
  required: ["headline", "focus", "watch"],
};

/** Coerce whatever the model returned into the card's contract. */
function sanitise(raw) {
  if (!raw || typeof raw !== "object") return null;
  const headline = clean(raw.headline, 220);
  if (!headline) return null;
  const focus = arr(raw.focus)
    .map((f) => ({
      title: clean(f?.title, 120),
      why: clean(f?.why, 240),
      source: ["calendar", "actions", "mail", "projects", "news"].includes(f?.source)
        ? f.source
        : undefined,
    }))
    .filter((f) => f.title)
    .slice(0, 5);
  const watch = arr(raw.watch).map((w) => clean(w, 160)).filter(Boolean).slice(0, 5);
  return { headline, focus, watch };
}

// ---------------------------------------------------------------------- main

async function main() {
  const cfg = loadConfig();
  const d = {
    calendar: readData("calendar"),
    "action-queue": readData("action-queue"),
    "gmail-highlights": readData("gmail-highlights"),
    "project-board": readData("project-board"),
    news: readData("news"),
  };
  const facts = buildFacts(d);

  const h = await health();
  let brief = null;
  if (h.ok) {
    const digest = buildDigest(d, facts);
    // Cached by digest content: re-running after an unchanged refresh is free,
    // and the briefing only regenerates when the underlying data actually moved.
    const raw = await chat({ system: SYSTEM, prompt: digest, schema: SCHEMA, maxTokens: 700 });
    brief = sanitise(raw);

    // One nudged retry when the model returned a headline but no focus items.
    // The extra line changes the cache key, so this is a genuine second sample
    // rather than the cached first answer handed back.
    if (brief && brief.focus.length === 0) {
      const retry = await chat({
        system: SYSTEM,
        prompt: `${digest}\n\nThe 'focus' list must not be empty. Name the specific items that need attention.`,
        schema: SCHEMA,
        maxTokens: 700,
      });
      brief = sanitise(retry) ?? brief;
    }
    if (!brief) console.error("  briefing: model output was unusable, writing facts only");
  } else {
    console.error(`  briefing: local model unavailable — ${h.reason}`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    model: h.ok ? h.model : null,
    local: true,
    degraded: !brief,
    reason: brief ? undefined : h.ok ? "model returned no usable briefing" : h.reason,
    headline: brief?.headline ?? "",
    focus: brief?.focus ?? [],
    watch: brief?.watch ?? [],
    facts,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2), "utf8");
  console.log(
    `briefing: ${out.degraded ? "facts only (no model output)" : `${out.focus.length} focus items, ${out.watch.length} watch items`}` +
      ` | ${facts.eventsToday} events today, ${facts.openActions} open actions, ${facts.unreadMail} unread`,
  );
}

main().catch((e) => {
  console.error(String(e?.message || e));
  process.exit(1);
});

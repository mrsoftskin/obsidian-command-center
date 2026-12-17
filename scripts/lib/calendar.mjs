// Builds calendar.json from the Google Calendar API (read-only).
//
// Uses singleEvents=true so Google expands recurring events server-side with
// correct timezone and EXDATE handling - materially more reliable than parsing
// RRULE out of an .ics feed by hand.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCredentials, accessToken, NOT_AUTHORISED, failAndExit } from "./google.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(HERE, "..", "calendar-config.json");
const DATA_DIR =
  process.env.CC_DATA_DIR ||
  path.join(
    process.env.CC_VAULT || "C:/path/to/your/vault",
    ".obsidian/plugins/command-center/data",
  );

const DEFAULTS = {
  daysAhead: 14,
  maxEvents: 40,
  // Substring match against a calendar's name; matched calendars are skipped.
  excludeCalendars: ["holidays", "birthdays"],
  excludeEvents: [],
};

async function api(url, tok) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${tok}` } });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error?.message || `HTTP ${res.status}`);
  return j;
}

async function main() {
  const cred = loadCredentials();
  if (!cred) {
    console.error("Google is not authorised yet. Run: node scripts\\lib\\google-auth.mjs");
    process.exitCode = NOT_AUTHORISED;
    return;
  }
  let cfg = DEFAULTS;
  try {
    cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) };
  } catch {
    /* defaults are fine */
  }

  const tok = await accessToken(cred);
  const now = new Date();
  const timeMin = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const timeMax = new Date(Date.now() + cfg.daysAhead * 86400000).toISOString();

  const list = await api("https://www.googleapis.com/calendar/v3/users/me/calendarList", tok);
  const calendars = (list.items || []).filter((c) => {
    const name = `${c.summary || ""} ${c.id || ""}`.toLowerCase();
    if (c.selected === false) return false;
    return !(cfg.excludeCalendars || []).some((x) => name.includes(String(x).toLowerCase()));
  });

  const events = [];
  const failures = [];
  for (const c of calendars) {
    try {
      const url =
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events` +
        `?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}` +
        `&singleEvents=true&orderBy=startTime&maxResults=50`;
      const page = await api(url, tok);
      for (const e of page.items || []) {
        if (e.status === "cancelled") continue;
        const allDay = !!e.start?.date;
        const start = e.start?.dateTime || e.start?.date;
        if (!start) continue;
        const title = e.summary || "(busy)";
        const hay = title.toLowerCase();
        if ((cfg.excludeEvents || []).some((x) => hay.includes(String(x).toLowerCase()))) continue;

        // Declined invitations are noise on a dashboard.
        const me = (e.attendees || []).find((a) => a.self);
        if (me && me.responseStatus === "declined") continue;

        events.push({
          id: e.id,
          title,
          start: allDay ? new Date(`${start}T00:00:00`).toISOString() : new Date(start).toISOString(),
          end: e.end?.dateTime
            ? new Date(e.end.dateTime).toISOString()
            : e.end?.date
              ? new Date(`${e.end.date}T00:00:00`).toISOString()
              : undefined,
          allDay,
          location: e.location || undefined,
          calendar: c.summary || "Calendar",
        });
      }
    } catch (e) {
      failures.push(`${c.summary || c.id}: ${e.message}`);
    }
  }

  events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const seen = new Set();
  const deduped = events
    .filter((e) => {
      const k = `${e.start}|${e.title}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, cfg.maxEvents);

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(DATA_DIR, "calendar.json"),
    JSON.stringify(
      { generatedAt: new Date().toISOString(), events: deduped, failures },
      null,
      2,
    ),
    "utf8",
  );
  console.log(
    `calendar: ${deduped.length} events over ${cfg.daysAhead}d from ${calendars.length} calendar(s)` +
      (failures.length ? ` (${failures.length} failed)` : ""),
  );
  for (const f of failures) console.log(`  ! ${f}`);
}

// See the note in gmail.mjs: process.exit() mid-fetch trips a libuv assertion.
main().catch(failAndExit);

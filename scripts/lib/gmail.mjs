// Fetches Gmail highlights into gmail-highlights.json.
//
// Auth: OAuth refresh token from %LOCALAPPDATA%\CommandCenter\google-credentials.json
// (run google-auth.mjs once - the same login also covers Calendar). Read-only
// scope, and it requests format=metadata, so Google returns headers plus a short
// snippet. Note the snippet IS derived from the message body: it is a one-line
// preview, not the full body, but it is not "headers only" either.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCredentials, accessToken, NOT_AUTHORISED, failAndExit } from "./google.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(HERE, "..", "gmail-config.json");
const DATA_DIR =
  process.env.CC_DATA_DIR ||
  path.join(
    process.env.CC_VAULT || "C:/path/to/your/vault",
    ".obsidian/plugins/command-center/data",
  );

const DEFAULTS = {
  query:
    "newer_than:4d (is:important OR is:unread) -in:sent -in:draft -in:chats -category:promotions -category:social",
  max: 12,
  exclude: [],
};

const NAMED = {
  lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", amp: "&",
  ndash: "-", mdash: "-", hellip: "...", rsquo: "'", lsquo: "'",
  rdquo: '"', ldquo: '"', middot: "-", bull: "-",
};

/**
 * Gmail returns subjects and snippets HTML-escaped, so without this the card
 * literally shows "you didn&#39;t allow" and "Find &amp; track jobs".
 * &amp; is resolved last so "&amp;lt;" does not collapse to "<".
 */
function decodeEntities(s) {
  return String(s ?? "")
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (m, h) => {
      const n = parseInt(h, 16);
      return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/&#(\d+);/g, (m, d) => {
      const n = Number(d);
      return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/&([a-zA-Z]+);/g, (m, name) => NAMED[name] ?? NAMED[name.toLowerCase()] ?? m);
}

/**
 * Zero-width and bidi filler that marketing mail pads snippets with - Gmail
 * previews are often mostly U+034F, which would otherwise eat the whole
 * 200-character budget. Written as escapes on purpose: the literal characters
 * are invisible in source and corrupted this file once already.
 */
function stripInvisible(s) {
  return String(s ?? "")
    .replace(/[\u034F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function header(msg, name) {
  const h = (msg.payload?.headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : "";
}
/** "Jane Doe <jane@x.com>" -> "Jane Doe"; bare address -> the address. */
function friendlyFrom(v) {
  const m = String(v).match(/^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/);
  const name = m && m[1].trim();
  return name || String(v).replace(/[<>]/g, "").trim();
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
  const auth = { authorization: `Bearer ${tok}` };

  const listUrl =
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${cfg.max * 2}` +
    `&q=${encodeURIComponent(cfg.query)}`;
  const listRes = await fetch(listUrl, { headers: auth });
  const list = await listRes.json();
  if (!listRes.ok) throw new Error(`list failed: ${list.error?.message || listRes.status}`);

  const ids = (list.messages || []).map((m) => m.id);
  const threads = [];
  const seenThreads = new Set();
  let fetchFailures = 0;

  for (const id of ids) {
    if (threads.length >= cfg.max) break;
    const url =
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata` +
      `&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`;
    let r;
    try {
      r = await fetch(url, { headers: auth });
    } catch {
      fetchFailures++;
      continue;
    }
    if (!r.ok) {
      // Counted, not silently skipped: if every per-message fetch 401s or 429s,
      // the run must not write an empty-but-successful file.
      fetchFailures++;
      continue;
    }
    const m = await r.json();
    if (m.threadId && seenThreads.has(m.threadId)) continue; // one row per thread
    if (m.threadId) seenThreads.add(m.threadId);

    const subject = decodeEntities(header(m, "Subject")) || "(no subject)";
    const from = decodeEntities(friendlyFrom(header(m, "From")));
    const hay = `${subject} ${from}`.toLowerCase();
    if ((cfg.exclude || []).some((t) => hay.includes(String(t).toLowerCase()))) continue;

    const labels = m.labelIds || [];
    const dateMs = Number(m.internalDate);
    threads.push({
      id: m.id,
      subject,
      from,
      // Decode first, THEN strip the zero-width padding, then trim to length -
      // otherwise the visible preview is mostly invisible characters.
      snippet: stripInvisible(decodeEntities(m.snippet)).slice(0, 200),
      date: Number.isFinite(dateMs) ? new Date(dateMs).toISOString() : undefined,
      unread: labels.includes("UNREAD"),
      labels: labels
        .filter((l) => !/^(CATEGORY_|INBOX|UNREAD|IMPORTANT|SENT|DRAFT)/.test(l))
        .map((l) => l.toLowerCase())
        .slice(0, 3),
      link: `https://mail.google.com/mail/u/0/#inbox/${m.threadId || m.id}`,
    });
  }

  const outPath = path.join(DATA_DIR, "gmail-highlights.json");
  fs.mkdirSync(DATA_DIR, { recursive: true });

  // Every per-message fetch failing (expired token mid-run, 429, network drop)
  // would otherwise write an empty list with a fresh timestamp over the last
  // good data - the card would read "inbox is quiet" rather than "stale".
  if (threads.length === 0 && fetchFailures > 0) {
    let prev = null;
    try {
      prev = JSON.parse(fs.readFileSync(outPath, "utf8"));
    } catch {
      /* nothing to preserve */
    }
    if (prev && Array.isArray(prev.threads) && prev.threads.length) {
      prev.lastAttemptAt = new Date().toISOString();
      fs.writeFileSync(outPath, JSON.stringify(prev, null, 2), "utf8");
      console.error(`gmail: all ${fetchFailures} message fetches failed - kept previous data`);
      process.exitCode = 1;
      return;
    }
  }

  fs.writeFileSync(
    outPath,
    JSON.stringify(
      { generatedAt: new Date().toISOString(), threads, ...(fetchFailures ? { fetchFailures } : {}) },
      null,
      2,
    ),
    "utf8",
  );
  console.log(
    `gmail: ${threads.length} threads (${threads.filter((t) => t.unread).length} unread)` +
      (fetchFailures ? `, ${fetchFailures} fetch failures` : ""),
  );
}

// Set exitCode rather than calling process.exit(): a hard exit while a fetch is
// still in flight trips a libuv assertion and reports a crash code instead of
// the intended status.
main().catch(failAndExit);

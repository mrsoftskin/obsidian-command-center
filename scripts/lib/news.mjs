// Builds a personalised, tiered news + YouTube feed for the Command Center.
//
// Sources come from scripts/news-sources.json:
//   rss: <url>   direct feed
//   q:   <query> Google News search feed (no API key)
//   yt:  @handle YouTube channel (handle resolved to a channel id, then its Atom feed)
//
// Scoring favours the tier, keyword hits, and recency. For tier 1 the config
// sets numbersBonus, implementing the "prioritise anything with a number in it -
// commentary without data is noise" rule.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCES_FILE = path.join(HERE, "..", "news-sources.json");
const DATA_DIR =
  process.env.CC_DATA_DIR ||
  path.join(
    process.env.CC_VAULT || "C:/path/to/your/vault",
    ".obsidian/plugins/command-center/data",
  );
const CHANNEL_CACHE = path.join(DATA_DIR, "yt-channels.json");
const TIMEOUT_MS = 15000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CommandCenter/1.0";

// ----------------------------------------------------------------- utilities

/**
 * Named entities seen in real feeds. The Latin-1 accented block matters more
 * than it looks: without it a German or French byline renders as
 * "J&uuml;rgen Rittersberger" on the card.
 */
const NAMED_ENTITIES = (() => {
  const m = {
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    ndash: "-",
    mdash: "-",
    hellip: "...",
    rsquo: "'",
    lsquo: "'",
    rdquo: '"',
    ldquo: '"',
    bull: "-",
    middot: "-",
    deg: "deg",
    euro: "EUR",
    pound: "GBP",
    trade: "(TM)",
    reg: "(R)",
    copy: "(C)",
    amp: "&",
  };
  // Latin-1 supplement: <letter><accent> -> the precomposed character.
  const accents = {
    grave: "̀",
    acute: "́",
    circ: "̂",
    tilde: "̃",
    uml: "̈",
    ring: "̊",
    cedil: "̧",
  };
  for (const letter of "aeiouyncAEIOUYNC") {
    for (const [name, mark] of Object.entries(accents)) {
      // Compose then normalise: an invalid pairing (e.g. "qring") simply has no
      // precomposed form and is skipped.
      const composed = (letter + mark).normalize("NFC");
      if (composed.length === 1) m[letter + name] = composed;
    }
  }
  m.szlig = "ß";
  m.aelig = "æ";
  m.AElig = "Æ";
  m.oslash = "ø";
  m.Oslash = "Ø";
  return m;
})();

function unwrapCdata(s) {
  return String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

/** Decode numeric (decimal AND hex) plus the common named entities. */
function decodeEntities(s) {
  return (
    unwrapCdata(s)
      // Hex was previously unhandled, so &#x2019; rendered literally on the card.
      .replace(/&#[xX]([0-9a-fA-F]+);/g, (m, h) => {
        const n = parseInt(h, 16);
        // An out-of-range code point throws RangeError, which killed the whole source.
        return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      })
      .replace(/&#(\d+);/g, (m, d) => {
        const n = Number(d);
        return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      })
      // Case-SENSITIVE first: &Uuml; is U-umlaut, &uuml; is u-umlaut. Only fall
      // back to a lowercase lookup for the case-insensitive classics (&AMP;).
      // &amp; is resolved last so "&amp;lt;" does not become "<".
      .replace(
        /&([a-zA-Z]+);/g,
        (m, name) => NAMED_ENTITIES[name] ?? NAMED_ENTITIES[name.toLowerCase()] ?? m,
      )
  );
}

/**
 * Strip markup, THEN decode. Decoding first turns a correctly-escaped `&lt;`
 * into a real `<`, and the tag stripper then eats the prose after it.
 */
function stripTags(s) {
  return decodeEntities(unwrapCdata(String(s)).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decodeEntities(m[1]).trim() : "";
}
function attr(block, name, key) {
  const m = block.match(new RegExp(`<${name}\\b[^>]*\\b${key}=["']([^"']+)["']`, "i"));
  return m ? decodeEntities(m[1]) : "";
}

/**
 * The article link from an Atom entry. Entries may carry several <link>s
 * (replies/edit/self/enclosure) in any order; only rel="alternate", or a
 * rel-less link (RFC 4287 defines that as alternate), is the post itself.
 * Taking the first match yielded comment feeds on Blogger-style generators.
 */
function atomHref(block) {
  const links = block.match(/<link\b[^>]*>/gi) || [];
  const hrefOf = (l) => {
    const m = l.match(/\bhref=["']([^"']+)["']/i);
    return m ? decodeEntities(m[1]).trim() : "";
  };
  const relOf = (l) => {
    const m = l.match(/\brel=["']([^"']+)["']/i);
    return m ? m[1].toLowerCase() : "";
  };
  const alt = links.find((l) => relOf(l) === "alternate") || links.find((l) => !relOf(l));
  return alt ? hrefOf(alt) : "";
}

/** Offsets for the timezone abbreviations Date.parse does not know. */
const TZ_ABBR = {
  CET: "+0100", CEST: "+0200", BST: "+0100", IST: "+0530", JST: "+0900",
  AEST: "+1000", AEDT: "+1100", MSK: "+0300", EET: "+0200", EEST: "+0300",
  WET: "+0000", WEST: "+0100", NZST: "+1200", NZDT: "+1300", HKT: "+0800",
  SGT: "+0800", KST: "+0900", CST: "-0600", PT: "-0800", ET: "-0500",
};

/**
 * Parse an RSS/Atom date. Date.parse handles GMT/UTC/EST/PST and numeric
 * offsets, but returns NaN for CET/BST/IST and friends - a European feed would
 * lose its date entirely and forfeit all recency scoring.
 */
function parseFeedDate(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  let d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString();

  const m = s.match(/\s([A-Z]{2,4})$/);
  if (m && TZ_ABBR[m[1]]) {
    d = new Date(s.replace(/\s[A-Z]{2,4}$/, ` ${TZ_ABBR[m[1]]}`));
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // Last resort: drop a trailing alphabetic zone and treat it as UTC.
  d = new Date(s.replace(/\s[A-Z]{2,4}$/, " +0000"));
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": UA } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

// ------------------------------------------------------------- feed parsing

/** Parse RSS <item> and Atom <entry> into a common shape. */
function parseFeed(xml) {
  const out = [];
  const blocks = [
    ...(xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []),
    ...(xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []),
  ];
  for (const b of blocks) {
    const title = stripTags(tag(b, "title"));
    if (!title) continue;

    // RSS <link>text</link>; Atom <link href="..."/>
    let url = tag(b, "link");
    if (!url || /^\s*$/.test(url)) url = atomHref(b);
    url = (url || "").trim();

    const dateRaw =
      tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date");
    const date = parseFeedDate(dateRaw);

    const summary = stripTags(
      tag(b, "media:description") || tag(b, "description") || tag(b, "summary") || tag(b, "content"),
    ).slice(0, 260);

    const thumb = attr(b, "media:thumbnail", "url") || attr(b, "media:content", "url");
    const videoId = tag(b, "yt:videoId");

    out.push({ title, url, date, summary, thumbnail: thumb, videoId });
  }
  return out;
}

// ------------------------------------------------------------ youtube helper

function loadChannelCache() {
  try {
    return JSON.parse(fs.readFileSync(CHANNEL_CACHE, "utf8"));
  } catch {
    return {};
  }
}

/** Resolve an @handle to a UC... channel id by scraping the channel page once. */
async function resolveChannel(handle, cache) {
  if (/^UC[\w-]{20,}$/.test(handle)) return handle;
  if (cache[handle]) return cache[handle];
  const html = await get(`https://www.youtube.com/${handle.startsWith("@") ? handle : "@" + handle}`);
  const m =
    html.match(/"channelId":"(UC[\w-]+)"/) ||
    html.match(/channel_id=(UC[\w-]+)/) ||
    html.match(/"externalId":"(UC[\w-]+)"/);
  if (!m) throw new Error(`could not resolve channel ${handle}`);
  cache[handle] = m[1];
  return m[1];
}

// ---------------------------------------------------------------- scoring

function scoreItem(item, tierNum, tierCfg) {
  const base = { 1: 100, 2: 55, 3: 25 }[tierNum] ?? 25;
  let s = base;

  const hay = `${item.title} ${item.summary}`.toLowerCase();
  let hits = 0;
  for (const kw of tierCfg.keywords || []) {
    if (hay.includes(String(kw).toLowerCase())) hits++;
  }
  s += Math.min(hits, 4) * 12;

  // "Commentary without data is noise" - reward concrete figures in tier 1.
  if (tierCfg.numbersBonus && /\d/.test(item.title)) {
    s += /(\$|%|bps|\bmillion\b|\bbillion\b|\bM\b|\bB\b)/i.test(item.title) ? 22 : 8;
  }

  // Recency: full credit under a day, decaying to zero at two weeks.
  if (item.date) {
    const ageH = (Date.now() - Date.parse(item.date)) / 3600000;
    if (Number.isFinite(ageH)) {
      if (ageH < -36) {
        // Clearly future-dated (a scheduled post, or a feed with a broken clock).
        // Left unclamped these hold the maximum bonus indefinitely and pin
        // themselves to the top of the board forever.
        s -= 10;
      } else if (ageH < 24) s += 25;
      else if (ageH < 336) s += Math.round(25 * (1 - (ageH - 24) / 312));
    }
  }
  if (item.type === "video") s += 6; // the user explicitly wants videos surfaced
  return s;
}

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$|s$|igshid$)/i;

function normUrl(u) {
  try {
    const x = new URL(u);
    x.hash = "";
    // Google News wraps targets; its ?url= param is the real article when present.
    const inner = x.searchParams.get("url");
    if (inner) return inner.split("?")[0].toLowerCase();
    // Drop only tracking params. Stripping the whole query would collapse every
    // YouTube watch URL to youtube.com/watch and dedupe all videos into one.
    for (const k of [...x.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(k)) x.searchParams.delete(k);
    }
    x.searchParams.sort();
    return x.toString().toLowerCase();
  } catch {
    return String(u || "").toLowerCase();
  }
}

// -------------------------------------------------------------------- main

async function main() {
  const cfg = JSON.parse(fs.readFileSync(SOURCES_FILE, "utf8"));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const chCache = loadChannelCache();

  const perSourceCap = cfg.perSourceCap || 4;
  const totalCap = cfg.totalCap || 45;

  const jobs = [];
  for (const [tierNum, tierCfg] of Object.entries(cfg.tiers || {})) {
    for (const src of tierCfg.sources || []) {
      jobs.push({ tierNum: Number(tierNum), tierCfg, src });
    }
  }

  const results = await Promise.allSettled(
    jobs.map(async ({ tierNum, tierCfg, src }) => {
      let url;
      let type = "article";
      if (src.rss) {
        url = src.rss;
      } else if (src.q) {
        url = `https://news.google.com/rss/search?q=${encodeURIComponent(src.q)}&hl=en-US&gl=US&ceid=US:en`;
      } else if (src.yt) {
        const id = await resolveChannel(src.yt, chCache);
        url = `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
        type = "video";
      } else {
        return [];
      }

      const xml = await get(url);
      return parseFeed(xml)
        // Take a few extra: the cap used to be applied here, before URL
        // validation and dedupe, so a source whose top entries were duplicates
        // or had bad links contributed nothing at all. The real per-source cap
        // is enforced after those filters.
        .slice(0, perSourceCap * 3)
        .map((it) => {
          const item = {
            ...it,
            type,
            source: src.name,
            // Topic, independent of tier: the card filters on subject
            // ("show me Cars") which cuts across urgency.
            category: src.category || "Other",
            tier: tierNum,
            tierLabel: tierCfg.label || `Tier ${tierNum}`,
            channel: type === "video" ? src.name : undefined,
          };
          item.score = scoreItem(item, tierNum, tierCfg);
          return item;
        });
    }),
  );

  const failures = [];
  let items = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") items.push(...r.value);
    else failures.push(`${jobs[i].src.name}: ${r.reason?.message || r.reason}`);
  });

  // Drop unusable URLs BEFORE deduping. Filtering afterwards let an item with a
  // bad URL claim its title in `seenTitle`, drop out, and take the valid copy of
  // the same story with it.
  items = items.filter((it) => /^https?:\/\//i.test(it.url));

  // Highest-scoring copy of a story wins, so dedupe against a sorted list rather
  // than by arrival order.
  const byScore = (a, b) => b.score - a.score || (b.date || "").localeCompare(a.date || "");
  items.sort(byScore);

  const seenUrl = new Set();
  const seenTitle = new Set();
  items = items.filter((it) => {
    const u = normUrl(it.url);
    // Google News appends " - Publisher" to the headline, so the same story from
    // a search feed and from the publisher's own feed never matched on title.
    const t = it.title
      .toLowerCase()
      .replace(/\s+[-|]\s+[^-|]{2,40}$/, "")
      .slice(0, 90);
    if (u && seenUrl.has(u)) return false;
    if (t && seenTitle.has(t)) return false;
    if (u) seenUrl.add(u);
    if (t) seenTitle.add(t);
    return true;
  });

  // Now apply the real per-source cap, on surviving items only.
  const perSource = new Map();
  items = items.filter((it) => {
    const n = (perSource.get(it.source) || 0) + 1;
    perSource.set(it.source, n);
    return n <= perSourceCap;
  });

  // Per-tier quotas. A single global cut would let tier 1's higher base score
  // starve tiers 2 and 3 entirely (and with them, every video).
  const picked = [];
  for (const [tierNum, tierCfg] of Object.entries(cfg.tiers || {})) {
    const cap = tierCfg.cap ?? Math.ceil(totalCap / 3);
    picked.push(...items.filter((i) => i.tier === Number(tierNum)).slice(0, cap));
  }

  // Guarantee a floor of videos: they are an explicit requirement, and articles
  // out-score channel uploads on recency. Swap rather than append, so the extra
  // videos are not immediately cut again by the total cap.
  const minVideos = cfg.minVideos ?? 0;
  const chosen = new Set(picked);
  let deficit = minVideos - picked.filter((i) => i.type === "video").length;
  if (deficit > 0) {
    const spareVideos = items.filter((i) => i.type === "video" && !chosen.has(i));
    // byScore sorts best-first, and pop() takes from the END - so this array must
    // NOT be reversed, or the swap evicts the highest-scoring items instead of the
    // worst. Tier 1 is excluded outright: a Must-read should never be dropped to
    // make room for a downtime video.
    const droppable = picked
      .filter((i) => i.type !== "video" && i.tier !== 1)
      .sort(byScore); // best first; pop() returns the worst
    for (const v of spareVideos) {
      if (deficit <= 0) break;
      const drop = droppable.pop();
      if (!drop) break;
      chosen.delete(drop);
      chosen.add(v);
      deficit--;
    }
  }

  items = [...chosen].sort((a, b) => a.tier - b.tier || byScore(a, b)).slice(0, totalCap);

  fs.writeFileSync(CHANNEL_CACHE, JSON.stringify(chCache, null, 2), "utf8");

  const outPath = path.join(DATA_DIR, "news.json");

  // Offline, captive portal, or YouTube blocking the channel scrape all produce
  // items === [] with every source in `failures`. Writing that over the last good
  // feed loses the data AND stamps a fresh generatedAt, so the card renders as
  // "just updated, nothing to show" rather than "stale". Keep last-known-good
  // instead - same contract as Save-ClaudeJson in _common.ps1.
  if (items.length === 0 && failures.length === jobs.length && jobs.length > 0) {
    let prev = null;
    try {
      prev = JSON.parse(fs.readFileSync(outPath, "utf8"));
    } catch {
      /* nothing to preserve */
    }
    if (prev && Array.isArray(prev.items) && prev.items.length) {
      prev.lastAttemptAt = new Date().toISOString();
      prev.failures = failures;
      fs.writeFileSync(outPath, JSON.stringify(prev, null, 2), "utf8");
      console.log(
        `news: all ${jobs.length} sources failed - kept the previous ${prev.items.length} items`,
      );
      for (const f of failures) console.log(`  ! ${f}`);
      process.exitCode = 1;
      return;
    }
  }

  const out = {
    generatedAt: new Date().toISOString(),
    sources: jobs.length,
    failures,
    items,
  };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), "utf8");

  const byTier = items.reduce((m, i) => ((m[i.tier] = (m[i.tier] || 0) + 1), m), {});
  const vids = items.filter((i) => i.type === "video").length;
  console.log(
    `news: ${items.length} items (tier1=${byTier[1] || 0} tier2=${byTier[2] || 0} tier3=${byTier[3] || 0}, ${vids} videos) ` +
      `from ${jobs.length} sources` + (failures.length ? `, ${failures.length} failed` : ""),
  );
  for (const f of failures) console.log(`  ! ${f}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

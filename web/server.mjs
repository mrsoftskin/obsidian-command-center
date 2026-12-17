/**
 * Command Center — tablet server.
 *
 * Serves a read-only, tablet-scaled view of the dashboard data over the LAN so
 * an iPad (or any other screen on the same Wi-Fi) can sit beside the desktop as
 * an ambient second monitor.
 *
 * It reads exactly the same JSON the Obsidian plugin reads, from the plugin's
 * own data folder. It never writes there, and it never spawns anything: the
 * refresh scripts remain the only writers, and this stays a viewer. That is
 * deliberate — the socket is open to the whole local network, so there is no
 * code-execution surface behind it on purpose.
 *
 *   node web/server.mjs          (or: npm run tablet)
 *
 * Env:
 *   CC_VAULT         vault root (default: your vault, same as _common.ps1)
 *   CC_DATA_DIR      override the data folder outright
 *   CC_TABLET_PORT   listen port (default 7373)
 *   CC_TABLET_HOST   bind address (default 0.0.0.0, i.e. reachable on the LAN)
 *   CC_TABLET_TOKEN  if set, every request must carry ?k=<token>
 */

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const VAULT = process.env.CC_VAULT || "C:/path/to/your/vault";
const DATA_DIR =
  process.env.CC_DATA_DIR || path.join(VAULT, ".obsidian", "plugins", "command-center", "data");
const PORT = Number(process.env.CC_TABLET_PORT || 7373);
const HOST = process.env.CC_TABLET_HOST || "0.0.0.0";
const TOKEN = process.env.CC_TABLET_TOKEN || "";

/** The only data files this view renders. Not user-controllable — see below. */
const FILES = ["usage", "scorecard", "action-queue"];

/**
 * Static routes are a fixed whitelist rather than a path join against the URL.
 * Nothing from the request ever reaches the filesystem, so there is no traversal
 * to get wrong.
 */
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/tablet.css": ["tablet.css", "text/css; charset=utf-8"],
  "/app.js": ["dist/app.js", "text/javascript; charset=utf-8"],
};

// ---------------------------------------------------------------------------
// Data reading
// ---------------------------------------------------------------------------

/** Last successfully parsed payload per file, so a transient read keeps serving. */
const lastGood = new Map();
/** Consecutive failure count per file; we only surface an error once it sticks. */
const failCount = new Map();

function stripBom(s) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/**
 * Reads one data file.
 *
 * Two failure modes are genuinely transient here and must NOT clobber a good
 * card: OneDrive rehydrating a cloud-only file, and reading mid-write (the
 * refresh scripts use WriteAllText, which is not atomic, so a read can land on
 * a truncated file and fail to parse). Both keep last-known-good and only
 * surface an error after three consecutive misses. A genuinely absent file is
 * different — that is reported immediately as `missing`.
 */
async function readOne(name) {
  const file = path.join(DATA_DIR, `${name}.json`);
  try {
    const parsed = JSON.parse(stripBom(await fs.readFile(file, "utf8")));
    lastGood.set(name, parsed);
    failCount.set(name, 0);
    return parsed;
  } catch (e) {
    if (e && e.code === "ENOENT") {
      lastGood.delete(name);
      failCount.set(name, 0);
      return { missing: true };
    }
    const n = (failCount.get(name) ?? 0) + 1;
    failCount.set(name, n);
    if (n < 3 && lastGood.has(name)) return lastGood.get(name);
    if (lastGood.has(name)) return lastGood.get(name);
    return { error: String((e && e.message) || e) };
  }
}

async function readAll() {
  const entries = await Promise.all(FILES.map(async (n) => [n, await readOne(n)]));
  return Object.fromEntries(entries);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function send(res, status, body, type, extra = {}) {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extra,
  });
  res.end(body);
}

function parseCookies(header) {
  const out = {};
  for (const part of (header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  } catch {
    return send(res, 400, "bad request", "text/plain; charset=utf-8");
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(res, 405, "method not allowed", "text/plain; charset=utf-8", { allow: "GET, HEAD" });
  }

  // Optional shared token. The iPad only ever types it once: arriving with
  // ?k=... sets a cookie, which then carries the sub-resource requests
  // (app.js, tablet.css, /api/data) that have no query string of their own.
  let setCookie;
  if (TOKEN) {
    const viaQuery = url.searchParams.get("k") === TOKEN;
    const viaCookie = parseCookies(req.headers.cookie).cc_token === TOKEN;
    if (!viaQuery && !viaCookie) {
      return send(res, 401, "unauthorized", "text/plain; charset=utf-8");
    }
    if (viaQuery && !viaCookie) {
      setCookie = `cc_token=${encodeURIComponent(TOKEN)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
    }
  }

  const extra = setCookie ? { "set-cookie": setCookie } : {};

  if (url.pathname === "/api/data") {
    try {
      const data = await readAll();
      const body = JSON.stringify({ serverTime: new Date().toISOString(), data });
      return send(res, 200, body, "application/json; charset=utf-8", extra);
    } catch (e) {
      const body = JSON.stringify({ error: String((e && e.message) || e) });
      return send(res, 500, body, "application/json; charset=utf-8", extra);
    }
  }

  const hit = STATIC[url.pathname];
  if (hit) {
    const [rel, type] = hit;
    try {
      return send(res, 200, await fs.readFile(path.join(HERE, rel)), type, extra);
    } catch {
      const hint =
        rel === "dist/app.js"
          ? "Client bundle missing. Run: npm run tablet:build"
          : `Missing ${rel}`;
      return send(res, 500, hint, "text/plain; charset=utf-8", extra);
    }
  }

  return send(res, 404, "not found", "text/plain; charset=utf-8", extra);
});

/**
 * Interfaces the iPad can never actually reach. Hyper-V / WSL / VirtualBox all
 * publish non-internal IPv4 addresses on this machine, so listing them
 * unfiltered means printing two URLs and letting you find out by trial which
 * one works. Match on adapter name, which is the only reliable signal — the
 * addresses themselves sit in the same RFC1918 ranges as the real LAN.
 */
const VIRTUAL_ADAPTER = /vethernet|virtualbox|vmware|hyper-v|loopback|docker|wsl|tailscale|zerotier/i;

function lanUrls() {
  const suffix = TOKEN ? `/?k=${encodeURIComponent(TOKEN)}` : "/";
  const real = [];
  const virt = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      (VIRTUAL_ADAPTER.test(name) ? virt : real).push({
        name,
        url: `http://${a.address}:${PORT}${suffix}`,
      });
    }
  }
  return { real, virt };
}

server.listen(PORT, HOST, () => {
  const { real, virt } = lanUrls();
  console.log("");
  console.log("  Command Center — tablet view");
  console.log(`  data:  ${DATA_DIR}`);
  console.log(`  auth:  ${TOKEN ? "token required (?k=...)" : "open on the local network"}`);
  console.log("");
  console.log(`  this machine:  http://localhost:${PORT}${TOKEN ? `/?k=${encodeURIComponent(TOKEN)}` : "/"}`);
  if (real.length) {
    console.log("  open on the iPad:");
    for (const u of real) console.log(`     ${u.url}   (${u.name})`);
  } else if (virt.length) {
    console.log("  no physical network adapter found — only virtual ones, which the iPad cannot reach:");
    for (const u of virt) console.log(`     ${u.url}   (${u.name})`);
  } else {
    console.log("  (no LAN address found — is Wi-Fi/Ethernet up?)");
  }
  console.log("");
  console.log("  If the iPad cannot reach it, Windows Firewall is blocking the port. Once, as admin:");
  console.log(`     New-NetFirewallRule -DisplayName "Command Center tablet" -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${PORT} -Profile Private`);
  console.log("");
});

server.on("error", (e) => {
  if (e && e.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Set CC_TABLET_PORT to something else.`);
    process.exit(1);
  }
  throw e;
});

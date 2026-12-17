// Local LLM client for the Command Center — talks to Ollama on this machine.
//
// Nothing here reaches the internet: the model runs on the local GPU, so the
// dashboard can summarise mail subjects, calendar entries and project state
// without shipping any of it to a hosted API.
//
// Design notes:
//   * No dependencies (matches the other lib/*.mjs scripts — plain Node + fetch).
//   * Every entry point degrades gracefully. If Ollama is not running, the model
//     is not pulled, or a generation times out, callers get null and are expected
//     to keep whatever data they already had. A dead LLM must never blank a card.
//   * Responses are cached on disk by content hash, so a refresh that re-sends
//     the same items costs nothing. Local inference is cheap but not instant.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(HERE, "..", "llm-config.json");

export const DATA_DIR =
  process.env.CC_DATA_DIR ||
  path.join(
    process.env.CC_VAULT || "C:/path/to/your/vault",
    ".obsidian/plugins/command-center/data",
  );

const CACHE_FILE = path.join(DATA_DIR, "llm-cache.json");

const DEFAULTS = {
  // Ollama's REST endpoint. 127.0.0.1 rather than localhost: on Windows the
  // latter can resolve to ::1 first and stall while IPv6 times out.
  host: "http://127.0.0.1:11434",
  model: "qwen2.5-coder:14b-instruct-q8_0",
  /** Context window handed to the model. Bigger costs VRAM; the briefing
   *  prompt is a few thousand tokens, so 8k is comfortable headroom. */
  numCtx: 8192,
  temperature: 0.2,
  /** Per-request ceiling. A 14B on a laptop GPU runs ~10-45 tok/s, so a
   *  generous timeout still bounds a stuck refresh. */
  timeoutMs: 180000,
  /** Cache entries older than this are re-generated. */
  cacheTtlHours: 20,
  enabled: true,
};

let configCache = null;

export function loadConfig() {
  if (configCache) return configCache;
  let cfg = { ...DEFAULTS };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) };
  } catch {
    /* defaults are fine — the config file is optional */
  }
  // Env wins over the file, so a one-off run can target another model.
  if (process.env.CC_LLM_HOST) cfg.host = process.env.CC_LLM_HOST;
  if (process.env.OLLAMA_HOST && !process.env.CC_LLM_HOST) {
    const h = process.env.OLLAMA_HOST;
    cfg.host = /^https?:\/\//i.test(h) ? h : `http://${h}`;
  }
  if (process.env.CC_LLM_MODEL) cfg.model = process.env.CC_LLM_MODEL;
  if (process.env.CC_LLM_DISABLE === "1") cfg.enabled = false;
  cfg.host = String(cfg.host).replace(/\/+$/, "");
  configCache = cfg;
  return cfg;
}

// ------------------------------------------------------------------- caching

function loadCache() {
  try {
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/** Prune expired entries so the cache file cannot grow without bound. */
function pruneCache(cache, ttlHours) {
  const cutoff = Date.now() - ttlHours * 3600000;
  for (const [k, v] of Object.entries(cache)) {
    const t = Date.parse(v?.at ?? "");
    if (!Number.isFinite(t) || t < cutoff) delete cache[k];
  }
  return cache;
}

function saveCache(cache) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), "utf8");
  } catch {
    /* a cache we cannot write is a slow cache, not a broken one */
  }
}

function cacheKey(parts) {
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

// ------------------------------------------------------------------ requests

async function post(url, body, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  } finally {
    clearTimeout(t);
  }
}

/**
 * Preferred model first, then any `modelFallbacks`. Whichever is pulled wins,
 * so dropping a faster build onto the machine switches the pipeline over with
 * no config edit — and removing one falls back instead of breaking.
 */
function candidates(cfg) {
  const list = Array.isArray(cfg.modelFallbacks) ? cfg.modelFallbacks : [];
  return [cfg.model, ...list].filter(Boolean);
}

/** Cached for the life of the process so we resolve once per script run. */
let resolvedModel = null;

/**
 * Is Ollama reachable, and is one of the candidate models actually pulled?
 * Returns { ok, model, models, reason }. Never throws — callers branch on `ok`.
 */
export async function health() {
  const cfg = loadConfig();
  if (!cfg.enabled) return { ok: false, model: null, models: [], reason: "disabled in llm-config.json" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`${cfg.host}/api/tags`, { signal: ctrl.signal });
    if (!res.ok) return { ok: false, model: null, models: [], reason: `ollama returned HTTP ${res.status}` };
    const body = await res.json();
    const models = (body.models || []).map((m) => m.name);
    const pick = candidates(cfg).find((m) => models.includes(m));
    if (!pick) {
      const want = candidates(cfg).join(", ");
      return { ok: false, model: null, models, reason: `none of [${want}] is pulled (ollama pull ${cfg.model})` };
    }
    resolvedModel = pick;
    return { ok: true, model: pick, models, reason: "" };
  } catch (e) {
    const why = e?.name === "AbortError" ? "timed out" : String(e?.message || e);
    return { ok: false, model: null, models: [], reason: `ollama not reachable at ${cfg.host} (${why})` };
  } finally {
    clearTimeout(t);
  }
}

/**
 * One chat turn against the local model.
 *
 * @param {object}  opts
 * @param {string}  opts.system     system prompt
 * @param {string}  opts.prompt     user message
 * @param {object=} opts.schema     JSON schema — enables Ollama structured output
 * @param {number=} opts.maxTokens  cap on generated tokens
 * @param {boolean=} opts.cache     re-use a previous identical call (default true)
 * @returns {Promise<string|object|null>} parsed object when a schema was given,
 *          raw text otherwise, or null if generation failed for any reason.
 */
export async function chat({
  system = "",
  prompt,
  schema = null,
  maxTokens = 800,
  temperature,
  cache = true,
}) {
  const cfg = loadConfig();
  if (!cfg.enabled) return null;
  // Resolve which candidate is actually pulled before keying the cache on it:
  // a switch to a different model must not serve the old model's answers.
  if (!resolvedModel) await health();
  const model = resolvedModel ?? cfg.model;

  const key = cacheKey([model, system, prompt, schema, maxTokens]);
  let store = null;
  if (cache) {
    store = pruneCache(loadCache(), cfg.cacheTtlHours);
    if (store[key]) return store[key].value;
  }

  const body = {
    model,
    stream: false,
    messages: [
      ...(system ? [{ role: "system", content: system }] : []),
      { role: "user", content: prompt },
    ],
    options: {
      temperature: temperature ?? cfg.temperature,
      num_ctx: cfg.numCtx,
      num_predict: maxTokens,
    },
  };
  // Ollama accepts either "json" or a full JSON schema for structured output.
  if (schema) body.format = schema;

  let raw;
  try {
    raw = await post(`${cfg.host}/api/chat`, body, cfg.timeoutMs);
  } catch (e) {
    // One retry: the usual failure is a cold model exceeding the first timeout.
    try {
      raw = await post(`${cfg.host}/api/chat`, body, cfg.timeoutMs);
    } catch (e2) {
      console.error(`  llm: generation failed (${String(e2?.message || e2)})`);
      return null;
    }
  }

  const text = String(raw?.message?.content ?? "").trim();
  if (!text) return null;

  let value = text;
  if (schema) {
    value = parseJson(text);
    if (value === null) {
      console.error("  llm: model did not return parseable JSON");
      return null;
    }
  }

  if (cache && store) {
    store[key] = { at: new Date().toISOString(), value };
    saveCache(store);
  }
  return value;
}

/**
 * Best-effort JSON extraction. Structured output usually returns clean JSON,
 * but a model that ignores the schema tends to fence it or wrap it in prose.
 */
export function parseJson(text) {
  const stripped = String(text)
    .replace(/^\s*```[a-zA-Z]*\s*/, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  try {
    return JSON.parse(stripped);
  } catch {
    /* fall through to brace matching */
  }
  const first = stripped.search(/[[{]/);
  const last = Math.max(stripped.lastIndexOf("}"), stripped.lastIndexOf("]"));
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(stripped.slice(first, last + 1));
    } catch {
      /* give up */
    }
  }
  return null;
}

/** Load the model into VRAM without generating, so the first real call is fast. */
export async function warm() {
  const cfg = loadConfig();
  try {
    await post(`${cfg.host}/api/chat`, { model: cfg.model, messages: [], stream: false }, 120000);
    return true;
  } catch {
    return false;
  }
}

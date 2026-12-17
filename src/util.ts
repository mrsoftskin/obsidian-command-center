// Small formatting helpers, no external deps.

export function timeAgo(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 0) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.round(mo / 12)}y ago`;
}

export function untilLabel(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.round((t - Date.now()) / 1000);
  if (s < 0) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `in ${h}h`;
  return `in ${Math.round(h / 24)}d`;
}

export function fmtTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function fmtDay(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

// Is a timestamp older than N minutes? Used for the "stale" dot on cards.
export function isStale(iso: string | undefined, minutes: number): boolean {
  if (!iso) return true;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return true;
  return Date.now() - t > minutes * 60 * 1000;
}

/** Coerce an unknown JSON field to an array. Wrong-shape data degrades to []
 *  instead of throwing on spread/.map (a valid-but-wrong-shape file otherwise
 *  crashes the card's render). */
export function asArr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** Allow only web/mail/obsidian links; anything else (javascript:, data:, ...)
 *  becomes inert. URLs here come from RSS feeds and LLM-summarized email. */
export function safeHref(url?: string): string {
  if (!url) return "#";
  try {
    const u = new URL(url);
    return ["http:", "https:", "mailto:", "obsidian:"].includes(u.protocol) ? url : "#";
  } catch {
    return "#";
  }
}

export function groupBy<T>(rows: T[], key: (r: T) => string): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const r of rows) {
    const k = key(r) || "";
    (out[k] ||= []).push(r);
  }
  return out;
}

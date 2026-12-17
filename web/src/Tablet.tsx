import type { JSX, ComponentChildren } from "preact";
import { isReady } from "../../src/types";
import type {
  ActionQueue,
  ActionItem,
  Scorecard,
  Stat,
  UsageData,
  UsageDay,
  UsageRank,
  Loaded,
} from "../../src/types";
import { asArr, untilLabel } from "../../src/util";

export interface Bundle {
  usage?: Loaded<UsageData>;
  scorecard?: Loaded<Scorecard>;
  "action-queue"?: Loaded<ActionQueue>;
}

// --- formatting ------------------------------------------------------------

function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}
function fmtCost(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`;
  return `$${n.toFixed(n < 10 ? 2 : 0)}`;
}
function fmtCount(n: number): string {
  return Number.isFinite(n) ? Math.round(n).toLocaleString() : "0";
}
function shortModel(m: string): string {
  return m.replace(/^claude-/, "").replace(/-\d{8}$/, "");
}

/**
 * Parses a "YYYY-MM-DD" bucket as a LOCAL date.
 *
 * `new Date("2026-07-27")` is spec'd to parse as UTC midnight, which renders as
 * the 26th anywhere west of Greenwich — the chart's last bar would be labelled
 * yesterday. The buckets are already local days (see usage.mjs), so build the
 * date from parts and keep it that way.
 */
function localDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function minutesSince(iso?: string): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : (Date.now() - t) / 60000;
}

function agoLabel(mins: number): string {
  if (mins < 1) return "just now";
  if (mins < 60) return `${Math.round(mins)}m ago`;
  const h = mins / 60;
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// --- top bar ---------------------------------------------------------------

function TopBar({ lastOk, offline }: { lastOk: number | null; offline: boolean }): JSX.Element {
  const now = new Date();
  const secs = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  return (
    <header class="t-top">
      <div class="t-clock">
        <span class="t-time">{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
        <span class="t-date">
          {now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
        </span>
      </div>
      <div class={`t-conn ${offline ? "is-off" : "is-on"}`}>
        <span class="t-dot" />
        {offline ? "desktop unreachable" : secs === null ? "connecting" : `synced ${secs}s ago`}
      </div>
    </header>
  );
}

// --- usage -----------------------------------------------------------------

function UsageHero({ data }: { data: Loaded<UsageData> | undefined }): JSX.Element {
  if (!isReady<UsageData>(data)) {
    return <Panel title="Claude Usage">{emptyFor(data, "refresh-usage")}</Panel>;
  }

  const stale = minutesSince(data.generatedAt);
  const isStale = stale !== null && stale > 180;

  // The headline is deliberately `output`, not `tokens`. About 95% of the token
  // figure is cache reads, so leading with it reads as "I burned 5B tokens"
  // when the honest work-done number is two orders of magnitude smaller.
  // Context volume still gets a tile, just labelled for what it is.
  //
  // Four tiles, not five: the cache-hit ratio is an all-time ratio rather than a
  // today figure, so it sits with the chart instead of breaking the row.
  const kpis = [
    { v: fmtTokens(data.today?.output ?? 0), l: "output today", sub: "tokens written" },
    { v: fmtCount(data.today?.messages ?? 0), l: "messages today", sub: null },
    { v: fmtTokens(data.today?.tokens ?? 0), l: "context today", sub: "volume processed" },
    { v: fmtCost(data.last7?.cost ?? 0), l: "last 7 days", sub: "API-equivalent" },
  ];

  return (
    <Panel
      title="Claude Usage"
      fill
      right={
        stale !== null ? (
          <span class={`t-chip ${isStale ? "is-warn" : ""}`}>{agoLabel(stale)}</span>
        ) : undefined
      }
    >
      <div class="t-kpis">
        {kpis.map((k) => (
          <div key={k.l} class="t-kpi">
            <div class="t-kpi-v">{k.v}</div>
            <div class="t-kpi-l">{k.l}</div>
            {k.sub && <div class="t-kpi-s">{k.sub}</div>}
          </div>
        ))}
      </div>
      <DailyChart
        days={asArr<UsageDay>(data.daily).slice(-14)}
        cacheHit={data.cacheHitRatio ?? 0}
      />
    </Panel>
  );
}

function DailyChart({ days, cacheHit }: { days: UsageDay[]; cacheHit: number }): JSX.Element | null {
  if (days.length === 0) return null;
  const peak = days.reduce((m, d) => Math.max(m, d.output || 0), 0) || 1;
  const todayKey = (() => {
    const n = new Date();
    const p = (x: number) => String(x).padStart(2, "0");
    return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
  })();

  return (
    <div class="t-chart-wrap">
      <div class="t-chart-head">
        <span>output tokens / day</span>
        <span class="t-chart-peak">
          peak {fmtTokens(peak)} <span class="t-sep">/</span> {Math.round(cacheHit * 100)}% cache hit
        </span>
      </div>
      <div class="t-chart" role="img" aria-label="Output tokens per day, last 14 days">
        {days.map((d) => {
          const h = Math.max(2, ((d.output || 0) / peak) * 100);
          const dt = localDate(d.date);
          // Only today's bar is labelled. Printing all 14 turns a shape you can
          // read across the desk into a wall of 9px digits you have to lean into.
          const isToday = d.date === todayKey;
          return (
            <div key={d.date} class={`t-bar-slot ${isToday ? "is-today" : ""}`}>
              <div class="t-bar-val">{isToday ? fmtTokens(d.output || 0) : ""}</div>
              <div class="t-bar-track">
                <div class="t-bar" style={{ height: `${h}%` }} />
              </div>
              <div class="t-bar-lab">
                {dt ? dt.toLocaleDateString([], { weekday: "narrow" }) : ""}
                <span class="t-bar-day">{dt ? dt.getDate() : ""}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RankPanel({ data }: { data: Loaded<UsageData> | undefined }): JSX.Element | null {
  if (!isReady<UsageData>(data)) return null;
  const models = asArr<UsageRank>(data.byModel).slice(0, 4);
  const projects = asArr<UsageRank>(data.byProject).slice(0, 6);
  const modelPeak = models.reduce((m, r) => Math.max(m, r.output || 0), 0) || 1;
  const projPeak = projects.reduce((m, r) => Math.max(m, r.output || 0), 0) || 1;

  return (
    <Panel title="Where it went" scroll>
      <div class="t-rank-head">By model</div>
      {models.map((m) => (
        <Row key={m.name} name={shortModel(m.name)} out={m.output} meta={fmtCost(m.cost)} pct={(m.output || 0) / modelPeak} />
      ))}
      <div class="t-rank-head t-rank-head-2">By project</div>
      {projects.map((p) => (
        <Row
          key={p.name}
          name={p.name}
          out={p.output}
          meta={`${p.sessions ?? 0} sess`}
          pct={(p.output || 0) / projPeak}
        />
      ))}
    </Panel>
  );
}

function Row({ name, out, meta, pct }: { name: string; out: number; meta: string; pct: number }): JSX.Element {
  return (
    <div class="t-row">
      <div class="t-row-top">
        <span class="t-row-name">{name}</span>
        <span class="t-row-out">{fmtTokens(out || 0)}</span>
        <span class="t-row-meta">{meta}</span>
      </div>
      <div class="t-row-track">
        <div class="t-row-fill" style={{ width: `${Math.max(1, pct * 100)}%` }} />
      </div>
    </div>
  );
}

// --- actions ---------------------------------------------------------------

const PRIO = (p?: string) => (p === "high" ? 0 : p === "low" ? 2 : 1);

function Actions({ data }: { data: Loaded<ActionQueue> | undefined }): JSX.Element {
  if (!isReady<ActionQueue>(data)) {
    return <Panel title="Action Queue">{emptyFor(data, "refresh-actions")}</Panel>;
  }
  const items = asArr<ActionItem>(data.items)
    .slice()
    .sort((a, b) => PRIO(a.priority) - PRIO(b.priority));

  return (
    <Panel
      title="Action Queue"
      right={items.length > 0 ? <span class="t-chip">{items.length} open</span> : undefined}
      scroll
    >
      {items.length === 0 ? (
        <div class="t-empty">Queue is clear.</div>
      ) : (
        <ul class="t-actions">
          {items.map((it, i) => (
            <li key={it.id ?? i} class={`t-action t-prio-${it.priority ?? "med"}`}>
              <span class="t-action-mark" />
              <div class="t-action-body">
                <div class="t-action-title">{it.title}</div>
                <div class="t-action-sub">
                  {it.project && <span class="t-chip t-chip-sm">{it.project}</span>}
                  {it.due && <span class="t-due">{untilLabel(it.due)}</span>}
                  {it.status === "blocked" && <span class="t-blocked">blocked</span>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// --- scorecard -------------------------------------------------------------

function ScoreStrip({ data }: { data: Loaded<Scorecard> | undefined }): JSX.Element | null {
  const stats = isReady<Scorecard>(data) ? asArr<Stat>(data.stats) : [];
  if (stats.length === 0) return null;
  return (
    <div class="t-score">
      {stats.map((s, i) => (
        <div key={s.label ?? i} class={`t-score-tile t-tone-${s.tone ?? "default"}`}>
          <div class="t-score-v">{s.value}</div>
          <div class="t-score-l">{s.label}</div>
        </div>
      ))}
    </div>
  );
}

// --- shell -----------------------------------------------------------------

function Panel({
  title,
  right,
  scroll,
  fill,
  children,
}: {
  title: string;
  right?: JSX.Element;
  /** Body scrolls internally instead of growing the page. */
  scroll?: boolean;
  /** Body stretches to the panel height so its last child can absorb the slack. */
  fill?: boolean;
  children: ComponentChildren;
}): JSX.Element {
  return (
    <section class={`t-panel ${scroll ? "is-scroll" : ""} ${fill ? "is-fill" : ""}`}>
      <div class="t-panel-head">
        <h2>{title}</h2>
        {right}
      </div>
      <div class="t-panel-body">{children}</div>
    </section>
  );
}

function emptyFor(data: unknown, script: string): JSX.Element {
  const e = (data ?? {}) as { missing?: boolean; error?: string };
  return (
    <div class="t-empty">
      {e.error ? `Could not read: ${e.error}` : `No data yet — populated by ${script}.`}
    </div>
  );
}

export function Tablet({
  data,
  lastOk,
  offline,
}: {
  data: Bundle;
  lastOk: number | null;
  offline: boolean;
}): JSX.Element {
  return (
    <div class={`t-root ${offline ? "is-offline" : ""}`}>
      <TopBar lastOk={lastOk} offline={offline} />
      <ScoreStrip data={data.scorecard} />
      <main class="t-grid">
        <UsageHero data={data.usage} />
        <div class="t-col">
          <Actions data={data["action-queue"]} />
          <RankPanel data={data.usage} />
        </div>
      </main>
    </div>
  );
}

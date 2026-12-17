import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { isReady } from "../types";
import type { UsageData, UsageRank, UsageDay, DataError, Loaded } from "../types";
import { asArr } from "../util";

/** Compact token formatting: 4639079202 -> "4.64B". */
function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}
function fmtCost(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`;
  return `$${n.toFixed(n < 10 ? 2 : 0)}`;
}
function shortModel(m: string): string {
  return m.replace(/^claude-/, "").replace(/-\d{8}$/, "");
}

export function UsageCard({ data }: { data: Loaded<UsageData> | undefined }): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<UsageData>(data);
  const daily = ready ? asArr<UsageDay>(data.daily).slice(-14) : [];
  const models = ready ? asArr<UsageRank>(data.byModel).slice(0, 4) : [];
  const projects = ready ? asArr<UsageRank>(data.byProject).slice(0, 5) : [];
  const peak = daily.reduce((m, d) => Math.max(m, d.tokens || 0), 0) || 1;

  return (
    <Card
      title="Claude Usage"
      icon="activity"
      generatedAt={ready ? data.generatedAt : undefined}
      staleMinutes={180}
    >
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-usage (reads ~/.claude logs)." />
      ) : (
        <div class="cc-usage">
          <div class="cc-usage-kpis">
            <div class="cc-usage-kpi">
              <div class="cc-usage-val">{fmtTokens(data.today?.tokens ?? 0)}</div>
              <div class="cc-usage-lab">tokens today</div>
            </div>
            <div class="cc-usage-kpi">
              <div class="cc-usage-val">{fmtTokens(data.last7?.tokens ?? 0)}</div>
              <div class="cc-usage-lab">last 7 days</div>
            </div>
            <div class="cc-usage-kpi">
              <div class="cc-usage-val">{fmtCost(data.last7?.cost ?? 0)}</div>
              <div class="cc-usage-lab">7d API-equivalent</div>
            </div>
            <div class="cc-usage-kpi">
              <div class="cc-usage-val">{fmtTokens(data.totals?.tokens ?? 0)}</div>
              <div class="cc-usage-lab">all time</div>
            </div>
            <div class="cc-usage-kpi">
              <div class="cc-usage-val">{Math.round((data.cacheHitRatio ?? 0) * 100)}%</div>
              <div class="cc-usage-lab">cache hit</div>
            </div>
          </div>

          {daily.length > 0 && (
            <div class="cc-usage-chart" role="img" aria-label="Daily token usage, last 14 days">
              {daily.map((d) => (
                <div
                  key={d.date}
                  class="cc-usage-bar-wrap"
                  title={`${d.date}: ${fmtTokens(d.tokens)} tokens, ${fmtCost(d.cost)}`}
                >
                  <div
                    class="cc-usage-bar"
                    style={{ height: `${Math.max(3, ((d.tokens || 0) / peak) * 100)}%` }}
                  />
                </div>
              ))}
            </div>
          )}

          <div class="cc-usage-split">
            <div class="cc-usage-col">
              <div class="cc-usage-head">By model</div>
              {models.map((m) => (
                <div key={m.name} class="cc-usage-row">
                  <span class="cc-usage-name">{shortModel(m.name)}</span>
                  <span class="cc-usage-meta">{fmtTokens(m.tokens)}</span>
                  <span class="cc-usage-cost">{fmtCost(m.cost)}</span>
                </div>
              ))}
            </div>
            <div class="cc-usage-col">
              <div class="cc-usage-head">By project</div>
              {projects.map((p) => (
                <div key={p.name} class="cc-usage-row">
                  <span class="cc-usage-name">{p.name}</span>
                  <span class="cc-usage-meta">{fmtTokens(p.tokens)}</span>
                  <span class="cc-usage-cost">{p.sessions ?? 0}s</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

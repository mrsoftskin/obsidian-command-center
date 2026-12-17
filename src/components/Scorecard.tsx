import { JSX } from "preact";
import { isReady } from "../types";
import type { Scorecard as ScorecardData, Stat, Loaded } from "../types";
import { asArr, timeAgo, isStale } from "../util";

export function Scorecard({ data }: { data: Loaded<ScorecardData> | undefined }): JSX.Element | null {
  const ready = isReady<ScorecardData>(data);
  const stats = ready ? asArr<Stat>(data.stats) : [];
  // Scorecard is decorative; hide it entirely until populated.
  if (stats.length === 0) return null;

  // These are the most prominent numbers on the dashboard and, unlike every
  // other card, they had no freshness cue at all - so a stale scorecard read
  // exactly like a live one.
  const generatedAt = ready ? data.generatedAt : undefined;
  const stale = generatedAt ? isStale(generatedAt, 120) : false;

  return (
    <div class="cc-scorecard">
      {stats.map((s, i) => (
        <div key={s.label ?? i} class={`cc-stat cc-tone-${s.tone ?? "default"}`}>
          <div class="cc-stat-value">{s.value}</div>
          <div class="cc-stat-label">{s.label}</div>
          {s.hint && <div class="cc-stat-hint">{s.hint}</div>}
        </div>
      ))}
      {stale && (
        <div class="cc-scorecard-stale" title={`Generated ${generatedAt}`}>
          {timeAgo(generatedAt)}
        </div>
      )}
    </div>
  );
}

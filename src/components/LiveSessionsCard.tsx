import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { isReady } from "../types";
import type { LiveSessions, LiveSession, DataError, Loaded } from "../types";
import { asArr } from "../util";

/** "3m" / "2h" / "4d" - compact enough to sit at the end of a row. */
function idleLabel(min: number): string {
  if (!Number.isFinite(min)) return "";
  if (min < 1) return "now";
  if (min < 60) return `${Math.round(min)}m`;
  if (min < 1440) return `${Math.round(min / 60)}h`;
  return `${Math.round(min / 1440)}d`;
}

function shortModel(m?: string | null): string {
  return m ? m.replace(/^claude-/, "").replace(/-\d{8}$/, "") : "";
}

const IDLE_SHOWN = 4;

export function LiveSessionsCard({
  data,
}: {
  data: Loaded<LiveSessions> | undefined;
}): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<LiveSessions>(data);
  const rows = ready ? asArr<LiveSession>(data.sessions) : [];
  const active = rows.filter((s) => s.active);
  const idleAll = rows.filter((s) => !s.active);
  const idle = idleAll.slice(0, IDLE_SHOWN);

  return (
    <Card
      title="Live Sessions"
      icon="terminal"
      generatedAt={ready ? data.generatedAt : undefined}
      staleMinutes={25}
      right={
        ready ? (
          <span class={`cc-chip ${active.length ? "is-live" : ""}`}>{active.length} active</span>
        ) : undefined
      }
    >
      {!ready ? (
        <EmptyState
          missing={err.missing}
          error={err.error}
          hint="Populated by refresh-sessions-live."
        />
      ) : rows.length === 0 ? (
        <div class="cc-empty-line">No Claude sessions found.</div>
      ) : (
        <ul class="cc-sessions-live">
          {active.map((s) => (
            <li key={s.name} class="cc-live is-live" title={s.cwd ?? s.name}>
              <span class="cc-pulse" />
              <div class="cc-live-body">
                <div class="cc-live-name">{s.name}</div>
                <div class="cc-live-sub">
                  {shortModel(s.model) && <span class="cc-chip">{shortModel(s.model)}</span>}
                  {/* Subagents each write their own transcript, so >1 stream
                      means the session has parallel work in flight. */}
                  {s.streams > 1 && <span class="cc-live-streams">{s.streams} streams</span>}
                </div>
              </div>
              <span class="cc-live-age">{idleLabel(s.idleMinutes)}</span>
            </li>
          ))}

          {idle.length > 0 && <li class="cc-live-divider">idle</li>}
          {idle.map((s) => (
            <li key={s.name} class="cc-live" title={s.cwd ?? s.name}>
              <span class="cc-pulse is-off" />
              <div class="cc-live-body">
                <div class="cc-live-name">{s.name}</div>
              </div>
              <span class="cc-live-age">{idleLabel(s.idleMinutes)}</span>
            </li>
          ))}
          {idleAll.length > IDLE_SHOWN && (
            <li class="cc-live-more">+{idleAll.length - IDLE_SHOWN} more idle</li>
          )}
        </ul>
      )}
    </Card>
  );
}

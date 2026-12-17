import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { isReady } from "../types";
import type { CalendarData, CalEvent, DataError, Loaded } from "../types";
import { fmtTime, fmtDay, groupBy, asArr } from "../util";

export function CalendarCard({ data }: { data: Loaded<CalendarData> | undefined }): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<CalendarData>(data);
  const events = ready
    ? asArr<CalEvent>(data.events).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    : [];
  // Recorded by calendar.mjs but never rendered: a 403 on every calendar looked
  // exactly like a genuinely empty week.
  const failures = ready ? asArr<string>(data.failures) : [];
  const byDay = groupBy(events, (e) => dayKey(e.start));

  return (
    <Card
      title="Calendar"
      icon="calendar"
      generatedAt={ready ? data.generatedAt : undefined}
      right={
        failures.length > 0 ? (
          <span class="cc-chip is-warn" title={failures.join("\n")}>
            {failures.length} failed
          </span>
        ) : undefined
      }
    >
      {!ready ? (
        <EmptyState
          missing={err.missing}
          error={err.error}
          hint="Populated by refresh-calendar (Google Calendar API)."
        />
      ) : events.length === 0 ? (
        <div class="cc-empty-line">
          {failures.length > 0
            ? "Could not read your calendars - see the warning above."
            : "Nothing scheduled."}
        </div>
      ) : (
        <div class="cc-cal">
          {Object.entries(byDay).map(([day, evs]) => (
            <div key={day} class="cc-cal-day">
              <div class="cc-cal-daylabel">{fmtDay(evs[0].start)}</div>
              {evs.map((e, i) => (
                <div key={e.id ?? `${e.start}:${i}`} class="cc-event">
                  <div class="cc-event-time">{e.allDay ? "all day" : fmtTime(e.start)}</div>
                  <div class="cc-event-bar" />
                  <div class="cc-event-body">
                    <div class="cc-event-title">{e.title}</div>
                    {e.location && <div class="cc-event-loc">{e.location}</div>}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toDateString();
}

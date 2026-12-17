import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import { isReady } from "../types";
import type { Briefing, BriefingFocus, DataError, Loaded } from "../types";
import { asArr, untilLabel, fmtTime } from "../util";

const SOURCE_ICON: Record<string, string> = {
  calendar: "calendar",
  actions: "check",
  mail: "mail",
  projects: "folder",
  news: "rss",
};

/**
 * Written by refresh-briefing (a local Ollama model). The prose and the numbers
 * come from different places on purpose: `facts` is computed in plain JS by the
 * script, so the stat row stays correct even when the model produced nothing.
 */
export function BriefingCard({ data }: { data: Loaded<Briefing> | undefined }): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<Briefing>(data);
  const facts = ready ? (data.facts ?? ({} as Briefing["facts"])) : ({} as Briefing["facts"]);
  const focus = ready ? asArr<BriefingFocus>(data.focus) : [];
  const watch = ready ? asArr<string>(data.watch) : [];

  // A number from a source that has not refreshed in days is worse than no
  // number: it reads as current. Suppress those stats and say so instead.
  const staleSources = ready ? asArr<string>(facts.staleSources) : [];
  const isStale = (src: string) => staleSources.includes(src);

  const stats: { label: string; value: string; tone?: string }[] = [];
  if (ready) {
    const calFresh = !isStale("calendar");
    const n = facts.nextEvent;
    if (calFresh && n?.start) {
      stats.push({ label: "Next", value: `${fmtTime(n.start)} ${untilLabel(n.start)}`.trim() });
    }
    if (calFresh && facts.eventsToday)
      stats.push({ label: "Today", value: `${facts.eventsToday} events` });
    if (facts.overdueActions)
      stats.push({ label: "Overdue", value: String(facts.overdueActions), tone: "bad" });
    if (facts.dueTodayActions)
      stats.push({ label: "Due today", value: String(facts.dueTodayActions), tone: "warn" });
    if (facts.openActions) stats.push({ label: "Open", value: String(facts.openActions) });
    if (!isStale("gmail-highlights") && facts.unreadMail)
      stats.push({ label: "Unread", value: String(facts.unreadMail), tone: "warn" });
    if (facts.dirtyRepos)
      stats.push({ label: "Uncommitted", value: `${facts.dirtyRepos} repos`, tone: "warn" });
    if (facts.unpushedRepos)
      stats.push({ label: "Unpushed", value: `${facts.unpushedRepos} repos`, tone: "warn" });
  }

  const staleLabel: Record<string, string> = {
    calendar: "calendar",
    "gmail-highlights": "mail",
    "action-queue": "tasks",
    "project-board": "projects",
    news: "news",
  };

  return (
    <Card
      title="Briefing"
      icon="brain"
      span={3}
      generatedAt={ready ? data.generatedAt : undefined}
      staleMinutes={360}
      right={
        ready && data.model ? (
          <span class="cc-chip" title={`Generated locally by ${data.model}`}>
            local
          </span>
        ) : undefined
      }
    >
      {!ready ? (
        <EmptyState
          missing={err.missing}
          error={err.error}
          hint="Populated by refresh-briefing (local Ollama model)."
        />
      ) : (
        <div class="cc-brief">
          {data.headline && <p class="cc-brief-headline">{data.headline}</p>}

          {stats.length > 0 && (
            <div class="cc-brief-stats">
              {stats.map((s) => (
                <div key={s.label} class={`cc-brief-stat ${s.tone ? `is-${s.tone}` : ""}`}>
                  <span class="cc-brief-stat-value">{s.value}</span>
                  <span class="cc-brief-stat-label">{s.label}</span>
                </div>
              ))}
            </div>
          )}

          {focus.length > 0 && (
            <ol class="cc-brief-focus">
              {focus.map((f, i) => (
                <li key={`${f.title}:${i}`} class="cc-brief-focus-item">
                  <span class="cc-brief-focus-icon">
                    <Icon name={SOURCE_ICON[f.source ?? ""] ?? "dot"} size={13} />
                  </span>
                  <div>
                    <div class="cc-brief-focus-title">{f.title}</div>
                    {f.why && <div class="cc-brief-focus-why">{f.why}</div>}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {watch.length > 0 && (
            <div class="cc-brief-watch">
              <div class="cc-brief-watch-head">Watch</div>
              <ul>
                {watch.map((w, i) => (
                  <li key={`${w}:${i}`}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Name the sources whose numbers were withheld, so a suppressed stat
              reads as "not refreshed" rather than "nothing to report". */}
          {staleSources.length > 0 && (
            <div class="cc-brief-stale">
              <Icon name="clock" size={13} />
              <span>
                {staleSources.map((s) => staleLabel[s] ?? s).join(" and ")} not refreshed - those
                figures are hidden until the next fetch.
              </span>
            </div>
          )}

          {/* The model failing is a normal state, not an error: the counts above
              are still live, so say what is missing and why without shouting. */}
          {data.degraded && (
            <div class="cc-brief-degraded">
              <Icon name="alert" size={13} />
              <span>{data.reason || "No briefing text this run."}</span>
            </div>
          )}

          {!data.headline && !data.degraded && focus.length === 0 && (
            <div class="cc-empty-line">Nothing worth flagging.</div>
          )}
        </div>
      )}
    </Card>
  );
}

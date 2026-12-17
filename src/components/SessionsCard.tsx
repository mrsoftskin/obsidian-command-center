import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import type CommandCenterPlugin from "../main";
import { isReady } from "../types";
import type { RecentSessions, SessionRow, DataError, Loaded } from "../types";
import { timeAgo, asArr } from "../util";

export function SessionsCard({
  data,
  plugin,
}: {
  data: Loaded<RecentSessions> | undefined;
  plugin: CommandCenterPlugin;
}): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<RecentSessions>(data);
  const sessions = ready
    ? asArr<SessionRow>(data.sessions).sort((a, b) => Date.parse(b.when) - Date.parse(a.when))
    : [];

  function open(s: SessionRow) {
    if (s.path) void plugin.app.workspace.openLinkText(s.path, "", false);
  }

  return (
    <Card title="Recent Claude Sessions" icon="brain" generatedAt={ready ? data.generatedAt : undefined}>
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-sessions (scans Projects/*/Conversations)." />
      ) : sessions.length === 0 ? (
        <div class="cc-empty-line">No recent sessions.</div>
      ) : (
        <ul class="cc-list">
          {sessions.map((s, i) => (
            <li
              key={s.path ?? `${s.project}:${s.when}:${i}`}
              class={`cc-session ${s.path ? "is-link" : ""}`}
              onClick={() => open(s)}
            >
              <span class="cc-session-icon">
                <Icon name="terminal" size={14} />
              </span>
              <div class="cc-session-body">
                <div class="cc-session-title">{s.title ?? s.project}</div>
                <div class="cc-session-sub">
                  <span class="cc-chip">{s.project}</span>
                  <span class="cc-session-when">{timeAgo(s.when)}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

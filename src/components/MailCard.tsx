import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import { isReady } from "../types";
import type { GmailHighlights, MailThread, DataError, Loaded } from "../types";
import { timeAgo, safeHref, asArr } from "../util";

export function MailCard({ data }: { data: Loaded<GmailHighlights> | undefined }): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<GmailHighlights>(data);
  const threads = ready ? asArr<MailThread>(data.threads) : [];
  return (
    <Card title="Email Highlights" icon="mail" span={2} generatedAt={ready ? data.generatedAt : undefined}>
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-gmail (Gmail MCP)." />
      ) : threads.length === 0 ? (
        <div class="cc-empty-line">Inbox is quiet.</div>
      ) : (
        <ul class="cc-list">
          {threads.map((t, i) => {
            const href = safeHref(t.link);
            return (
              <li key={t.id ?? i} class={`cc-mail ${t.unread ? "is-unread" : ""}`}>
                <div class="cc-mail-top">
                  <span class="cc-mail-from">{t.from}</span>
                  {t.date && <span class="cc-mail-date">{timeAgo(t.date)}</span>}
                </div>
                <div class="cc-mail-subject">
                  {t.unread && <span class="cc-mail-unread-dot" />}
                  {href !== "#" ? (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      {t.subject} <Icon name="external" size={12} />
                    </a>
                  ) : (
                    t.subject
                  )}
                </div>
                {t.snippet && <div class="cc-mail-snippet">{t.snippet}</div>}
                {t.labels && t.labels.length > 0 && (
                  <div class="cc-mail-labels">
                    {t.labels.map((l) => (
                      <span key={l} class="cc-chip">{l}</span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

import { JSX } from "preact";
import { useState } from "preact/hooks";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import { isReady } from "../types";
import type { ActionQueue as ActionQueueData, ActionItem, DataError, Loaded } from "../types";
import type CommandCenterPlugin from "../main";
import { completeTask } from "../tasks";
import { untilLabel, asArr } from "../util";

type Lens = "all" | "high" | "blocked";

/**
 * Tasks in these notes are written as paragraphs - the longest is 447
 * characters - so the raw title is a wall of text. Take the leading clause as
 * the headline and keep the rest for the expanded view.
 */
function splitTitle(raw: string): { head: string; rest: string } {
  const clean = String(raw ?? "")
    .replace(/\*\*/g, "")
    .trim();
  if (clean.length <= 110) return { head: clean, rest: "" };
  // Prefer a natural break; fall back to a word boundary near the limit.
  const brk = clean.search(/(?:\s[-–—]\s|[.;:]\s|\()/);
  const cut = brk > 30 && brk < 130 ? brk : clean.lastIndexOf(" ", 110);
  const at = cut > 30 ? cut : 110;
  return { head: clean.slice(0, at).trim(), rest: clean.slice(at).trim() };
}

export function ActionQueue({
  data,
  plugin,
}: {
  data: Loaded<ActionQueueData> | undefined;
  plugin: CommandCenterPlugin;
}): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<ActionQueueData>(data);

  const [done, setDone] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [lens, setLens] = useState<Lens>("all");
  const [note, setNote] = useState<string>("all");

  const all = ready ? asArr<ActionItem>(data.items) : [];
  const byNote = ready ? data.byNote ?? {} : {};
  const byPriority = ready ? data.byPriority ?? {} : {};
  const totalOpen = ready ? data.totalOpen ?? all.length : 0;

  const notes = Object.keys(byNote).sort((a, b) => (byNote[b] ?? 0) - (byNote[a] ?? 0));

  const matchesLens = (it: ActionItem) =>
    lens === "all" ||
    (lens === "high" && it.priority === "high") ||
    (lens === "blocked" && it.status === "blocked");

  const items = all
    .filter(matchesLens)
    .filter((it) => note === "all" || it.note === note)
    .filter((it) => !done[keyOf(it)]);

  async function toggle(it: ActionItem) {
    const k = keyOf(it);
    if (done[k] || busy) return;
    setBusy(k);
    const ok = await completeTask(plugin, it);
    if (ok) {
      setDone((d) => ({ ...d, [k]: true }));
      plugin.autoRefresh?.runFast();
    }
    setBusy(null);
  }

  return (
    <Card
      title="Action Queue"
      icon="bolt"
      span={2}
      scroll
      generatedAt={ready ? data.generatedAt : undefined}
      right={
        ready ? (
          <span class="cc-chip" title={`${all.length} loaded of ${totalOpen} open`}>
            {totalOpen} open
          </span>
        ) : undefined
      }
    >
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-actions." />
      ) : all.length === 0 ? (
        <div class="cc-empty-line">Queue is clear.</div>
      ) : (
        <>
          <div class="cc-filters">
            <div class="cc-seg">
              {(
                [
                  ["all", "All", totalOpen],
                  ["high", "High", byPriority.high ?? 0],
                  ["blocked", "Blocked", ready ? data.blockedTotal ?? 0 : 0],
                ] as [Lens, string, number][]
              ).map(([k, label, n]) => (
                <button
                  key={k}
                  class={`cc-seg-btn ${lens === k ? "is-on" : ""}`}
                  onClick={() => setLens(k)}
                >
                  {label}
                  <span class="cc-seg-n">{n}</span>
                </button>
              ))}
            </div>

            {notes.length > 1 && (
              <div class="cc-cats">
                <button
                  class={`cc-cat ${note === "all" ? "is-on" : ""}`}
                  onClick={() => setNote("all")}
                >
                  All notes
                </button>
                {notes.map((n) => (
                  <button
                    key={n}
                    class={`cc-cat ${note === n ? "is-on" : ""}`}
                    onClick={() => setNote(n)}
                    title={n}
                  >
                    {n.replace(/^\d+\s*-\s*/, "")}
                    <span class="cc-seg-n">{byNote[n]}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {items.length === 0 ? (
            <div class="cc-empty-line">Nothing matches that filter.</div>
          ) : (
            <ul class="cc-list">
              {items.map((it, i) => {
                const k = keyOf(it);
                const canTick = !!it.file && typeof it.line === "number" && !!it.raw;
                const { head, rest } = splitTitle(it.title);
                const expanded = !!open[k];
                return (
                  <li key={it.id ?? i} class={`cc-action cc-status-${it.status ?? "todo"}`}>
                    {canTick ? (
                      <button
                        class="cc-action-check"
                        disabled={busy === k}
                        aria-label={`Mark "${head}" done`}
                        title={`Tick off in ${it.note}`}
                        onClick={() => void toggle(it)}
                      />
                    ) : (
                      <span class={`cc-action-icon cc-prio-${it.priority ?? "med"}`}>
                        <Icon name="dot" size={14} />
                      </span>
                    )}
                    <div class="cc-action-body">
                      <div class="cc-action-title">{head}</div>
                      {rest && (
                        <>
                          {expanded && <div class="cc-action-rest">{rest}</div>}
                          <button
                            class="cc-action-more"
                            onClick={() => setOpen((o) => ({ ...o, [k]: !o[k] }))}
                          >
                            {expanded ? "less" : "more"}
                          </button>
                        </>
                      )}
                      <div class="cc-action-sub">
                        {it.priority === "high" && <span class="cc-tag-high">high</span>}
                        {it.status === "blocked" && <span class="cc-tag-blocked">blocked</span>}
                        {it.note && note === "all" && (
                          <span class="cc-chip">{it.note.replace(/^\d+\s*-\s*/, "")}</span>
                        )}
                        {it.due && <span class="cc-due">{untilLabel(it.due)}</span>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

/** Stable per-task key: the scanner's id, else file+line, else the title. */
function keyOf(it: ActionItem): string {
  return it.id ?? (it.file ? `${it.file}#${it.line}` : it.title);
}

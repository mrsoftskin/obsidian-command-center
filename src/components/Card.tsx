import { ComponentChildren, JSX } from "preact";
import { Icon } from "../icons";
import { timeAgo, isStale } from "../util";

export function Card({
  title,
  icon,
  generatedAt,
  staleMinutes = 90,
  accent,
  right,
  span,
  scroll,
  children,
}: {
  title: string;
  icon?: string;
  generatedAt?: string;
  staleMinutes?: number;
  accent?: string;
  right?: ComponentChildren;
  span?: 1 | 2 | 3;
  /** Cap the body height and scroll inside, so a long list can't dominate the page. */
  scroll?: boolean;
  children: ComponentChildren;
}): JSX.Element {
  const stale = generatedAt ? isStale(generatedAt, staleMinutes) : false;
  const style = accent ? { "--cc-accent": accent } as JSX.CSSProperties : undefined;
  return (
    <section class={`cc-card ${span ? `cc-span-${span}` : ""}`} style={style}>
      <header class="cc-card-head">
        <div class="cc-card-title">
          {icon && <Icon name={icon} size={15} />}
          <span>{title}</span>
        </div>
        <div class="cc-card-meta">
          {right}
          {generatedAt && (
            <span class={`cc-fresh ${stale ? "is-stale" : ""}`} title={`updated ${generatedAt}`}>
              <span class="cc-fresh-dot" />
              {timeAgo(generatedAt)}
            </span>
          )}
        </div>
      </header>
      <div class={`cc-card-body ${scroll ? "is-scroll" : ""}`}>{children}</div>
    </section>
  );
}

export function EmptyState({
  missing,
  error,
  hint,
}: {
  missing?: boolean;
  error?: string;
  hint?: string;
}): JSX.Element {
  return (
    <div class="cc-empty">
      <Icon name={error ? "alert" : "dot"} size={18} />
      <div>
        <div class="cc-empty-title">{error ? "Data error" : missing ? "No data yet" : "Empty"}</div>
        <div class="cc-empty-hint">{error ? error : hint ?? "Run the refresh script to populate this card."}</div>
      </div>
    </div>
  );
}

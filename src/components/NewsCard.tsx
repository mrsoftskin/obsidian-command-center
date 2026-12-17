import { JSX } from "preact";
import { useState } from "preact/hooks";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import { isReady } from "../types";
import type { NewsData, NewsItem, DataError, Loaded } from "../types";
import { timeAgo, safeHref, asArr } from "../util";

type Media = "all" | "article" | "video";

/** Work first, then leisure - anything unlisted sorts after these. */
const CATEGORY_ORDER = ["AI", "Real Estate", "Finance", "Tech", "Cars", "Golf", "Gaming"];

const CATEGORY_ICON: Record<string, string> = {
  AI: "brain",
  "Real Estate": "folder",
  Finance: "activity",
  Tech: "terminal",
  Cars: "bolt",
  Golf: "spark",
  Gaming: "dot",
};

export function NewsCard({ data }: { data: Loaded<NewsData> | undefined }): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<NewsData>(data);
  const all = ready ? asArr<NewsItem>(data.items) : [];
  const failures = ready ? asArr<string>(data.failures) : [];

  const [media, setMedia] = useState<Media>("all");
  const [cat, setCat] = useState<string>("all");

  // Chips are derived from the data, not hardcoded: adding a category in
  // news-sources.json makes it appear here with no code change.
  const categories = [...new Set(all.map((i) => i.category || "Other"))].sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a);
    const ib = CATEGORY_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });

  const byMedia = all.filter((i) => media === "all" || (i.type ?? "article") === media);
  const items = byMedia.filter((i) => cat === "all" || (i.category || "Other") === cat);

  // Counts reflect the OTHER active filter, so a chip never promises rows that
  // the current media selection would hide.
  const countFor = (c: string) =>
    c === "all" ? byMedia.length : byMedia.filter((i) => (i.category || "Other") === c).length;
  const mediaCount = (m: Media) =>
    m === "all"
      ? all.filter((i) => cat === "all" || (i.category || "Other") === cat).length
      : all.filter(
          (i) => (i.type ?? "article") === m && (cat === "all" || (i.category || "Other") === cat),
        ).length;

  return (
    <Card
      title="News & Signals"
      icon="rss"
      span={3}
      generatedAt={ready ? data.generatedAt : undefined}
      staleMinutes={360}
      right={
        <>
          {failures.length > 0 && (
            <span class="cc-chip is-warn" title={failures.join("\n")}>
              {failures.length} failed
            </span>
          )}
          {all.length > 0 && <span class="cc-chip">{items.length}</span>}
        </>
      }
    >
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-news." />
      ) : all.length === 0 ? (
        <div class="cc-empty-line">No signals.</div>
      ) : (
        <>
          <div class="cc-filters">
            <div class="cc-seg">
              {(["all", "article", "video"] as Media[]).map((m) => (
                <button
                  key={m}
                  class={`cc-seg-btn ${media === m ? "is-on" : ""}`}
                  onClick={() => setMedia(m)}
                >
                  {m === "all" ? "All" : m === "article" ? "Articles" : "Videos"}
                  <span class="cc-seg-n">{mediaCount(m)}</span>
                </button>
              ))}
            </div>

            <div class="cc-cats">
              <button
                class={`cc-cat ${cat === "all" ? "is-on" : ""}`}
                onClick={() => setCat("all")}
              >
                Everything
                <span class="cc-seg-n">{countFor("all")}</span>
              </button>
              {categories.map((c) => {
                const n = countFor(c);
                return (
                  <button
                    key={c}
                    class={`cc-cat ${cat === c ? "is-on" : ""} ${n === 0 ? "is-empty" : ""}`}
                    onClick={() => setCat(c)}
                    disabled={n === 0}
                  >
                    <Icon name={CATEGORY_ICON[c] ?? "dot"} size={11} />
                    {c}
                    <span class="cc-seg-n">{n}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {items.length === 0 ? (
            <div class="cc-empty-line">Nothing here right now.</div>
          ) : (
            <div class="cc-news">
              {items.map((n, i) => {
                const href = safeHref(n.url);
                const isVideo = n.type === "video";
                return (
                  <a
                    key={n.url ?? `${n.title}:${i}`}
                    class={`cc-news-item ${isVideo ? "is-video" : ""}`}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {isVideo && n.thumbnail && (
                      <div class="cc-news-thumb">
                        <img src={n.thumbnail} alt="" loading="lazy" />
                        <span class="cc-news-play">
                          <Icon name="chevron" size={12} />
                        </span>
                      </div>
                    )}
                    <div class="cc-news-top">
                      <span class="cc-news-source">
                        {isVideo && <Icon name="spark" size={10} />}
                        {n.channel || n.source}
                      </span>
                      {n.date && <span class="cc-news-date">{timeAgo(n.date)}</span>}
                    </div>
                    <div class="cc-news-title">{n.title}</div>
                    {!isVideo && n.summary && <div class="cc-news-summary">{n.summary}</div>}
                    {/* Tier survives as a quiet marker so "must-read" is still
                        visible once the list is grouped by topic instead. */}
                    {n.tier === 1 && <span class="cc-news-tier1">must-read</span>}
                  </a>
                );
              })}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

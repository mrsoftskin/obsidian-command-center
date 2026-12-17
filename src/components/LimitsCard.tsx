import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import { isReady } from "../types";
import type { UsageLimits, LimitWindow, LimitBurn, DataError, Loaded } from "../types";
import { untilLabel } from "../util";

/** Colour by headroom, not by raw value: 80%+ of a window is worth reacting to. */
function utilTone(u: number | null): string {
  if (u === null) return "idle";
  if (u >= 0.85) return "bad";
  if (u >= 0.6) return "warn";
  return "good";
}

function Meter({
  label,
  win,
  sub,
  binding,
}: {
  label: string;
  win?: LimitWindow;
  sub: string;
  binding?: boolean;
}): JSX.Element {
  const u = typeof win?.utilization === "number" ? win.utilization : null;
  const pct = u === null ? null : Math.round(u * 100);
  const reset = untilLabel(win?.resetAt ?? undefined);

  return (
    <div class={`cc-meter cc-tone-${utilTone(u)}`}>
      <div class="cc-meter-head">
        <span class="cc-meter-label">
          {label}
          {binding && <span class="cc-meter-binding" title="The window you will hit first">binding</span>}
        </span>
        {reset && <span class="cc-meter-reset">resets {reset}</span>}
      </div>
      <div class="cc-meter-val">{pct === null ? "--" : `${pct}%`}</div>
      <div class="cc-meter-track">
        {/* Floor the width so a non-zero value is never an invisible sliver. */}
        <div class="cc-meter-fill" style={{ width: `${Math.min(100, Math.max(1.5, pct ?? 0))}%` }} />
      </div>
      <div class="cc-meter-sub">
        {sub}
        {win?.status && win.status !== "allowed" ? ` - ${win.status}` : ""}
      </div>
    </div>
  );
}

/**
 * The actionable line: not "you are at 13%" but "at this rate you hit the cap
 * at 4:15pm". Deliberately silent until there is enough history to mean it -
 * a wrong projection here is worse than none.
 */
function Burn({ burn }: { burn?: LimitBurn | null }): JSX.Element | null {
  if (!burn) {
    return (
      <div class="cc-burn is-idle">
        <Icon name="activity" size={12} />
        <span>Measuring burn rate...</span>
      </div>
    );
  }

  const pph = Math.round(burn.perHour * 100);

  // A rolling window sheds old usage, so falling is normal and good news.
  if (burn.perHour <= 0) {
    return (
      <div class="cc-burn is-good">
        <Icon name="check" size={12} />
        <span>Not climbing{pph < 0 ? ` (${pph}%/hr, recovering)` : ""}</span>
      </div>
    );
  }

  if (!burn.exhaustAt || !burn.willExhaust) {
    return (
      <div class="cc-burn is-good">
        <Icon name="check" size={12} />
        <span>
          {pph}%/hr - clears the window before the cap
        </span>
      </div>
    );
  }

  return (
    <div class="cc-burn is-bad">
      <Icon name="alert" size={12} />
      <span>
        {pph}%/hr - hits the cap {untilLabel(burn.exhaustAt)} (
        {new Date(burn.exhaustAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})
      </span>
    </div>
  );
}

export function LimitsCard({ data }: { data: Loaded<UsageLimits> | undefined }): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<UsageLimits>(data);
  const bindingWeek = ready && data.binding === "seven_day";

  return (
    <Card
      title="Plan Limits"
      icon="clock"
      generatedAt={ready ? data.generatedAt : undefined}
      // The probe runs on the ~10 min fast cadence, so much past that means the
      // poller is wedged and the percentages on screen are not current.
      staleMinutes={25}
      right={ready && data.plan ? <span class="cc-chip">{data.plan}</span> : undefined}
    >
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-limits." />
      ) : (
        <>
          <div class="cc-meters">
            <Meter label="Session" win={data.session} sub="rolling 5 hours" binding={!bindingWeek} />
            <Meter label="Week" win={data.week} sub="rolling 7 days" binding={bindingWeek} />
          </div>
          <Burn burn={data.burn} />
        </>
      )}
    </Card>
  );
}

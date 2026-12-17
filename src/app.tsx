import { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { DataStore } from "./data";
import type CommandCenterPlugin from "./main";
import { Icon } from "./icons";
import { runAction } from "./runner";
import { Boundary } from "./components/Boundary";
import { Hero } from "./components/Hero";
import { Scorecard } from "./components/Scorecard";
import { BriefingCard } from "./components/BriefingCard";
import { ActionQueue } from "./components/ActionQueue";
import { ProjectBoard } from "./components/ProjectBoard";
import { SkillsLauncher } from "./components/SkillsLauncher";
import { CalendarCard } from "./components/CalendarCard";
import { MailCard } from "./components/MailCard";
import { NewsCard } from "./components/NewsCard";
import { SessionsCard } from "./components/SessionsCard";
import { UsageCard } from "./components/UsageCard";
import { LimitsCard } from "./components/LimitsCard";
import { LiveSessionsCard } from "./components/LiveSessionsCard";

type Tab = "command" | "news" | "intel";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "command", label: "Command Center", icon: "dashboard" },
  { id: "news", label: "News & Signals", icon: "rss" },
  { id: "intel", label: "Intelligence", icon: "brain" },
];

export function App({
  plugin,
  store,
}: {
  plugin: CommandCenterPlugin;
  store: DataStore;
}): JSX.Element {
  const [, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>("command");
  const [spinning, setSpinning] = useState(false);

  // Re-render whenever the data store changes.
  useEffect(() => store.subscribe(() => setTick((t) => t + 1)), [store]);

  // The store holds parsed JSON as `unknown`; each card validates its own slot
  // with isReady() before use, so a loose accessor here is intentional.
  const d = store.data as Record<string, any>;

  async function refresh() {
    setSpinning(true);
    await store.refreshAll();
    window.setTimeout(() => setSpinning(false), 500);
  }

  return (
    <div class="cc-shell">
      <nav class="cc-topbar">
        <div class="cc-brand">
          <Icon name="bolt" size={18} />
          <span>Command Center</span>
        </div>
        <div class="cc-tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              class={`cc-tab ${tab === t.id ? "is-active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              <Icon name={t.icon} size={15} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <button class={`cc-refresh-btn ${spinning ? "is-spinning" : ""}`} onClick={refresh} title="Re-read data">
          <Icon name="refresh" size={16} />
        </button>
      </nav>

      <div class="cc-scroll">
        {tab === "command" && (
          <div class="cc-page">
            <Boundary><Hero plugin={plugin} data={d} /></Boundary>
            <Boundary><Scorecard data={d.scorecard} /></Boundary>
            {/* Spans are chosen so each row fills all 12 columns exactly:
                12 / 12 / 4+4+4 / 8+4 / 12. A row that does not add up leaves a
                hole, which is what made the page look assembled at random. */}
            <div class="cc-grid">
              {/* Reads everything below it, so it leads. */}
              <Boundary><BriefingCard data={d.briefing} /></Boundary>
              {/* A launcher reads better as a full-width strip of buttons than
                  as a narrow column with a short, empty-looking body. */}
              <Boundary>
                <SkillsLauncher data={d.skills} onRun={(a) => void runAction(plugin, a)} />
              </Boundary>
              {/* Status row: all three are "check before starting a big run". */}
              <Boundary><LimitsCard data={d.limits} /></Boundary>
              <Boundary><LiveSessionsCard data={d["live-sessions"]} /></Boundary>
              <Boundary><UsageCard data={d.usage} /></Boundary>
              {/* Work row. */}
              <Boundary><ActionQueue data={d["action-queue"]} plugin={plugin} /></Boundary>
              <Boundary><CalendarCard data={d.calendar} /></Boundary>
              <Boundary>
                <ProjectBoard
                  data={d["project-board"]}
                  plugin={plugin}
                  onRun={(a) => void runAction(plugin, a)}
                />
              </Boundary>
            </div>
          </div>
        )}

        {tab === "news" && (
          <div class="cc-page">
            <div class="cc-grid">
              <Boundary><NewsCard data={d.news} /></Boundary>
            </div>
          </div>
        )}

        {tab === "intel" && (
          <div class="cc-page">
            <div class="cc-grid">
              <Boundary><MailCard data={d["gmail-highlights"]} /></Boundary>
              <Boundary><SessionsCard data={d["recent-sessions"]} plugin={plugin} /></Boundary>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

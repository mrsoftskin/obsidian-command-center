import { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type CommandCenterPlugin from "../main";
import type { DataBundle } from "../data";
import { isReady } from "../types";
import type { ProjectBoard, ActionQueue, ProjectRow, ActionItem } from "../types";
import { asArr } from "../util";

export function Hero({
  plugin,
  data,
}: {
  plugin: CommandCenterPlugin;
  data: DataBundle;
}): JSX.Element {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const board = data["project-board"] as ProjectBoard | undefined;
  const queue = data["action-queue"] as ActionQueue | undefined;
  const projects = isReady<ProjectBoard>(board) ? asArr<ProjectRow>(board.projects) : [];
  const items = isReady<ActionQueue>(queue) ? asArr<ActionItem>(queue.items) : [];
  const projectCount = projects.length;
  const blocked = items.filter((i) => i.status === "blocked").length;
  const open = items.filter((i) => i.status !== "done").length;

  const hour = now.getHours();
  const greeting = hour < 5 ? "Burning the midnight oil" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const status = blocked > 0 ? "attention" : "online";

  const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const date = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });

  return (
    <header class="cc-hero">
      <div class="cc-hero-glow" />
      <div class="cc-hero-left">
        <div class={`cc-status cc-status-${status}`}>
          <span class="cc-status-dot" />
          {status === "online" ? "All systems online" : `${blocked} blocked`}
        </div>
        <h1 class="cc-hero-name">
          {greeting}, {plugin.settings.operatorName}.
        </h1>
        <div class="cc-hero-tag">{plugin.settings.tagline}</div>
        <div class="cc-hero-quick">
          <span><strong>{projectCount}</strong> projects</span>
          <span class="cc-sep">/</span>
          <span><strong>{open}</strong> open actions</span>
          <span class="cc-sep">/</span>
          <span><strong>{blocked}</strong> blocked</span>
        </div>
      </div>
      <div class="cc-hero-right">
        <div class="cc-clock">{time}</div>
        <div class="cc-hero-date">{date}</div>
      </div>
    </header>
  );
}

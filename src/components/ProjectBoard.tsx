import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import type CommandCenterPlugin from "../main";
import { isReady } from "../types";
import type { ProjectBoard as ProjectBoardData, DataError, Loaded, ProjectRow, SkillAction } from "../types";
import { timeAgo, groupBy, asArr } from "../util";

export function ProjectBoard({
  data,
  plugin,
  onRun,
}: {
  data: Loaded<ProjectBoardData> | undefined;
  plugin: CommandCenterPlugin;
  onRun: (a: SkillAction) => void;
}): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<ProjectBoardData>(data);
  const projects = ready ? asArr<ProjectRow>(data.projects) : [];
  const groups = groupBy(projects, (p) => p.group ?? "Projects");

  function openNote(p: ProjectRow) {
    if (p.link) void plugin.app.workspace.openLinkText(p.link, "", false);
  }

  return (
    <Card
      title="Project Board"
      icon="folder"
      span={3}
      scroll
      generatedAt={ready ? data.generatedAt : undefined}
    >
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Populated by refresh-projects." />
      ) : projects.length === 0 ? (
        <div class="cc-empty-line">No projects found.</div>
      ) : (
        <div class="cc-board">
          {Object.entries(groups).map(([group, rows]) => (
            <div key={group} class="cc-board-group">
              <div class="cc-board-group-label">{group}</div>
              <div class="cc-board-rows">
                {rows.map((p) => (
                  <div key={p.name} class={`cc-proj cc-tone-${p.tone ?? "idle"}`}>
                    {/* Focusable + Enter/Space: it behaves like a button, so it
                        has to be reachable without a mouse. */}
                    <div
                      class={`cc-proj-main ${p.link ? "is-link" : ""}`}
                      onClick={() => openNote(p)}
                      onKeyDown={(e: KeyboardEvent) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openNote(p);
                        }
                      }}
                      role={p.link ? "button" : undefined}
                      tabIndex={p.link ? 0 : undefined}
                      title={p.lastCommit ? `Last commit: ${p.lastCommit}` : p.name}
                    >
                      <span class="cc-proj-dot" />
                      <span class="cc-proj-name">{p.name}</span>
                      {p.status && <span class="cc-proj-status">{p.status}</span>}
                    </div>

                    <div class="cc-proj-meta">
                      {p.branch && (
                        <span class="cc-git-branch" title={p.upstream ? `tracking ${p.upstream}` : "no upstream"}>
                          <Icon name="folder" size={10} />
                          {p.branch}
                        </span>
                      )}
                      {!!p.dirty && <span class="cc-git-dirty">{p.dirty} changed</span>}
                      {!!p.ahead && (
                        <span
                          class="cc-git-ahead"
                          title={p.localOnly ? "No upstream - counted against all remotes" : undefined}
                        >
                          {p.ahead} unpushed{p.localOnly ? " (no upstream)" : ""}
                        </span>
                      )}
                      {!!p.behind && <span class="cc-git-behind">{p.behind} behind</span>}
                      {p.gitError && p.gitError !== "ENOREPO" && (
                        <span class="cc-git-behind" title={`git error: ${p.gitError}`}>
                          {p.gitError === "ENOPATH" ? "path not found" : "git unreadable"}
                        </span>
                      )}
                      {p.updated && <span class="cc-proj-updated">{timeAgo(p.updated)}</span>}
                    </div>

                    {p.repo && (
                      <div class="cc-proj-actions">
                        <button
                          class="cc-proj-act"
                          title={`Start a Claude session in ${p.repo}`}
                          onClick={() => onRun({ type: "claude", path: p.repo! })}
                        >
                          <Icon name="terminal" size={13} />
                          Claude
                        </button>
                        <button
                          class="cc-proj-act"
                          title={`Open ${p.repo} in VS Code`}
                          onClick={() => onRun({ type: "vscode", path: p.repo! })}
                        >
                          <Icon name="brain" size={13} />
                          Code
                        </button>
                        <button
                          class="cc-proj-act"
                          title={`Reveal ${p.repo} in Explorer`}
                          onClick={() => onRun({ type: "reveal", path: p.repo! })}
                        >
                          <Icon name="external" size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

import { JSX } from "preact";
import { Card, EmptyState } from "./Card";
import { Icon } from "../icons";
import { isReady } from "../types";
import type { Skills, SkillTile, SkillAction, DataError, Loaded } from "../types";
import { asArr } from "../util";

export function SkillsLauncher({
  data,
  onRun,
}: {
  data: Loaded<Skills> | undefined;
  onRun: (a: SkillAction) => void;
}): JSX.Element {
  const err = (data ?? {}) as DataError;
  const ready = isReady<Skills>(data);
  const tiles = ready ? asArr<SkillTile>(data.tiles) : [];
  return (
    <Card title="Skills" icon="terminal" span={3}>
      {!ready ? (
        <EmptyState missing={err.missing} error={err.error} hint="Edit skills.json to add launcher tiles." />
      ) : tiles.length === 0 ? (
        <div class="cc-empty-line">No tiles configured.</div>
      ) : (
        <div class="cc-skills">
          {tiles.map((t) => (
            <button
              key={t.id}
              class="cc-skill"
              style={t.accent ? ({ "--cc-accent": t.accent } as JSX.CSSProperties) : undefined}
              onClick={() => onRun(t.action)}
              title={t.description ?? t.label}
            >
              <span class="cc-skill-icon">
                <Icon name={t.icon ?? "spark"} size={18} />
              </span>
              <span class="cc-skill-label">{t.label}</span>
              {t.description && <span class="cc-skill-desc">{t.description}</span>}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

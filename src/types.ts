// Shared data contracts between the refresh scripts (which WRITE these JSON
// files) and the dashboard cards (which READ them). Every file carries
// `generatedAt` (ISO string) so cards can show freshness / staleness.

export type Tone = "default" | "good" | "warn" | "bad" | "idle";

export interface Stat {
  label: string;
  value: string | number;
  hint?: string;
  tone?: Tone;
  /** The things this number counted, so a card can expand the tile to show them. */
  items?: string[];
}
export interface Scorecard {
  generatedAt: string;
  stats: Stat[];
}

export interface ActionItem {
  id?: string;
  title: string;
  project?: string;
  due?: string;
  priority?: "low" | "med" | "high";
  status?: "todo" | "doing" | "blocked" | "done";
  link?: string;
  // Source location, so the card can tick the task off in the note it came from.
  /** Vault-relative POSIX path of the note holding this task. */
  file?: string;
  /** Note basename - the axis tasks actually cluster on. */
  note?: string;
  /** 0-based line index within that note. */
  line?: number;
  /** The exact source line at scan time; a write is refused unless it still matches. */
  raw?: string;
}
export interface ActionQueue {
  generatedAt: string;
  items: ActionItem[];
  /** Total open tasks found; `items` is only a capped, note-balanced slice. */
  totalOpen?: number;
  /** Real per-note totals, counted before the cap. */
  byNote?: Record<string, number>;
  byPriority?: Record<string, number>;
  blockedTotal?: number;
}

export interface ProjectRow {
  name: string;
  group?: string;
  status?: string;
  tone?: Tone;
  updated?: string; // ISO
  note?: string;
  link?: string; // vault path to open
  // Git enrichment (absent when the project has no mapped repo).
  repo?: string; // absolute path on disk
  branch?: string;
  upstream?: string | null;
  ahead?: number;
  behind?: number;
  /** `ahead` was counted locally because git had no upstream to compare against. */
  localOnly?: boolean;
  dirty?: number;
  lastCommit?: string;
  lastCommitAt?: string;
  /** Set when git could not be read: ENOPATH | ENOREPO | an errno/message. */
  gitError?: string;
  /** False when the project folder holds no hand-written note. */
  hasNote?: boolean;
}
export interface ProjectBoard {
  generatedAt: string;
  projects: ProjectRow[];
}

export interface CalEvent {
  id?: string;
  title: string;
  start: string; // ISO
  end?: string;
  allDay?: boolean;
  location?: string;
  calendar?: string;
}
export interface CalendarData {
  generatedAt: string;
  events: CalEvent[];
  /** Per-calendar fetch failures, so a 403 does not render as "nothing scheduled". */
  failures?: string[];
}

export interface MailThread {
  id?: string;
  subject: string;
  from: string;
  snippet?: string;
  date?: string; // ISO
  unread?: boolean;
  labels?: string[];
  link?: string;
}
export interface GmailHighlights {
  generatedAt: string;
  threads: MailThread[];
}

export interface NewsItem {
  title: string;
  source?: string;
  url?: string;
  date?: string;
  summary?: string;
  /** 1 = must-read, 2 = worth a scan, 3 = downtime. */
  tier?: number;
  tierLabel?: string;
  /** Topic (AI, Real Estate, Cars, ...), independent of tier. */
  category?: string;
  type?: "article" | "video";
  channel?: string;
  thumbnail?: string;
  score?: number;
}
export interface NewsData {
  generatedAt: string;
  items: NewsItem[];
  failures?: string[];
}

export interface SessionRow {
  project: string;
  title?: string;
  when: string; // ISO
  path?: string;
}
export interface RecentSessions {
  generatedAt: string;
  sessions: SessionRow[];
}

export interface UsageWindow {
  tokens: number;
  output: number;
  cost: number;
  messages: number;
}
export interface UsageRank {
  name: string;
  tokens: number;
  output: number;
  cost: number;
  sessions?: number;
}
export interface UsageDay {
  date: string;
  tokens: number;
  output: number;
  cost: number;
}
export interface UsageData {
  generatedAt: string;
  totals: UsageWindow & {
    input: number;
    cacheRead: number;
    cacheWrite: number;
    sessions: number;
  };
  today: UsageWindow;
  last7: UsageWindow;
  last30: UsageWindow;
  cacheHitRatio: number;
  byModel: UsageRank[];
  byProject: UsageRank[];
  daily: UsageDay[];
  /** Models with no price entry; their cost falls back to Opus rates. */
  unpricedModels?: string[];
}

export type SkillAction =
  | { type: "script"; file: string; args?: string[] }
  | { type: "command"; command: string } // Obsidian command id
  | { type: "url"; url: string }
  | { type: "open"; path: string } // open a vault note
  | { type: "vscode"; path: string } // open a folder in VS Code
  | { type: "claude"; path: string } // start a Claude Code session in a folder
  | { type: "reveal"; path: string } // reveal a folder in Explorer
  | { type: "refresh" }; // re-read all data files

export interface SkillTile {
  id: string;
  label: string;
  description?: string;
  icon?: string; // icon key from icons.tsx
  accent?: string; // css color
  action: SkillAction;
}
export interface Skills {
  tiles: SkillTile[];
}

// Written by refresh-briefing using a LOCAL Ollama model. `facts` is computed
// in plain JS by the script, never by the model, so the numbers on the card are
// trustworthy even when `degraded` is true and the prose fields are empty.
export interface BriefingFocus {
  title: string;
  why?: string;
  source?: "calendar" | "actions" | "mail" | "projects" | "news";
}
export interface BriefingFacts {
  eventsToday: number;
  nextEvent?: { title: string; start: string } | null;
  openActions: number;
  overdueActions: number;
  dueTodayActions: number;
  unreadMail: number;
  mailThreads: number;
  dirtyRepos: number;
  unpushedRepos: number;
  tier1News: number;
  sources?: string[];
  /** Age in hours of each input file, keyed by data-file name. */
  sourceAges?: Record<string, number>;
  /** Inputs too old to state as current; their figures are withheld. */
  staleSources?: string[];
}
export interface Briefing {
  generatedAt: string;
  /** Ollama tag that produced this, or null when the model was unreachable. */
  model?: string | null;
  local?: boolean;
  /** True when the counts are present but the model produced no usable prose. */
  degraded?: boolean;
  reason?: string;
  headline: string;
  focus: BriefingFocus[];
  watch: string[];
  facts: BriefingFacts;
}

// Written by refresh-limits from the `anthropic-ratelimit-unified-*` response
// headers. `utilization` is a 0-1 fraction of that window's plan allowance.
// These windows are ACCOUNT-WIDE — Anthropic exposes no per-model (Opus/Fable)
// percentage, so there is deliberately no field for one.
export interface LimitWindow {
  utilization: number | null;
  resetAt: string | null; // ISO
  status: string | null; // "allowed" | "rejected"
}
/** Measured from utilization samples over time, not inferred from token counts. */
export interface LimitBurn {
  /** Utilization fraction consumed per hour (0.06 = 6 percentage points/hr). */
  perHour: number;
  spanHours: number;
  samples: number;
  /** Projected 100% time, or null when the window is flat or falling. */
  exhaustAt: string | null;
  /** True only when the cap arrives BEFORE the window resets. */
  willExhaust: boolean;
}
export interface UsageLimits {
  generatedAt: string;
  burn?: LimitBurn | null;
  plan?: string | null;
  tier?: string | null;
  probeModel?: string;
  session: LimitWindow; // rolling 5-hour window
  week: LimitWindow; // rolling 7-day window
  /** Which window is the binding constraint right now. */
  binding?: string | null;
  overall?: string | null;
  overage?: { status: string | null; disabledReason: string | null };
}

// Written by refresh-sessions-live from ~/.claude/projects mtimes — what Claude
// is working on RIGHT NOW, as distinct from RecentSessions ("what I worked on").
export interface LiveSession {
  name: string;
  cwd?: string | null;
  lastActivity: string; // ISO
  idleMinutes: number;
  active: boolean;
  /** Transcript files touched in the window; subagents each get their own. */
  streams: number;
  model?: string | null;
}
export interface LiveSessions {
  generatedAt: string;
  activeMinutes: number;
  activeCount: number;
  note?: string;
  sessions: LiveSession[];
}

// Wrapper the store returns for a file that is absent or unparseable.
export interface DataError {
  missing?: boolean;
  error?: string;
}
export type Loaded<T> = T | DataError;

export function isReady<T>(v: Loaded<T> | undefined): v is T {
  return !!v && !(v as DataError).missing && !(v as DataError).error;
}

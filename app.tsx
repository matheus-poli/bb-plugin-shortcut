// The Shortcut page and the thread tab.
//
// Routes inside the page (subPath):
//   ""               lists and board
//   "story/<id>"     one story
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Markdown,
  definePluginApp,
  useBbNavigate,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import type {
  Epic,
  ListScope,
  Member,
  CustomField,
  Repo,
  Story,
  StorySummary,
  StoryThread,
  Team,
  Workflow,
  WorkflowState,
  rpcContract,
} from "./server";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MAX_STORIES, reposForLabels } from "@/lib/group";
import { Icon } from "@/lib/icons";
import { t } from "@/lib/i18n";
import {
  byPriority,
  priorityField,
  priorityOf,
  valueOf,
  valuesOf,
  type FieldValue,
  type Priority,
} from "@/lib/custom-fields";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const PANEL_PATH = "stories";
const PREFS_KEY = "bb-plugin-shortcut:prefs";

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;

type Bootstrap = {
  me: Member;
  members: Member[];
  teams: Team[];
  myTeamIds: string[];
  workflows: Workflow[];
  customFields: CustomField[];
  cardFieldIds: string[];
  repos: Repo[];
  canDeliver: boolean;
};

/** The custom fields the cardFields setting puts on rows and cards. */
function cardFieldsOf(boot: Bootstrap): CustomField[] {
  return boot.cardFieldIds.flatMap((id) => boot.customFields.find((field) => field.id === id) ?? []);
}

type Tab = "mine" | "team" | "search";
type View = "list" | "board";
type Prefs = { tab: Tab; teamId: string | null; view: View; query: string };

const DEFAULT_PREFS: Prefs = { tab: "mine", teamId: null, view: "list", query: "" };

function readPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    return raw === null ? DEFAULT_PREFS : { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function writePrefs(prefs: Prefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // storage off: the choice just does not persist
  }
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

let bootstrapRequest: Promise<Bootstrap> | null = null;

function useBootstrap() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    (refresh: boolean) => {
      if (refresh || bootstrapRequest === null) {
        bootstrapRequest = rpc.call("bootstrap", { refresh });
        bootstrapRequest.catch(() => {
          bootstrapRequest = null;
        });
      }
      bootstrapRequest.then(
        (result) => {
          setData(result);
          setError(null);
        },
        (cause) => setError(errorText(cause)),
      );
    },
    [rpc],
  );
  useEffect(() => load(false), [load]);
  return { data, error, reload: () => load(true) };
}

function useStories(scope: ListScope | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [stories, setStories] = useState<StorySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const key = scope === null ? null : JSON.stringify(scope);
  const generation = useRef(0);
  // A new scope drops the old list while rendering, so it never shows under the new tab.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setStories(null);
  }
  // Loads quietly: a new tab shows its own loading state, realtime refreshes in place.
  const request = useCallback(() => {
    if (key === null) return;
    const current = ++generation.current;
    rpc.call("list", JSON.parse(key) as ListScope).then(
      (result) => {
        if (current !== generation.current) return;
        setStories(result.stories);
        setError(null);
        setLoading(false);
      },
      (cause) => {
        if (current !== generation.current) return;
        setError(errorText(cause));
        setLoading(false);
      },
    );
  }, [rpc, key]);
  useEffect(request, [request]);
  useRealtime("stories-changed", request);
  // The refresh button: the same request, with its icon spinning until it settles.
  const refetch = useCallback(() => {
    if (key === null) return;
    setLoading(true);
    request();
  }, [key, request]);
  return { stories, setStories, error, loading, refetch };
}

const epicNames = new Map<number, Epic>();

function useEpics(ids: number[]) {
  const rpc = useRpc<typeof rpcContract>();
  const [, bump] = useState(0);
  const missing = useMemo(
    () => [...new Set(ids)].filter((id) => !epicNames.has(id)).slice(0, 100),
    [ids],
  );
  useEffect(() => {
    if (missing.length === 0) return;
    rpc.call("epics", { ids: missing }).then(
      (result) => {
        for (const epic of result.epics) epicNames.set(epic.id, epic);
        bump((value) => value + 1);
      },
      () => undefined,
    );
  }, [rpc, missing]);
  return epicNames;
}

function stateIndex(workflows: Workflow[]): Map<number, { state: WorkflowState; workflow: Workflow }> {
  const index = new Map<number, { state: WorkflowState; workflow: Workflow }>();
  for (const workflow of workflows) {
    for (const state of workflow.states) index.set(state.id, { state, workflow });
  }
  return index;
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

const TYPE_COLORS: Record<string, string> = {
  feature: "#e2b33e",
  bug: "#e75569",
  chore: "#58b1e4",
};
const TYPE_LABELS: Record<string, string> = { feature: "Feature", bug: "Bug", chore: "Chore" };

function TypeDot({ type, className }: { type: string; className?: string }) {
  return (
    <span
      title={TYPE_LABELS[type] ?? type}
      className={cn("inline-block size-2.5 shrink-0 rounded-full", className)}
      style={{ backgroundColor: TYPE_COLORS[type] ?? "currentColor" }}
    />
  );
}

const STATE_TONE: Record<string, string> = {
  backlog: "bg-muted text-muted-foreground",
  unstarted: "bg-muted text-foreground",
  started: "bg-primary/15 text-primary",
  done: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
};

function StateBadge({ state }: { state: WorkflowState | null }) {
  if (state === null) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[11px] font-medium",
        STATE_TONE[state.type],
      )}
    >
      {state.name}
    </span>
  );
}

const PRIORITY_TONE: Record<Priority["level"], string> = {
  high: "text-red-600 dark:text-red-400",
  medium: "text-amber-600 dark:text-amber-400",
  low: "text-sky-600 dark:text-sky-400",
};

/** Three bars, filled by urgency, and the value's name. */
function PriorityBadge({ priority, compact = false }: { priority: Priority | null; compact?: boolean }) {
  if (priority === null) return null;
  const filled = priority.level === "high" ? 3 : priority.level === "medium" ? 2 : 1;
  return (
    <span
      title={t("Priority: {name}", { name: priority.name })}
      className={cn("inline-flex shrink-0 items-center gap-1 text-[11px] font-medium", PRIORITY_TONE[priority.level])}
    >
      <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
        {[0, 1, 2].map((bar) => (
          <rect
            key={bar}
            x={1 + bar * 4}
            y={8 - bar * 3}
            width={2.5}
            height={3 + bar * 3}
            rx={0.6}
            fill="currentColor"
            opacity={bar < filled ? 1 : 0.25}
          />
        ))}
      </svg>
      {compact ? null : priority.name}
    </span>
  );
}

/** A custom field's value: "Uncertainty Medium", with Shortcut's colour. */
function FieldChip({ value }: { value: FieldValue }) {
  return (
    <span
      title={`${value.field.name}: ${value.name}`}
      className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 text-[11px] text-muted-foreground"
    >
      {value.color === null ? null : (
        <span className="inline-block size-1.5 rounded-full" style={{ backgroundColor: value.color }} />
      )}
      <span className="max-w-24 truncate">{value.field.name}</span>
      <span className="font-medium text-foreground/80">{value.name}</span>
    </span>
  );
}

// Avatars come through the server (Shortcut's media needs the token), in
// batches: every Avatar rendered in the same tick asks in one call.
const avatarStore = new Map<string, string | null>();
const avatarWaiting = new Set<string>();
const avatarListeners = new Set<() => void>();
let avatarFlush: number | null = null;

function useAvatar(memberId: string | undefined): string | null {
  const rpc = useRpc<typeof rpcContract>();
  const [, bump] = useState(0);
  useEffect(() => {
    const listener = () => bump((value) => value + 1);
    avatarListeners.add(listener);
    return () => {
      avatarListeners.delete(listener);
    };
  }, []);
  useEffect(() => {
    if (memberId === undefined || avatarStore.has(memberId)) return;
    avatarWaiting.add(memberId);
    avatarFlush ??= window.setTimeout(() => {
      avatarFlush = null;
      const ids = [...avatarWaiting].slice(0, 100);
      for (const id of ids) {
        avatarWaiting.delete(id);
        avatarStore.set(id, null);
      }
      rpc.call("avatars", { ids }).then(
        (result) => {
          for (const [id, url] of Object.entries(result.avatars)) avatarStore.set(id, url);
          for (const listener of avatarListeners) listener();
        },
        () => undefined,
      );
    }, 30);
  }, [rpc, memberId]);
  return memberId === undefined ? null : (avatarStore.get(memberId) ?? null);
}

function Avatar({ member, size = 20 }: { member: Member | undefined; size?: number }) {
  const src = useAvatar(member?.avatarUrl ? member.id : undefined);
  const initials = (member?.name ?? "?")
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return src !== null ? (
    <img
      src={src}
      alt={member?.name ?? ""}
      title={member?.name}
      width={size}
      height={size}
      className="shrink-0 rounded-full border border-background object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      title={member?.name ?? "?"}
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-background bg-muted text-[9px] font-semibold text-muted-foreground"
      style={{ width: size, height: size }}
    >
      {initials}
    </span>
  );
}

function Owners({ ids, members }: { ids: string[]; members: Map<string, Member> }) {
  if (ids.length === 0) return null;
  return (
    <span className="flex -space-x-1.5">
      {ids.slice(0, 4).map((id) => (
        <Avatar key={id} member={members.get(id)} size={18} />
      ))}
    </span>
  );
}

function LabelChip({ name, color }: { name: string; color: string | null }) {
  return (
    <span className="inline-flex max-w-48 items-center gap-1 truncate rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
      <span
        className="inline-block size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: color ?? "currentColor" }}
      />
      <span className="truncate">{name}</span>
    </span>
  );
}

function Notice({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "error" }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-lg border border-dashed px-4 py-6 text-center text-sm",
        tone === "error" ? "border-destructive/40 text-destructive" : "border-border text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

function SegmentedButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
        active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Lists and board
// ---------------------------------------------------------------------------

type CardProps = {
  /** Set while stories are being selected: whether this one is in, or null when it can't be. */
  picked?: boolean | null;
  story: StorySummary;
  priority: CustomField | null;
  cardFields: CustomField[];
  members: Map<string, Member>;
  epics: Map<number, Epic>;
  state: WorkflowState | null;
  onOpen: () => void;
};

/** The box of a story being selected. The whole row or card is the button. */
function PickBox({ picked }: { picked: boolean | null }) {
  return (
    <span
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded border",
        picked === true ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50",
      )}
    >
      {picked === true ? <Icon name="Check" className="size-3" /> : null}
    </span>
  );
}

function StoryRow({ picked, story, priority, cardFields, members, epics, state, onOpen }: CardProps) {
  const epic = story.epicId === null ? undefined : epics.get(story.epicId);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        disabled={picked === null}
        aria-pressed={picked ?? undefined}
        className={cn(
          "flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/50 disabled:opacity-50",
          picked === true && "bg-primary/10",
        )}
      >
        {picked === undefined ? null : <PickBox picked={picked} />}
        <TypeDot type={story.type} />
        <span className="w-20 shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground">sc-{story.id}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{story.name}</span>
          {epic === undefined && story.labels.length === 0 ? null : (
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden text-[11px] text-muted-foreground">
              {epic === undefined ? null : (
                <span className="inline-flex shrink-0 items-center gap-1">
                  <Icon name="Flag" className="size-3" />
                  <span className="max-w-56 truncate">{epic.name}</span>
                </span>
              )}
              {story.labels.slice(0, 3).map((label) => (
                <LabelChip key={label.name} name={label.name} color={label.color} />
              ))}
            </span>
          )}
        </span>
        {story.blocked ? (
          <span title="Blocked" className="text-destructive">
            <Icon name="OctagonAlert" className="size-4" />
          </span>
        ) : null}
        <PriorityBadge priority={priorityOf(story, priority)} />
        {valuesOf(story, cardFields).map((value) => (
          <FieldChip key={value.field.id} value={value} />
        ))}
        {story.estimate === null ? null : (
          <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
            {story.estimate}
          </span>
        )}
        <Owners ids={story.ownerIds} members={members} />
        <span className="hidden w-36 shrink-0 justify-end sm:flex">
          <StateBadge state={state} />
        </span>
      </button>
    </li>
  );
}

function BoardCard({
  picked,
  story,
  priority,
  cardFields,
  members,
  epics,
  onOpen,
  draggable,
}: Omit<CardProps, "state"> & { draggable: boolean }) {
  const epic = story.epicId === null ? undefined : epics.get(story.epicId);
  const fieldValues = valuesOf(story, cardFields);
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/x-shortcut-story", String(story.id));
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={onOpen}
      disabled={picked === null}
      aria-pressed={picked ?? undefined}
      className={cn(
        "group relative w-full shrink-0 overflow-hidden rounded-md border border-border bg-card p-2.5 pl-3.5 text-left text-sm shadow-sm hover:border-foreground/30 disabled:opacity-50",
        picked === true && "border-primary bg-primary/10",
      )}
    >
      <span
        className="absolute inset-y-0 left-0 w-1"
        style={{ backgroundColor: TYPE_COLORS[story.type] }}
      />
      <span className="flex items-start gap-2">
        {picked === undefined ? null : <PickBox picked={picked} />}
        <span className="line-clamp-3 leading-snug">{story.name}</span>
      </span>
      {epic === undefined ? null : (
        <span className="mt-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
          <Icon name="Flag" className="size-3 shrink-0" />
          <span className="truncate">{epic.name}</span>
        </span>
      )}
      {story.labels.length === 0 ? null : (
        <span className="mt-1.5 flex flex-wrap gap-1">
          {story.labels.slice(0, 4).map((label) => (
            <LabelChip key={label.name} name={label.name} color={label.color} />
          ))}
        </span>
      )}
      {fieldValues.length === 0 ? null : (
        <span className="mt-1.5 flex flex-wrap gap-1">
          {fieldValues.map((value) => (
            <FieldChip key={value.field.id} value={value} />
          ))}
        </span>
      )}
      <span className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span className="font-mono">sc-{story.id}</span>
        <PriorityBadge priority={priorityOf(story, priority)} />
        {story.estimate === null ? null : <span className="rounded bg-muted px-1">{story.estimate}</span>}
        {story.blocked ? <Icon name="OctagonAlert" className="size-3.5 text-destructive" /> : null}
        <span className="ml-auto">
          <Owners ids={story.ownerIds} members={members} />
        </span>
      </span>
    </button>
  );
}

type PickedOf = (story: StorySummary) => boolean | null | undefined;

function groupByState(
  stories: StorySummary[],
  workflows: Workflow[],
  priority: CustomField | null,
): { state: WorkflowState; stories: StorySummary[] }[] {
  const index = stateIndex(workflows);
  const groups = new Map<number, StorySummary[]>();
  for (const story of stories) {
    const list = groups.get(story.workflowStateId) ?? [];
    list.push(story);
    groups.set(story.workflowStateId, list);
  }
  return [...groups.entries()]
    .flatMap(([stateId, list]) => {
      const entry = index.get(stateId);
      return entry === undefined ? [] : [{ state: entry.state, stories: list, workflow: entry.workflow }];
    })
    .sort((a, b) => a.workflow.id - b.workflow.id || a.state.position - b.state.position)
    .map(({ state, stories: list }) => ({
      state,
      stories: list.sort(byPriority(priority)),
    }));
}

function ListView({
  stories,
  boot,
  pickedOf,
  onOpen,
}: {
  stories: StorySummary[];
  boot: Bootstrap;
  pickedOf: PickedOf;
  onOpen: (id: number) => void;
}) {
  const members = useMemo(() => new Map(boot.members.map((member) => [member.id, member])), [boot.members]);
  const epics = useEpics(useMemo(() => stories.flatMap((story) => story.epicId ?? []), [stories]));
  const priority = priorityField(boot.customFields);
  const cardFields = cardFieldsOf(boot);
  const groups = groupByState(stories, boot.workflows, priority);
  return (
    <div className="space-y-4">
      {groups.map(({ state, stories: list }) => (
        <section key={state.id}>
          <h3 className="mb-1.5 flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {state.name}
            <span className="font-normal normal-case">{list.length}</span>
          </h3>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {list.map((story) => (
              <StoryRow
                key={story.id}
                picked={pickedOf(story)}
                story={story}
                priority={priority}
                cardFields={cardFields}
                members={members}
                epics={epics}
                state={state}
                onOpen={() => onOpen(story.id)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function BoardView({
  stories,
  boot,
  pickedOf,
  onOpen,
  onMove,
}: {
  stories: StorySummary[];
  boot: Bootstrap;
  pickedOf: PickedOf;
  onOpen: (id: number) => void;
  onMove: (story: StorySummary, state: WorkflowState) => void;
}) {
  const members = useMemo(() => new Map(boot.members.map((member) => [member.id, member])), [boot.members]);
  const priority = priorityField(boot.customFields);
  const cardFields = cardFieldsOf(boot);
  const epics = useEpics(useMemo(() => stories.flatMap((story) => story.epicId ?? []), [stories]));
  const [over, setOver] = useState<number | null>(null);
  // Columns: every state of the workflows in view, minus an empty Backlog,
  // so a story can be dropped on a state that has none yet.
  const workflowIds = new Set(
    stories.map((story) => boot.workflows.find((w) => w.states.some((s) => s.id === story.workflowStateId))?.id),
  );
  const columns = boot.workflows
    .filter((workflow) => workflowIds.has(workflow.id))
    .flatMap((workflow) => [...workflow.states].sort((a, b) => a.position - b.position))
    .map((state) => ({
      state,
      stories: stories
        .filter((story) => story.workflowStateId === state.id)
        .sort(byPriority(priority)),
    }))
    .filter(({ state, stories: list }) => list.length > 0 || state.type !== "backlog");
  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
      {columns.map(({ state, stories: list }) => (
        <section
          key={state.id}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("text/x-shortcut-story")) return;
            event.preventDefault();
            setOver(state.id);
          }}
          onDragLeave={() => setOver((current) => (current === state.id ? null : current))}
          onDrop={(event) => {
            event.preventDefault();
            setOver(null);
            const id = Number(event.dataTransfer.getData("text/x-shortcut-story"));
            const story = stories.find((candidate) => candidate.id === id);
            if (story !== undefined && story.workflowStateId !== state.id) onMove(story, state);
          }}
          className={cn(
            "flex max-h-full w-72 shrink-0 flex-col rounded-lg border border-transparent bg-muted/40 p-2",
            over === state.id && "border-primary/50 bg-primary/5",
          )}
        >
          <h3 className="mb-2 flex items-center gap-2 px-1 text-xs font-semibold text-muted-foreground">
            <span className="truncate">{state.name}</span>
            <span className="font-normal">{list.length}</span>
          </h3>
          <div className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
            {list.map((story) => (
              <BoardCard
                key={story.id}
                picked={pickedOf(story)}
                story={story}
                priority={priority}
                cardFields={cardFields}
                members={members}
                epics={epics}
                draggable={pickedOf(story) === undefined}
                onOpen={() => onOpen(story.id)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function StoriesHome({ boot, onOpen }: { boot: Bootstrap; onOpen: (id: number) => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [prefs, setPrefsState] = useState<Prefs>(readPrefs);
  const setPrefs = (next: Partial<Prefs>) => {
    setPrefsState((current) => {
      const merged = { ...current, ...next };
      writePrefs(merged);
      return merged;
    });
  };
  const [draft, setDraft] = useState(prefs.query);
  const [filter, setFilter] = useState("");
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [onlyUnowned, setOnlyUnowned] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  // Stories selected for one thread, in the order picked; null when not selecting.
  const [picks, setPicks] = useState<StorySummary[] | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const stopPicking = () => {
    setPicks(null);
    setReviewing(false);
  };
  const states = useMemo(() => stateIndex(boot.workflows), [boot.workflows]);
  const pickedOf: PickedOf = (story) => {
    if (picks === null) return undefined;
    if (states.get(story.workflowStateId)?.state.type === "done") return null;
    return picks.some((pick) => pick.id === story.id);
  };
  const myTeams = boot.myTeamIds.flatMap((id) => boot.teams.find((team) => team.id === id) ?? []);
  const teamId = prefs.teamId !== null && boot.teams.some((team) => team.id === prefs.teamId)
    ? prefs.teamId
    : (myTeams[0]?.id ?? null);

  const scope: ListScope | null =
    prefs.tab === "mine"
      ? { scope: "mine" }
      : prefs.tab === "team"
        ? teamId === null
          ? null
          : { scope: "team", teamId }
        : prefs.query.trim().length === 0
          ? null
          : { scope: "search", query: prefs.query.trim() };
  const { stories, setStories, error, loading, refetch } = useStories(scope);

  const visible = useMemo(() => {
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (stories ?? []).filter((story) => {
      if (types.size > 0 && !types.has(story.type)) return false;
      if (onlyUnowned && story.ownerIds.length > 0) return false;
      if (words.length === 0) return true;
      const haystack = `sc-${story.id} ${story.name} ${story.labels.map((label) => label.name).join(" ")}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }, [stories, filter, types, onlyUnowned]);

  const openOrPick = (id: number) => {
    if (picks === null) {
      onOpen(id);
      return;
    }
    const story = visible.find((candidate) => candidate.id === id);
    if (story === undefined) return;
    setPicks((current) =>
      (current ?? []).some((pick) => pick.id === id)
        ? (current ?? []).filter((pick) => pick.id !== id)
        : [...(current ?? []), story],
    );
  };

  const move = (story: StorySummary, state: WorkflowState) => {
    setMoveError(null);
    const previous = story.workflowStateId;
    setStories((current) =>
      (current ?? []).map((candidate) =>
        candidate.id === story.id ? { ...candidate, workflowStateId: state.id } : candidate,
      ),
    );
    rpc.call("update", { id: story.id, workflowStateId: state.id }).catch((cause) => {
      setMoveError(`sc-${story.id}: ${errorText(cause)}`);
      setStories((current) =>
        (current ?? []).map((candidate) =>
          candidate.id === story.id ? { ...candidate, workflowStateId: previous } : candidate,
        ),
      );
    });
  };

  const openFromSearch = () => {
    const query = draft.trim();
    const id = query.match(/^(?:sc-)?(\d{1,8})$/i)?.[1] ?? query.match(/\/story\/(\d{1,8})/)?.[1];
    if (id !== undefined) {
      onOpen(Number(id));
      return;
    }
    setPrefs({ tab: "search", query });
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3 md:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-lg bg-muted p-0.5">
          <SegmentedButton active={prefs.tab === "mine"} onClick={() => setPrefs({ tab: "mine" })}>
            <Icon name="User" className="size-3.5" />
            {t("Mine")}
          </SegmentedButton>
          <SegmentedButton active={prefs.tab === "team"} onClick={() => setPrefs({ tab: "team" })}>
            <Icon name="Users" className="size-3.5" />
            {t("Team")}
          </SegmentedButton>
          <SegmentedButton active={prefs.tab === "search"} onClick={() => setPrefs({ tab: "search" })}>
            <Icon name="Search" className="size-3.5" />
            {t("Search")}
          </SegmentedButton>
        </div>
        {prefs.tab === "team" ? (
          <select
            value={teamId ?? ""}
            onChange={(event) => setPrefs({ teamId: event.target.value })}
            aria-label={t("Team")}
            className="h-8 max-w-56 rounded-md border border-border bg-background px-2 text-sm"
          >
            {myTeams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
            <option disabled>──────────</option>
            {boot.teams
              .filter((team) => !boot.myTeamIds.includes(team.id))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
          </select>
        ) : null}
        <form
          className="flex min-w-48 flex-1 items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            openFromSearch();
          }}
        >
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t('sc-12345, a link, or a Shortcut search (e.g. label:"backend" !is:done)')}
            aria-label={t("Search stories")}
            className="h-8"
          />
        </form>
        <div className="inline-flex items-center rounded-lg bg-muted p-0.5">
          <SegmentedButton active={prefs.view === "list"} onClick={() => setPrefs({ view: "list" })}>
            <Icon name="List" className="size-3.5" />
            {t("List")}
          </SegmentedButton>
          <SegmentedButton active={prefs.view === "board"} onClick={() => setPrefs({ view: "board" })}>
            <Icon name="Columns" className="size-3.5" />
            {t("Board")}
          </SegmentedButton>
        </div>
        <Button
          variant={picks === null ? "outline" : "secondary"}
          size="sm"
          aria-pressed={picks !== null}
          onClick={() => (picks === null ? setPicks([]) : stopPicking())}
        >
          <Icon name="SquareCheck" className="size-3.5" />
          {t("Select")}
        </Button>
        <Button variant="ghost" size="icon" className="size-8" onClick={refetch} aria-label={t("Refresh")}>
          <Icon name="RefreshCw" className={cn("size-4", loading && "animate-spin")} />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t("Filter this list")}
          aria-label={t("Filter")}
          className="h-7 w-56 text-xs"
        />
        {(["feature", "bug", "chore"] as const).map((type) => (
          <button
            key={type}
            type="button"
            onClick={() =>
              setTypes((current) => {
                const next = new Set(current);
                if (next.has(type)) next.delete(type);
                else next.add(type);
                return next;
              })
            }
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2",
              types.has(type) ? "border-foreground/40 text-foreground" : "border-border text-muted-foreground",
            )}
          >
            <TypeDot type={type} />
            {TYPE_LABELS[type]}
          </button>
        ))}
        {prefs.tab === "mine" ? null : (
          <label className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Checkbox checked={onlyUnowned} onCheckedChange={(value) => setOnlyUnowned(value === true)} />
            {t("No owner")}
          </label>
        )}
        {stories === null ? null : (
          <span className="ml-auto text-muted-foreground">
            {visible.length === stories.length
              ? t("{count} stories", { count: stories.length })
              : t("{shown} of {count}", { shown: visible.length, count: stories.length })}
          </span>
        )}
      </div>

      {moveError === null ? null : <Notice tone="error">{moveError}</Notice>}
      {picks !== null && reviewing ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-xl">
            <GroupCard
              boot={boot}
              stories={picks}
              onRemove={(id) => {
                const left = picks.filter((pick) => pick.id !== id);
                setPicks(left);
                if (left.length === 0) setReviewing(false);
              }}
              onBack={() => setReviewing(false)}
            />
          </div>
        </div>
      ) : error !== null ? (
        <Notice tone="error">{error}</Notice>
      ) : scope === null ? (
        <Notice>
          {prefs.tab === "team"
            ? t("You are not on any Shortcut team.")
            : t("Type a story number, a link, or a Shortcut search.")}
        </Notice>
      ) : stories === null ? (
        <Notice>{t("Loading stories…")}</Notice>
      ) : visible.length === 0 ? (
        <Notice>{t("No stories here.")}</Notice>
      ) : prefs.view === "board" ? (
        <BoardView stories={visible} boot={boot} pickedOf={pickedOf} onOpen={openOrPick} onMove={move} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ListView stories={visible} boot={boot} pickedOf={pickedOf} onOpen={openOrPick} />
        </div>
      )}
      {picks === null || reviewing ? null : (
        <div
          role="toolbar"
          aria-label={t("Selected stories")}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-sm"
        >
          <span aria-live="polite" className="flex-1 whitespace-nowrap text-muted-foreground">
            {picks.length === 0
              ? t("Pick the stories to implement together")
              : picks.length > MAX_STORIES
                ? t("{count} selected, at most {max}", { count: picks.length, max: MAX_STORIES })
                : t("{count} selected", { count: picks.length })}
          </span>
          <Button variant="ghost" size="sm" onClick={stopPicking}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={picks.length === 0 || picks.length > MAX_STORIES}
            onClick={() => setReviewing(true)}
          >
            <Icon name="Bot" className="size-3.5" />
            {t("Implement together")}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Story detail
// ---------------------------------------------------------------------------

type StoryData = {
  story: Story;
  epic: Epic | null;
  threads: StoryThread[];
  suggestedRepoPaths: string[];
};

function useStory(id: number | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<StoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setData(null);
  }
  const refetch = useCallback(() => {
    if (id === null) return;
    rpc.call("story", { id }).then(
      (result) => {
        setData(result);
        setError(null);
      },
      (cause) => setError(errorText(cause)),
    );
  }, [rpc, id]);
  useEffect(refetch, [refetch]);
  useRealtime("stories-changed", (payload: unknown) => {
    const changedId = (payload as { id?: number } | null)?.id;
    if (changedId === undefined || changedId === id) refetch();
  });
  const replaceStory = (story: Story) =>
    setData((current) => (current === null ? current : { ...current, story }));
  return { data, error, refetch, replaceStory };
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-sm">{children}</div>
    </div>
  );
}

function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex max-w-full items-center gap-1 truncate font-mono text-xs text-muted-foreground hover:text-foreground"
      title={t("Copy")}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      <span className="truncate">{text}</span>
      <Icon name={copied ? "Check" : "Copy"} className="size-3 shrink-0" />
    </button>
  );
}

const MR_TONE: Record<string, string> = {
  merged: "text-violet-500",
  closed: "text-muted-foreground line-through",
  draft: "text-muted-foreground",
  open: "text-emerald-500",
};

function RepoPicker({
  boot,
  selected,
  onChange,
}: {
  boot: Bootstrap;
  selected: string[];
  onChange: (paths: string[]) => void;
}) {
  const repoByPath = new Map(boot.repos.map((repo) => [repo.path, repo]));
  const others = boot.repos.filter((repo) => !selected.includes(repo.path));
  return (
    <div className="space-y-1.5">
      {selected.map((path) => (
        <label key={path} className="flex items-center gap-2 text-sm">
          <Checkbox checked onCheckedChange={() => onChange(selected.filter((value) => value !== path))} />
          <span>{repoByPath.get(path)?.name ?? path}</span>
          <span className="truncate text-xs text-muted-foreground">{repoByPath.get(path)?.remotePath}</span>
        </label>
      ))}
      {others.length === 0 ? null : (
        <select
          value=""
          onChange={(event) => {
            const value = event.target.value;
            if (value.length > 0) onChange([...selected, value]);
          }}
          aria-label={t("Add a repository")}
          className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-muted-foreground"
        >
          <option value="">{t("Add a repository…")}</option>
          {others.map((repo) => (
            <option key={repo.path} value={repo.path}>
              {repo.name} ({repo.remotePath})
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

type Until = "local" | "production";

function HowFar({ name, until, onChange }: { name: string; until: Until; onChange: (until: Until) => void }) {
  return (
    <fieldset className="space-y-1.5 border-t border-border pt-2">
      <legend className="sr-only">{t("How far to go")}</legend>
      {(
        [
          [
            "production",
            t("All the way to production"),
            t("Review, merge and deploy too, following your steps in the settings."),
          ],
          ["local", t("Only the code"), t("Stops before anything leaves the machine.")],
        ] as const
      ).map(([value, label, detail]) => (
        <label key={value} className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name={name}
            className="mt-1 accent-primary"
            checked={until === value}
            onChange={() => onChange(value)}
          />
          <span>
            {label}
            <span className="block text-xs text-muted-foreground">{detail}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Several stories, one thread: what is in it, where, and how far it goes. */
function GroupCard({
  boot,
  stories,
  onRemove,
  onBack,
}: {
  boot: Bootstrap;
  stories: StorySummary[];
  onRemove: (id: number) => void;
  onBack: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [selected, setSelected] = useState<string[]>(() =>
    reposForLabels(stories.flatMap((story) => story.labels.map((label) => label.name)), boot.repos).map((repo) => repo.path),
  );
  const [until, setUntil] = useState<Until>(boot.canDeliver ? "production" : "local");
  // On the way to production the steps move each story when its turn comes, so
  // the board does not show a queue as work in progress.
  const [pullChoice, setPullChoice] = useState<boolean | null>(null);
  const pull = pullChoice ?? until === "local";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await rpc.call("implement", {
        ids: stories.map((story) => story.id),
        repoPaths: selected,
        pull,
        until,
      });
      navigate.toThread(result.threadId);
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" className="size-7" onClick={onBack} aria-label={t("Back")}>
          <Icon name="ArrowLeft" className="size-4" />
        </Button>
        <h3 className="text-sm font-semibold">
          {t("Implement {count} stories in one thread", { count: stories.length })}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("One at a time, in this order, each with its own branches and merge requests.")}
      </p>
      <ol className="divide-y divide-border rounded-md border border-border">
        {stories.map((story) => (
          <li key={story.id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
            <TypeDot type={story.type} />
            <span className="shrink-0 font-mono text-xs text-muted-foreground">sc-{story.id}</span>
            <span className="min-w-0 flex-1 truncate">{story.name}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-6 shrink-0"
              disabled={busy}
              onClick={() => onRemove(story.id)}
              aria-label={t("Take sc-{id} out", { id: story.id })}
            >
              <Icon name="X" className="size-3.5" />
            </Button>
          </li>
        ))}
      </ol>
      <RepoPicker boot={boot} selected={selected} onChange={setSelected} />
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={pull} onCheckedChange={(value) => setPullChoice(value === true)} />
        {t("Pull them all now: own them and move to started")}
      </label>
      {boot.canDeliver ? <HowFar name="until-group" until={until} onChange={setUntil} /> : null}
      <Button className="w-full" disabled={busy || selected.length === 0} onClick={() => void run()}>
        <Icon name={busy ? "Loader" : "Play"} className={cn("size-4", busy && "animate-spin")} />
        {busy
          ? t("Starting…")
          : until === "production"
            ? t("Take them to production")
            : t("Implement together")}
      </Button>
      {error === null ? null : <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}

function ImplementCard({
  rpc,
  boot,
  data,
  state,
}: {
  rpc: Rpc;
  boot: Bootstrap;
  data: StoryData;
  state: WorkflowState | null;
}) {
  const navigate = useBbNavigate();
  const { story, threads } = data;
  const [selected, setSelected] = useState<string[]>(data.suggestedRepoPaths);
  const [pull, setPull] = useState(true);
  const [until, setUntil] = useState<Until>(boot.canDeliver ? "production" : "local");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Another story, or new suggestions for this one, start the selection over.
  const suggestionKey = `${story.id}:${data.suggestedRepoPaths.join("|")}`;
  const [selectionKey, setSelectionKey] = useState(suggestionKey);
  if (selectionKey !== suggestionKey) {
    setSelectionKey(suggestionKey);
    setSelected(data.suggestedRepoPaths);
  }

  const unstarted = state !== null && (state.type === "unstarted" || state.type === "backlog");
  const mine = story.ownerIds.includes(boot.me.id);
  // The state the server moves a pulled story to: its workflow's first started one.
  const startedState = boot.workflows
    .find((workflow) => workflow.states.some((candidate) => candidate.id === story.workflowStateId))
    ?.states.filter((candidate) => candidate.type === "started")
    .sort((a, b) => a.position - b.position)[0];
  const pullLabel = unstarted
    ? t("Pull: own it and move to {state}", { state: startedState?.name ?? "started" })
    : mine
      ? null
      : t("Become an owner");

  const run = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await rpc.call("implement", {
        ids: [story.id],
        repoPaths: selected,
        pull: pullLabel !== null && pull,
        until: boot.canDeliver ? until : "local",
      });
      if (result.pullError !== null) {
        setNotice(t("The thread started, but the story did not change in Shortcut: {error}", { error: result.pullError }));
      }
      navigate.toThread(result.threadId);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <Icon name="Bot" className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">{t("Implement with an agent")}</h3>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Starts a thread with the story, in the repositories below.")}
      </p>
      <RepoPicker boot={boot} selected={selected} onChange={setSelected} />
      {pullLabel === null ? null : (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={pull} onCheckedChange={(value) => setPull(value === true)} />
          {pullLabel}
        </label>
      )}
      {boot.canDeliver ? <HowFar name={`until-${story.id}`} until={until} onChange={setUntil} /> : null}
      <Button className="w-full" disabled={busy || selected.length === 0} onClick={() => void run()}>
        <Icon name={busy ? "Loader" : "Play"} className={cn("size-4", busy && "animate-spin")} />
        {busy
          ? t("Starting…")
          : boot.canDeliver && until === "production"
            ? t("Take it to production")
            : selected.length > 1
              ? t("Implement in {count} repositories", { count: selected.length })
              : t("Implement")}
      </Button>
      {error === null ? null : <p role="alert" className="text-xs text-destructive">{error}</p>}
      {notice === null ? null : <p className="text-xs text-amber-600">{notice}</p>}
      {threads.length === 0 ? null : (
        <div className="space-y-1 border-t border-border pt-2">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Threads")}</div>
          {threads.map((thread) => (
            <button
              key={thread.threadId}
              type="button"
              onClick={() => navigate.toThread(thread.threadId)}
              className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-accent/50"
            >
              <Icon name="MessageSquare" className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{thread.repos.join(", ")}</span>
              <span className="text-muted-foreground">{thread.status ?? ""}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function CommentBox({ onSend }: { onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim().length === 0 || busy) return;
        setBusy(true);
        setError(null);
        onSend(text.trim()).then(
          () => {
            setText("");
            setBusy(false);
          },
          (cause) => {
            setError(errorText(cause));
            setBusy(false);
          },
        );
      }}
    >
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t("Write a comment (Markdown)…")}
        rows={3}
        className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground/40"
      />
      <div className="flex items-center justify-end gap-2">
        {error === null ? null : <span className="text-xs text-destructive">{error}</span>}
        <Button type="submit" size="sm" disabled={busy || text.trim().length === 0}>
          {busy ? t("Sending…") : t("Comment")}
        </Button>
      </div>
    </form>
  );
}

function FieldSelect({
  field,
  current,
  emptyLabel,
  leading,
  onChange,
}: {
  field: CustomField;
  current: FieldValue | null;
  emptyLabel: string;
  /** Shown before the select: the priority bars, or the value's colour. */
  leading?: ReactNode;
  onChange: (valueId: string | null) => void;
}) {
  // Disabled values can't be chosen, but a story that still has one shows it.
  const options = field.values.filter((value) => value.enabled || value.id === current?.valueId);
  return (
    <div className="flex items-center gap-2">
      {leading ??
        (current?.color == null ? null : (
          <span className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: current.color }} />
        ))}
      <select
        value={current?.valueId ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
        aria-label={field.name}
        className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm"
      >
        <option value="">{emptyLabel}</option>
        {options.map((value) => (
          <option key={value.id} value={value.id} disabled={!value.enabled}>
            {value.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function StoryDetail({
  id,
  boot,
  compact = false,
  onBack,
}: {
  id: number;
  boot: Bootstrap;
  compact?: boolean;
  onBack?: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const { data, error, replaceStory } = useStory(id);
  const [actionError, setActionError] = useState<string | null>(null);
  const members = useMemo(() => new Map(boot.members.map((member) => [member.id, member])), [boot.members]);
  const states = useMemo(() => stateIndex(boot.workflows), [boot.workflows]);

  if (error !== null) return <Notice tone="error">{error}</Notice>;
  if (data === null) return <Notice>{t("Loading sc-{id}…", { id })}</Notice>;
  const { story, epic } = data;
  const entry = states.get(story.workflowStateId);
  const state = entry?.state ?? null;
  const mine = story.ownerIds.includes(boot.me.id);
  const priority = priorityField(boot.customFields);
  const otherFields = boot.customFields.filter((field) => field !== priority);
  const currentPriority = priorityOf(story, priority);

  const act = (promise: Promise<Story>) => {
    setActionError(null);
    promise.then(replaceStory, (cause) => setActionError(errorText(cause)));
  };

  const setField = (field: CustomField) => (valueId: string | null) =>
    act(rpc.call("update", { id: story.id, customField: { fieldId: field.id, valueId } }));

  const meta = (
    <div className={cn("space-y-4", compact ? "" : "lg:sticky lg:top-0")}>
      <Field label={t("State")}>
        <select
          value={story.workflowStateId}
          onChange={(event) => act(rpc.call("update", { id: story.id, workflowStateId: Number(event.target.value) }))}
          aria-label={t("State")}
          className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm"
        >
          {[...(entry?.workflow.states ?? [])]
            .sort((a, b) => a.position - b.position)
            .map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label={t("Owners")}>
        <div className="flex flex-wrap items-center gap-2">
          {story.ownerIds.length === 0 ? <span className="text-muted-foreground">{t("No owner")}</span> : null}
          {story.ownerIds.map((owner) => (
            <span key={owner} className="inline-flex items-center gap-1.5">
              <Avatar member={members.get(owner)} />
              <span className="text-xs">{members.get(owner)?.name ?? owner}</span>
            </span>
          ))}
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-xs"
            onClick={() =>
              act(
                rpc.call("update", {
                  id: story.id,
                  ownerIds: mine
                    ? story.ownerIds.filter((owner) => owner !== boot.me.id)
                    : [...story.ownerIds, boot.me.id],
                }),
              )
            }
          >
            {mine ? t("Leave") : t("Assign me")}
          </Button>
        </div>
      </Field>
      {priority === null ? null : (
        <Field label={t("Priority")}>
          <FieldSelect
            field={priority}
            current={currentPriority}
            emptyLabel={t("No priority")}
            leading={<PriorityBadge priority={currentPriority} compact />}
            onChange={setField(priority)}
          />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Field label={t("Type")}>
          <span className="inline-flex items-center gap-1.5">
            <TypeDot type={story.type} />
            {TYPE_LABELS[story.type]}
          </span>
        </Field>
        <Field label={t("Estimate")}>{story.estimate ?? "—"}</Field>
        {otherFields.map((field) => (
          <Field key={field.id} label={field.name}>
            <FieldSelect
              field={field}
              current={valueOf(story, field)}
              emptyLabel="—"
              onChange={setField(field)}
            />
          </Field>
        ))}
      </div>
      {epic === null ? null : (
        <Field label={t("Epic")}>
          <button type="button" className="text-left hover:underline" onClick={() => navigate.openUrl(epic.url)}>
            {epic.name}
          </button>
        </Field>
      )}
      {story.deadline === null ? null : (
        <Field label={t("Deadline")}>{new Date(story.deadline).toLocaleDateString()}</Field>
      )}
      {story.labels.length === 0 ? null : (
        <Field label={t("Labels")}>
          <div className="flex flex-wrap gap-1">
            {story.labels.map((label) => (
              <LabelChip key={label.name} name={label.name} color={label.color} />
            ))}
          </div>
        </Field>
      )}
      <Field label={t("Branch")}>
        <CopyText text={story.branchName} />
      </Field>
      {story.links.length === 0 ? null : (
        <Field label={t("Merge requests and branches")}>
          <ul className="space-y-1">
            {story.links.map((link) => (
              <li key={`${link.kind}:${link.url}`}>
                <button
                  type="button"
                  onClick={() => navigate.openUrl(link.url)}
                  className="flex w-full items-start gap-1.5 text-left text-xs hover:underline"
                >
                  <Icon
                    name={link.kind === "merge_request" ? "GitMerge" : "GitBranch"}
                    className={cn("mt-0.5 size-3.5 shrink-0", link.state === null ? "text-muted-foreground" : MR_TONE[link.state])}
                  />
                  <span className="min-w-0 break-all">
                    {link.kind === "merge_request"
                      ? `${link.url.match(/gitlab\.com\/(?:[^/]+\/)*([^/]+)\/-\/merge_requests\/(\d+)/)?.slice(1).join("!") ?? link.url} · ${link.state}`
                      : (link.url.match(/gitlab\.com\/(?:[^/]+\/)*([^/]+)\/tree\//)?.[1] ?? link.title)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Field>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        {onBack === undefined ? null : (
          <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={onBack} aria-label={t("Back")}>
            <Icon name="ArrowLeft" className="size-4" />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <TypeDot type={story.type} />
            <CopyText text={`sc-${story.id}`} />
            <StateBadge state={state} />
            {story.blocked ? <span className="text-destructive">{t("Blocked")}</span> : null}
          </div>
          <h1 className={cn("mt-1 font-semibold leading-snug", compact ? "text-base" : "text-xl")}>{story.name}</h1>
        </div>
        <Button variant="outline" size="sm" className="shrink-0" onClick={() => navigate.openUrl(story.url)}>
          <Icon name="ExternalLink" className="size-3.5" />
          Shortcut
        </Button>
      </div>
      {actionError === null ? null : <Notice tone="error">{actionError}</Notice>}

      <div className={cn("grid gap-6", compact ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_18rem]")}>
        <div className="min-w-0 space-y-6">
          {compact ? (
            <>
              <ImplementCard rpc={rpc} boot={boot} data={data} state={state} />
              {meta}
            </>
          ) : null}
          <section>
            {story.description.trim().length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("No description.")}</p>
            ) : (
              <Markdown content={story.description} className="text-sm" />
            )}
          </section>
          {story.tasks.length === 0 ? null : (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">
                {t("Tasks")}{" "}
                <span className="font-normal text-muted-foreground">
                  {story.tasks.filter((task) => task.complete).length}/{story.tasks.length}
                </span>
              </h2>
              <ul className="space-y-1.5">
                {story.tasks.map((task) => (
                  <li key={task.id}>
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        className="mt-0.5"
                        checked={task.complete}
                        onCheckedChange={(value) =>
                          act(rpc.call("setTask", { id: story.id, taskId: task.id, complete: value === true }))
                        }
                      />
                      <span className={cn(task.complete && "text-muted-foreground line-through")}>
                        {task.description}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">
              {t("Comments")} <span className="font-normal text-muted-foreground">{story.comments.length}</span>
            </h2>
            {story.comments.map((comment) => {
              const author = members.get(comment.authorId ?? "");
              return (
                <article key={comment.id} className="flex gap-2.5">
                  <Avatar member={author} size={24} />
                  <div className="min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2">
                    <div className="mb-1 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{author?.name ?? t("Someone")}</span>{" "}
                      {new Date(comment.createdAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                    </div>
                    <Markdown content={comment.text} className="text-sm" />
                  </div>
                </article>
              );
            })}
            <CommentBox
              onSend={async (text) => {
                replaceStory(await rpc.call("comment", { id: story.id, text }));
              }}
            />
          </section>
        </div>
        {compact ? null : (
          <aside className="space-y-4">
            <ImplementCard rpc={rpc} boot={boot} data={data} state={state} />
            {meta}
          </aside>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

function Unconfigured({ error }: { error: string }) {
  return (
    <div className="mx-auto max-w-xl space-y-3 p-6 text-sm">
      <Notice tone="error">{error}</Notice>
      <p className="text-muted-foreground">
        {t("Create a token in Shortcut › Settings › API Tokens and save it in this plugin's settings, or run")}{" "}
        <code>bb plugin config shortcut set apiToken</code>.
      </p>
    </div>
  );
}

function StoriesPanel({ subPath }: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  const { data: boot, error } = useBootstrap();
  const segments = subPath.split("/").map((segment) => decodeURIComponent(segment));
  const storyId = segments[0] === "story" && /^\d+$/.test(segments[1] ?? "") ? Number(segments[1]) : null;
  const open = (id: number) => navigate.toPluginPanel(PANEL_PATH, { subPath: `story/${id}` });

  if (error !== null) return <Unconfigured error={error} />;
  if (boot === null) {
    return (
      <div className="p-4">
        <Notice>{t("Connecting to Shortcut…")}</Notice>
      </div>
    );
  }
  if (storyId !== null) {
    return (
      <div className="h-full min-h-0 overflow-y-auto p-3 md:p-5">
        <div className="mx-auto w-full max-w-6xl">
          <StoryDetail
            id={storyId}
            boot={boot}
            onBack={() => navigate.toPluginPanel(PANEL_PATH, { subPath: "" })}
          />
        </div>
      </div>
    );
  }
  return <StoriesHome boot={boot} onOpen={open} />;
}

function ThreadStoryTab({ threadId }: { threadId: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const { data: boot, error } = useBootstrap();
  const [storyIds, setStoryIds] = useState<number[] | undefined>(undefined);
  const [shownId, setShownId] = useState<number | null>(null);
  const [shownThreadId, setShownThreadId] = useState(threadId);
  if (shownThreadId !== threadId) {
    setShownThreadId(threadId);
    setStoryIds(undefined);
    setShownId(null);
  }
  useEffect(() => {
    rpc.call("storyForThread", { threadId }).then(
      (result) => setStoryIds(result.storyIds),
      () => setStoryIds([]),
    );
  }, [rpc, threadId]);
  const storyId = storyIds === undefined ? undefined : (shownId ?? storyIds[0] ?? null);
  return (
    <div className="h-full min-h-0 overflow-y-auto p-3">
      {error !== null ? (
        <Notice tone="error">{error}</Notice>
      ) : boot === null || storyId === undefined ? (
        <Notice>{t("Loading…")}</Notice>
      ) : storyId === null ? (
        <Notice>
          {t("This thread has no story: Implement did not start it, and its branch and title name no sc-123.")}
        </Notice>
      ) : (
        <div className="space-y-3">
          {storyIds === undefined || storyIds.length < 2 ? null : (
            <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-0.5">
              {storyIds.map((id) => (
                <SegmentedButton key={id} active={id === storyId} onClick={() => setShownId(id)}>
                  sc-{id}
                </SegmentedButton>
              ))}
            </div>
          )}
          <StoryDetail id={storyId} boot={boot} compact />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate.toPluginPanel(PANEL_PATH, { subPath: `story/${storyId}` })}
          >
            <Icon name="Maximize" className="size-3.5" />
            {t("Open in the Shortcut page")}
          </Button>
        </div>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "stories",
    title: "Shortcut",
    icon: "Flag",
    path: PANEL_PATH,
    component: StoriesPanel,
  });
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "action",
    id: "story",
    title: "Story",
    icon: "Flag",
    component: ThreadStoryTab,
  });
});

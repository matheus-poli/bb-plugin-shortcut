// bb-plugin-shortcut: Shortcut stories in bb, and an agent to implement them.
//
// - server/shortcut-api.ts talks to Shortcut with the API token setting.
// - server/workspace.ts finds the repositories and makes a story's worktrees.
// - server/prompt.ts writes the prompt the Implement thread starts with.
// - app.tsx is the Shortcut page (lists and board, story detail) and the
//   thread tab that shows a thread's story.
import { resolve } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { rpcContract, type ListScope } from "./server/contract";
import { implementPrompt, skillIndex } from "./server/prompt";
import { ShortcutApi, ShortcutError } from "./server/shortcut-api";
import { parseStoryRef, storyIdIn } from "./server/story-ref";
import { byPriority, fieldsNamed, priorityField, priorityOf, valuesOf } from "./lib/custom-fields";
import type {
  Epic,
  Member,
  CustomField,
  Repo,
  Story,
  StorySummary,
  StoryThread,
  Team,
  Workflow,
  WorkflowState,
} from "./server/types";
import {
  discoverRepos,
  expandHome,
  prepareWorktree,
  storyFolder,
  type PreparedWorktree,
} from "./server/workspace";
import { reposForLabels, reposForStory } from "./lib/group";

export { rpcContract };
export type * from "./server/types";
export type { ListScope } from "./server/contract";

const STORIES_CHANGED = "stories-changed";
const THREADS_KEY = "story-threads";
const STATIC_TTL_MS = 10 * 60_000;

type StoredThread = Omit<StoryThread, "title" | "status">;

const PERMISSION_MODES = ["accept-edits", "auto", "full"] as const;

/** The setting as the spawn option; null leaves it to what bb remembers. */
function threadPermission(setting: string): (typeof PERMISSION_MODES)[number] | null {
  return PERMISSION_MODES.find((mode) => mode === setting) ?? null;
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    apiToken: {
      type: "string",
      label: "Shortcut API token",
      description: "Shortcut › Settings › API Tokens. Sent only to api.app.shortcut.com.",
      secret: true,
    },
    repoRoots: {
      type: "string",
      label: "Repository folders",
      description:
        "Folders whose subfolders are the git repositories stories can touch, separated by commas. A label like platform/frontend selects the repo whose remote ends with it.",
      default: "~/Projects",
    },
    worktreeRoot: {
      type: "string",
      label: "Worktree folder",
      description: "Each story gets a folder here with one worktree per repository.",
      default: "~/Projects/worktrees",
    },
    skillsDir: {
      type: "string",
      label: "Skills folder",
      description:
        "Folder of <skill>/SKILL.md files the Implement agent is told to follow. Leave empty for none.",
      default: "",
    },
    bbProject: {
      type: "string",
      label: "bb project for story threads",
      description:
        "Project id. Empty: the project whose folder holds the repositories.",
      default: "",
    },
    cardFields: {
      type: "string",
      label: "Custom fields on cards",
      description:
        "Custom fields shown on list rows and board cards, by name, separated by commas (e.g. Uncertainty, Actual). Priority always shows when the workspace uses it; the story page shows every field.",
      default: "",
    },
    teamFilter: {
      type: "string",
      label: "Team name filter",
      description: "Of your teams, the ones whose name contains this come first in the Team tab, e.g. Squad.",
      default: "",
    },
    workspace: {
      type: "select",
      label: "Where Implement works",
      description:
        "Worktrees: the plugin makes one per repository and the thread starts there. Project folder: the thread starts in the bb project's folder, with that folder's instructions, skills and hooks, and the agent prepares its own worktrees.",
      options: ["worktrees", "project"],
      experimental_optionLabels: { worktrees: "Worktrees made by the plugin", project: "The bb project's folder" },
      default: "worktrees",
    },
    permissionMode: {
      type: "select",
      label: "Permissions of the Implement thread",
      description: "What the agent may do without asking. Default: what bb remembers for the project.",
      options: ["default", "accept-edits", "auto", "full"],
      default: "default",
    },
    implementInstructions: {
      type: "string",
      label: "Extra instructions for Implement",
      experimental_multiline: true,
      default: "",
    },
    deliveryInstructions: {
      type: "string",
      label: "Steps all the way to production",
      description:
        "What the agent follows after the code is ready: review, merge, deploy, and what still waits for you. Filled in, Implement offers to go all the way to production. Empty: it always stops before anything leaves the machine.",
      experimental_multiline: true,
      default: "",
    },
  });

  // ------------------------------------------------------------------
  // Shortcut client and the data that rarely changes.
  // ------------------------------------------------------------------
  async function api(): Promise<ShortcutApi> {
    const { apiToken } = await settings.get();
    const token = (apiToken ?? "").trim() || (process.env.SHORTCUT_API_TOKEN ?? "").trim();
    if (token.length === 0) {
      throw new ShortcutError(
        "No Shortcut API token. Run `bb plugin config shortcut set apiToken` or set it in the plugin settings.",
        null,
      );
    }
    return new ShortcutApi(token);
  }

  type Static = {
    me: Member;
    members: Member[];
    teams: Team[];
    myTeamIds: string[];
    workflows: Workflow[];
    customFields: CustomField[];
    priority: CustomField | null;
    fetchedAt: number;
  };
  let staticCache: Static | null = null;
  let staticRequest: Promise<Static> | null = null;

  async function loadStatic(refresh = false): Promise<Static> {
    if (!refresh && staticCache !== null && Date.now() - staticCache.fetchedAt < STATIC_TTL_MS) {
      return staticCache;
    }
    staticRequest ??= (async () => {
      const client = await api();
      const [current, members, teams, workflows, customFields] = await Promise.all([
        client.currentMember(),
        client.members(),
        client.teams(),
        client.workflows(),
        // Custom fields only order and describe stories: without them the plugin still works.
        client.customFields().catch(() => []),
      ]);
      const { teamFilter } = await settings.get();
      const filter = teamFilter.trim().toLowerCase();
      const mine = teams.filter((team) => team.memberIds.includes(current.id));
      const preferred = mine.filter((team) => filter.length > 0 && team.name.toLowerCase().includes(filter));
      const others = mine.filter((team) => !preferred.includes(team));
      const me = members.find((member) => member.id === current.id) ?? {
        id: current.id,
        name: current.name,
        mentionName: current.mentionName,
        avatarUrl: null,
      };
      return {
        me,
        members,
        teams,
        myTeamIds: [...preferred, ...others].map((team) => team.id),
        workflows,
        customFields,
        priority: priorityField(customFields),
        fetchedAt: Date.now(),
      };
    })();
    try {
      staticCache = await staticRequest;
      return staticCache;
    } finally {
      staticRequest = null;
    }
  }

  function stateOf(data: Static, stateId: number): WorkflowState | null {
    for (const workflow of data.workflows) {
      const state = workflow.states.find((candidate) => candidate.id === stateId);
      if (state !== undefined) return state;
    }
    return null;
  }

  function workflowOf(data: Static, stateId: number): Workflow | null {
    return data.workflows.find((workflow) => workflow.states.some((state) => state.id === stateId)) ?? null;
  }

  const epicCache = new Map<number, Epic>();
  async function epics(ids: number[]): Promise<Epic[]> {
    const client = await api();
    const missing = [...new Set(ids)].filter((id) => !epicCache.has(id));
    await Promise.all(
      missing.slice(0, 20).map(async (id) => {
        try {
          epicCache.set(id, await client.epic(id));
        } catch (error) {
          bb.log.debug(`epic ${id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
    );
    return ids.flatMap((id) => epicCache.get(id) ?? []);
  }

  const avatarCache = new Map<string, string | null>();
  async function avatars(ids: string[]): Promise<Record<string, string | null>> {
    const data = await loadStatic();
    const client = await api();
    const byId = new Map(data.members.map((member) => [member.id, member]));
    const missing = [...new Set(ids)].filter((id) => !avatarCache.has(id));
    await Promise.all(
      missing.map(async (id) => {
        const url = byId.get(id)?.avatarUrl ?? null;
        avatarCache.set(id, url === null ? null : await client.avatar(url));
      }),
    );
    return Object.fromEntries(ids.map((id) => [id, avatarCache.get(id) ?? null]));
  }

  let repoCache: { repos: Repo[]; fetchedAt: number } | null = null;
  async function repos(refresh = false): Promise<Repo[]> {
    if (!refresh && repoCache !== null && Date.now() - repoCache.fetchedAt < STATIC_TTL_MS) {
      return repoCache.repos;
    }
    const { repoRoots } = await settings.get();
    const found = await discoverRepos(repoRoots.split(",").filter((root) => root.trim().length > 0));
    repoCache = { repos: found, fetchedAt: Date.now() };
    return found;
  }

  // ------------------------------------------------------------------
  // Lists.
  // ------------------------------------------------------------------
  function shortcutDate(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /** Stories in scope, most urgent first (see lib/custom-fields.ts). */
  async function list(scope: ListScope): Promise<StorySummary[]> {
    const [found, data] = await Promise.all([fetchList(scope), loadStatic()]);
    return found.sort(byPriority(data.priority));
  }

  async function fetchList(scope: ListScope): Promise<StorySummary[]> {
    const client = await api();
    switch (scope.scope) {
      case "mine": {
        const data = await loadStatic();
        return client.search(`owner:${data.me.mentionName} !is:done !is:archived`, 150);
      }
      case "team": {
        const data = await loadStatic();
        const team = data.teams.find((candidate) => candidate.id === scope.teamId);
        if (team === undefined) throw new Error(`Unknown team ${scope.teamId}`);
        const name = team.name.replace(/"/g, "");
        const since = shortcutDate(new Date(Date.now() - 14 * 86_400_000));
        const [open, done] = await Promise.all([
          client.search(`team:"${name}" !is:archived !is:done`, 200),
          client.search(`team:"${name}" !is:archived is:done completed:${since}..*`, 50),
        ]);
        return [...open, ...done];
      }
      case "search": {
        const id = parseStoryRef(scope.query);
        if (id !== null) {
          try {
            return [await client.story(id)];
          } catch (error) {
            if (error instanceof ShortcutError && error.status === 404) return [];
            throw error;
          }
        }
        return client.search(scope.query, 100);
      }
    }
  }

  // ------------------------------------------------------------------
  // Threads the plugin started, per story.
  // ------------------------------------------------------------------
  async function storedThreads(): Promise<StoredThread[]> {
    return (await bb.storage.kv.get<StoredThread[]>(THREADS_KEY)) ?? [];
  }

  async function threadsForStory(storyId: number): Promise<StoryThread[]> {
    const stored = (await storedThreads()).filter((entry) => entry.storyId === storyId);
    if (stored.length === 0) return [];
    const live = await bb.sdk.threads
      .list({ threadIds: stored.map((entry) => entry.threadId), includeHidden: true })
      .catch(() => null);
    const byId = new Map((live ?? []).map((thread) => [thread.id, thread]));
    return stored
      .filter((entry) => live === null || byId.has(entry.threadId))
      .map((entry) => {
        const thread = byId.get(entry.threadId);
        return {
          ...entry,
          title: thread?.title ?? null,
          status: thread === undefined ? null : String(thread.status),
        };
      })
      .reverse();
  }

  async function storiesForThread(threadId: string): Promise<number[]> {
    const recorded = (await storedThreads()).filter((entry) => entry.threadId === threadId);
    if (recorded.length > 0) return recorded.map((entry) => entry.storyId);
    const [thread] = await bb.sdk.threads.list({ threadIds: [threadId], includeHidden: true });
    const id = storyIdIn(thread?.environmentBranchName) ?? storyIdIn(thread?.title);
    return id === null ? [] : [id];
  }

  // ------------------------------------------------------------------
  // Implement.
  // ------------------------------------------------------------------
  /**
   * The bb project (and the machine) a story thread belongs to: the project
   * whose folder holds every selected repository, on the machine that has it.
   */
  async function bbProjectFor(
    repoPaths: string[],
  ): Promise<{ projectId: string; hostId: string; path: string }> {
    const { bbProject } = await settings.get();
    const wanted = bbProject.trim();
    const projects = await bb.sdk.projects.list();
    let best: { projectId: string; hostId: string; path: string; length: number } | null = null;
    for (const project of projects) {
      if (wanted.length > 0 && project.id !== wanted) continue;
      const sources = (project as { sources?: { path: string; hostId: string; isDefault?: boolean }[] }).sources ?? [];
      for (const source of sources) {
        const root = resolve(source.path);
        const holdsAll = repoPaths.every((path) => path === root || path.startsWith(`${root}/`));
        if (wanted.length > 0 && best === null) {
          // A chosen project: its default source names the machine.
          if (holdsAll || source.isDefault === true) best = { projectId: project.id, hostId: source.hostId, path: root, length: -1 };
        }
        if (holdsAll && (best === null || root.length > best.length)) {
          best = { projectId: project.id, hostId: source.hostId, path: root, length: root.length };
        }
      }
    }
    if (best === null) {
      throw new Error(
        wanted.length > 0
          ? `bb project ${wanted} was not found, or has no folder.`
          : "No bb project holds these repositories. Add their folder as a project, or set the bbProject plugin setting.",
      );
    }
    return { projectId: best.projectId, hostId: best.hostId, path: best.path };
  }

  async function implement(
    storyIds: number[],
    repoPaths: string[],
    pull: boolean,
    until: "local" | "production",
  ): Promise<{
    threadId: string;
    workspacePath: string;
    worktrees: { repo: string; path: string; outcome: PreparedWorktree["outcome"] }[];
    pullError: string | null;
  }> {
    const client = await api();
    const [data, stories, known] = await Promise.all([
      loadStatic(),
      Promise.all([...new Set(storyIds)].map((id) => client.story(id))),
      repos(),
    ]);
    // Only repositories the plugin discovered: the paths come from the app.
    const selected = repoPaths.map((path) => {
      const repo = known.find((candidate) => candidate.path === path);
      if (repo === undefined) throw new Error(`Not a known repository: ${path}`);
      return repo;
    });
    const config = await settings.get();
    const deliveryInstructions = until === "production" ? config.deliveryInstructions.trim() : "";
    if (until === "production" && deliveryInstructions.length === 0) {
      throw new Error("The steps all the way to production are empty: fill in deliveryInstructions in the plugin settings.");
    }
    const { projectId, hostId, path: projectPath } = await bbProjectFor(selected.map((repo) => repo.path));
    const worktrees = new Map<number, PreparedWorktree[]>();
    let workspacePath = projectPath;
    if (config.workspace !== "project") {
      for (const story of stories) {
        const folder = storyFolder(config.worktreeRoot, story.branchName);
        const prepared: PreparedWorktree[] = [];
        // One story gets every repository picked for it; in a group, its labels say which are its own.
        const own = stories.length > 1 ? reposForStory(story.labels.map((label) => label.name), selected) : selected;
        for (const repo of own) {
          prepared.push(await prepareWorktree(repo, story.branchName, folder));
        }
        worktrees.set(story.id, prepared);
        // One repository: the thread sits in its worktree, so bb's git views
        // work. Several: in the story folder, where the agent sees them all.
        workspacePath = prepared.length === 1 ? prepared[0].path : folder;
      }
      // Several stories: in the folder that holds every story's folder.
      if (stories.length > 1) workspacePath = expandHome(config.worktreeRoot);
    }
    const skillsDir = config.skillsDir.trim().length > 0 ? expandHome(config.skillsDir) : "";
    const epicById = new Map(
      (await epics(stories.flatMap((story) => story.epicId ?? []))).map((epic) => [epic.id, epic]),
    );
    const prompt = implementPrompt({
      stories: stories.map((story) => ({
        story,
        state: stateOf(data, story.workflowStateId),
        epic: (story.epicId === null ? undefined : epicById.get(story.epicId)) ?? null,
        fields: valuesOf(story, data.customFields).map((value) => ({ name: value.field.name, value: value.name })),
        worktrees: worktrees.get(story.id) ?? [],
      })),
      members: new Map(data.members.map((member) => [member.id, member])),
      repos: selected,
      workspacePath,
      deliveryInstructions,
      skills: skillsDir.length > 0 ? await skillIndex(skillsDir) : [],
      skillsDir,
      extraInstructions: config.implementInstructions,
    });
    const permissionMode = threadPermission(config.permissionMode);
    const refs = stories.map((story) => `sc-${story.id}`).join(", ");
    const thread = await bb.sdk.threads.spawn({
      projectId,
      environment: { type: "host", hostId, workspace: { type: "unmanaged", path: workspacePath } },
      title: `${refs}: ${stories.map((story) => story.name).join("; ")}`.slice(0, 120),
      prompt,
      ...(permissionMode === null ? {} : { permissionMode }),
      pluginMetadata: {
        storyId: stories[0].id,
        storyIds: stories.map((story) => story.id),
        branch: stories[0].branchName,
        until,
      },
    });
    const createdAt = new Date().toISOString();
    const entries: StoredThread[] = stories.map((story) => ({
      threadId: thread.id,
      storyId: story.id,
      repos: selected.map((repo) => repo.name),
      workspacePath,
      createdAt,
    }));
    await bb.storage.kv.set(THREADS_KEY, [...(await storedThreads()), ...entries].slice(-500));
    bb.log.info(`implement ${refs}: thread ${thread.id} in ${workspacePath}`);

    const pullErrors: string[] = [];
    for (const story of pull ? stories : []) {
      try {
        await pullStory(client, data, story);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        pullErrors.push(stories.length > 1 ? `sc-${story.id}: ${reason}` : reason);
        bb.log.warn(`pull sc-${story.id} failed: ${reason}`);
      }
    }
    for (const story of stories) bb.realtime.publish(STORIES_CHANGED, { id: story.id });
    return {
      threadId: thread.id,
      workspacePath,
      worktrees: [...worktrees.values()].flat().map((worktree) => ({
        repo: worktree.repo.name,
        path: worktree.path,
        outcome: worktree.outcome,
      })),
      pullError: pullErrors.length > 0 ? pullErrors.join("; ") : null,
    };
  }

  /** Adds me as an owner; an unstarted story moves to the first started state. */
  async function pullStory(client: ShortcutApi, data: Static, story: Story): Promise<Story> {
    const changes: { ownerIds?: string[]; workflowStateId?: number } = {};
    if (!story.ownerIds.includes(data.me.id)) changes.ownerIds = [...story.ownerIds, data.me.id];
    const state = stateOf(data, story.workflowStateId);
    if (state !== null && (state.type === "unstarted" || state.type === "backlog")) {
      const started = workflowOf(data, story.workflowStateId)
        ?.states.filter((candidate) => candidate.type === "started")
        .sort((a, b) => a.position - b.position)[0];
      if (started !== undefined) changes.workflowStateId = started.id;
    }
    if (Object.keys(changes).length === 0) return story;
    return client.updateStory(story.id, changes);
  }

  // ------------------------------------------------------------------
  // RPC.
  // ------------------------------------------------------------------
  function changed(story: Story): Story {
    bb.realtime.publish(STORIES_CHANGED, { id: story.id });
    return story;
  }

  bb.rpc.register(rpcContract, {
    async status() {
      try {
        const data = await loadStatic();
        return { configured: true, error: null, me: data.me };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const configured = !(error instanceof ShortcutError && error.status === null && message.startsWith("No Shortcut API token"));
        return { configured, error: message, me: null };
      }
    },
    async bootstrap({ refresh }) {
      const [data, found] = await Promise.all([loadStatic(refresh === true), repos(refresh === true)]);
      const config = await settings.get();
      return {
        me: data.me,
        members: data.members,
        teams: data.teams,
        myTeamIds: data.myTeamIds,
        workflows: data.workflows,
        customFields: data.customFields,
        cardFieldIds: fieldsNamed(config.cardFields, data.customFields).map((field) => field.id),
        repos: found,
        canDeliver: config.deliveryInstructions.trim().length > 0,
      };
    },
    async list(scope) {
      return { stories: await list(scope) };
    },
    async avatars({ ids }) {
      return { avatars: await avatars(ids) };
    },
    async epics({ ids }) {
      return { epics: await epics(ids) };
    },
    async story({ id }) {
      const client = await api();
      const [story, threads, known] = await Promise.all([client.story(id), threadsForStory(id), repos()]);
      const [epic] = story.epicId === null ? [null] : await epics([story.epicId]);
      return {
        story,
        epic: epic ?? null,
        threads,
        suggestedRepoPaths: reposForLabels(story.labels.map((label) => label.name), known).map(
          (repo) => repo.path,
        ),
      };
    },
    async update({ id, ownerIds, workflowStateId, customField }) {
      const client = await api();
      let customFields: { fieldId: string; valueId: string }[] | undefined;
      if (customField !== undefined) {
        const { fieldId, valueId } = customField;
        const field = (await loadStatic()).customFields.find((candidate) => candidate.id === fieldId);
        if (field === undefined) throw new Error("That custom field is not one the workspace uses.");
        if (valueId !== null && !field.values.some((value) => value.id === valueId && value.enabled)) {
          throw new Error(`That is not a value of ${field.name}.`);
        }
        // Shortcut replaces a story's custom fields as a set: keep the others.
        const current = await client.story(id);
        customFields = [
          ...current.customFields
            .filter((value) => value.fieldId !== fieldId)
            .map((value) => ({ fieldId: value.fieldId, valueId: value.valueId })),
          ...(valueId === null ? [] : [{ fieldId, valueId }]),
        ];
      }
      return changed(await client.updateStory(id, { ownerIds, workflowStateId, customFields }));
    },
    async comment({ id, text }) {
      const client = await api();
      await client.addComment(id, text);
      return changed(await client.story(id));
    },
    async setTask({ id, taskId, complete }) {
      const client = await api();
      await client.setTaskComplete(id, taskId, complete);
      return changed(await client.story(id));
    },
    async implement({ ids, repoPaths, pull, until }) {
      return implement(ids, repoPaths, pull, until);
    },
    async storyForThread({ threadId }) {
      const storyIds = await storiesForThread(threadId);
      return { storyId: storyIds[0] ?? null, storyIds };
    },
    async storySummary({ id }) {
      let client: ShortcutApi;
      try {
        client = await api();
      } catch {
        return null;
      }
      const [data, story] = await Promise.all([loadStatic(), client.story(id)]);
      const state = stateOf(data, story.workflowStateId);
      const names = new Map(data.members.map((member) => [member.id, member.name]));
      return {
        id: story.id,
        name: story.name,
        type: story.type,
        url: story.url,
        state: state?.name ?? "unknown",
        stateType: state?.type ?? "unknown",
        owners: story.ownerIds.map((owner) => names.get(owner) ?? owner),
      };
    },
  });

  // ------------------------------------------------------------------
  // CLI: read-only, for agents and terminals.
  // ------------------------------------------------------------------
  const usage = [
    "Usage:",
    "  bb shortcut story <id|sc-id|url> [--json]   A story with its tasks, comments and links",
    "  bb shortcut mine [--json]                     My stories that are not done",
    "  bb shortcut team [<name>] [--json]           A team's open stories (default: my first squad)",
    "  bb shortcut search <query> [--json]          Shortcut search syntax",
  ].join("\n");

  function summaryLine(data: Static, story: StorySummary): string {
    const state = stateOf(data, story.workflowStateId)?.name ?? "?";
    const priority = priorityOf(story, data.priority);
    return `sc-${story.id}  [${state}]${priority === null ? "" : `  (${priority.name})`}  ${story.type}  ${story.name}`;
  }

  function fieldLines(data: Static, story: Story): string[] {
    const values = valuesOf(story, data.customFields);
    return values.length === 0
      ? []
      : [`Fields: ${values.map((value) => `${value.field.name}: ${value.name}`).join("  ")}`];
  }

  function storyText(data: Static, story: Story): string {
    const names = new Map(data.members.map((member) => [member.id, member.name]));
    const lines = [
      `sc-${story.id}: ${story.name}`,
      `${story.url}`,
      `Type: ${story.type}  State: ${stateOf(data, story.workflowStateId)?.name ?? "?"}  Estimate: ${story.estimate ?? "-"}`,
      ...fieldLines(data, story),
      `Owners: ${story.ownerIds.map((id) => names.get(id) ?? id).join(", ") || "none"}`,
      `Labels: ${story.labels.map((label) => label.name).join(", ") || "none"}`,
      `Branch: ${story.branchName}`,
      "",
      story.description.trim() || "(no description)",
    ];
    if (story.tasks.length > 0) {
      lines.push("", "Tasks:", ...story.tasks.map((task) => `  [${task.complete ? "x" : " "}] ${task.description}`));
    }
    if (story.links.length > 0) {
      lines.push("", "Links:", ...story.links.map((link) => `  ${link.kind} ${link.state ?? ""} ${link.url}`));
    }
    if (story.comments.length > 0) {
      lines.push("", "Comments:");
      for (const comment of story.comments.slice(-10)) {
        lines.push(`  ${names.get(comment.authorId ?? "") ?? "?"} (${comment.createdAt.slice(0, 10)}): ${comment.text.replace(/\s+/g, " ").slice(0, 400)}`);
      }
    }
    return lines.join("\n");
  }

  bb.cli.register({
    name: "shortcut",
    summary: "Read Shortcut stories: one story, mine, a team's, or a search",
    commands: [
      { name: "story", summary: "Show a story", usage: "bb shortcut story <id|sc-id|url> [--json]" },
      { name: "mine", summary: "My stories that are not done", usage: "bb shortcut mine [--json]" },
      { name: "team", summary: "A team's open stories", usage: "bb shortcut team [<name>] [--json]" },
      { name: "search", summary: "Search with Shortcut syntax", usage: "bb shortcut search <query> [--json]" },
    ],
    async run(argv) {
      const json = argv.includes("--json");
      const [command, ...args] = argv.filter((arg) => arg !== "--json");
      try {
        const data = await loadStatic();
        const stories = (found: StorySummary[]) => ({
          exitCode: 0,
          stdout: json
            ? JSON.stringify(found.slice(0, 200))
            : found.length === 0
              ? "No stories."
              : found.slice(0, 200).map((story) => summaryLine(data, story)).join("\n"),
        });
        switch (command) {
          case "story": {
            const id = parseStoryRef(args.join(" "));
            if (id === null) break;
            const story = await (await api()).story(id);
            return { exitCode: 0, stdout: json ? JSON.stringify(story) : storyText(data, story) };
          }
          case "mine":
            return stories(await list({ scope: "mine" }));
          case "team": {
            const wanted = args.join(" ").trim().toLowerCase();
            const team = wanted.length === 0
              ? data.teams.find((candidate) => candidate.id === data.myTeamIds[0])
              : data.teams.find((candidate) => candidate.name.toLowerCase() === wanted) ??
                data.teams.find((candidate) => candidate.name.toLowerCase().includes(wanted));
            if (team === undefined) return { exitCode: 1, stderr: `No team matches "${wanted}".` };
            return stories(await list({ scope: "team", teamId: team.id }));
          }
          case "search": {
            const query = args.join(" ").trim();
            if (query.length === 0) break;
            return stories(await list({ scope: "search", query }));
          }
          case undefined:
          case "help":
          case "--help":
            return { exitCode: 0, stdout: usage };
        }
        return { exitCode: 1, stderr: usage };
      } catch (error) {
        return { exitCode: 1, stderr: error instanceof Error ? error.message : String(error) };
      }
    },
  });

  bb.log.info("loaded");
}

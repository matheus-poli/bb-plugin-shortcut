// Shortcut REST API v3 client. Only api.app.shortcut.com sees the token.
//
// Responses are narrowed to the fields the plugin uses (see ./types.ts), so
// the frontend never receives raw API payloads.
import type {
  Comment,
  CustomField,
  Epic,
  Member,
  Story,
  StoryLink,
  StorySummary,
  Task,
  Team,
  Workflow,
} from "./types";

const API = "https://api.app.shortcut.com/api/v3";
const TIMEOUT_MS = 20_000;

export class ShortcutError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

export class ShortcutApi {
  constructor(private readonly token: string) {}

  private async request<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    { query, body }: { query?: Record<string, string>; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(API + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      url.searchParams.set(key, value);
    }
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          "Shortcut-Token": this.token,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ShortcutError(
        `Shortcut did not answer: ${error instanceof Error ? error.message : String(error)}`,
        null,
      );
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const detail = text.length > 0 ? `: ${text.slice(0, 300)}` : "";
      if (response.status === 401) {
        throw new ShortcutError(
          "Shortcut refused the API token. Set a valid one with `bb plugin config shortcut set apiToken`.",
          401,
        );
      }
      throw new ShortcutError(
        `Shortcut answered ${response.status} to ${method} ${path}${detail}`,
        response.status,
      );
    }
    return (await response.json()) as T;
  }

  async currentMember(): Promise<{ id: string; mentionName: string; name: string }> {
    const raw = await this.request<Json>("GET", "/member");
    return {
      id: String(raw.id),
      mentionName: String(raw.mention_name),
      name: String((raw.name as string | undefined) ?? raw.mention_name),
    };
  }

  async members(): Promise<Member[]> {
    const raw = await this.request<Json[]>("GET", "/members");
    return raw
      .filter((member) => member.disabled !== true)
      .map((member) => {
        const profile = (member.profile ?? {}) as Json;
        const icon = (profile.display_icon ?? null) as Json | null;
        return {
          id: String(member.id),
          name: String(profile.name ?? profile.mention_name ?? ""),
          mentionName: String(profile.mention_name ?? ""),
          avatarUrl: icon !== null && typeof icon.url === "string" ? icon.url : null,
        };
      });
  }

  async teams(): Promise<Team[]> {
    const raw = await this.request<Json[]>("GET", "/groups");
    return raw
      .filter((group) => group.archived !== true)
      .map((group) => ({
        id: String(group.id),
        name: String(group.name),
        mentionName: String(group.mention_name ?? ""),
        memberIds: ((group.member_ids as string[] | undefined) ?? []).map(String),
        workflowIds: ((group.workflow_ids as number[] | undefined) ?? []).map(Number),
      }));
  }

  /** The workspace's enabled custom fields. */
  async customFields(): Promise<CustomField[]> {
    const raw = await this.request<Json[]>("GET", "/custom-fields");
    return raw
      .filter((field) => field.enabled === true)
      .map((field) => ({
        id: String(field.id),
        name: String(field.name ?? ""),
        canonicalName: typeof field.canonical_name === "string" ? field.canonical_name : null,
        values: ((field.values as Json[] | undefined) ?? [])
          .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
          .map((value) => ({
            id: String(value.id),
            name: String(value.value),
            color: typeof value.color_key === "string" ? value.color_key : null,
            enabled: value.enabled !== false,
          })),
      }));
  }

  async workflows(): Promise<Workflow[]> {
    const raw = await this.request<Json[]>("GET", "/workflows");
    return raw.map((workflow) => ({
      id: Number(workflow.id),
      name: String(workflow.name),
      states: ((workflow.states as Json[] | undefined) ?? []).map((state) => ({
        id: Number(state.id),
        name: String(state.name),
        type: String(state.type) as "backlog" | "unstarted" | "started" | "done",
        position: Number(state.position ?? 0),
      })),
    }));
  }

  /** Avatar bytes as a data URL; Shortcut's media URLs need the token. */
  async avatar(url: string): Promise<string | null> {
    if (!url.startsWith("https://media.app.shortcut.com/")) return null;
    const response = await fetch(url, {
      headers: { "Shortcut-Token": this.token },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null);
    if (response === null || !response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 256 * 1024) return null;
    const type = url.toLowerCase().endsWith(".png")
      ? "image/png"
      : url.toLowerCase().endsWith(".gif")
        ? "image/gif"
        : "image/jpeg";
    return `data:${type};base64,${bytes.toString("base64")}`;
  }

  async epic(id: number): Promise<Epic> {
    const raw = await this.request<Json>("GET", `/epics/${id}`);
    return { id: Number(raw.id), name: String(raw.name), url: String(raw.app_url) };
  }

  /** Shortcut's search syntax, e.g. `owner:me !is:done`. At most 250 stories. */
  async search(query: string, limit = 100): Promise<StorySummary[]> {
    const stories: StorySummary[] = [];
    let next: string | null = null;
    do {
      const page: Json = next === null
        ? await this.request<Json>("GET", "/search/stories", {
            query: { query, page_size: "25", detail: "full" },
          })
        : await this.request<Json>("GET", next.replace(/^\/api\/v3/, ""));
      for (const raw of (page.data as Json[] | undefined) ?? []) {
        stories.push(toSummary(raw));
      }
      next = typeof page.next === "string" ? page.next : null;
    } while (next !== null && stories.length < Math.min(limit, 250));
    return stories.slice(0, limit);
  }

  async story(id: number): Promise<Story> {
    return toStory(await this.request<Json>("GET", `/stories/${id}`));
  }

  async updateStory(
    id: number,
    changes: {
      ownerIds?: string[];
      workflowStateId?: number;
      /** Every custom field value the story keeps; Shortcut replaces the set. */
      customFields?: { fieldId: string; valueId: string }[];
    },
  ): Promise<Story> {
    const body: Json = {};
    if (changes.ownerIds !== undefined) body.owner_ids = changes.ownerIds;
    if (changes.customFields !== undefined) {
      body.custom_fields = changes.customFields.map((field) => ({
        field_id: field.fieldId,
        value_id: field.valueId,
      }));
    }
    if (changes.workflowStateId !== undefined) {
      body.workflow_state_id = changes.workflowStateId;
    }
    return toStory(await this.request<Json>("PUT", `/stories/${id}`, { body }));
  }

  async addComment(storyId: number, text: string): Promise<Comment> {
    return toComment(
      await this.request<Json>("POST", `/stories/${storyId}/comments`, {
        body: { text },
      }),
    );
  }

  async setTaskComplete(storyId: number, taskId: number, complete: boolean): Promise<Task> {
    return toTask(
      await this.request<Json>("PUT", `/stories/${storyId}/tasks/${taskId}`, {
        body: { complete },
      }),
    );
  }
}

function toSummary(raw: Json): StorySummary {
  return {
    id: Number(raw.id),
    name: String(raw.name),
    type: String(raw.story_type) as StorySummary["type"],
    url: String(raw.app_url),
    workflowStateId: Number(raw.workflow_state_id),
    ownerIds: ((raw.owner_ids as string[] | undefined) ?? []).map(String),
    teamId: typeof raw.group_id === "string" ? raw.group_id : null,
    epicId: typeof raw.epic_id === "number" ? raw.epic_id : null,
    iterationId: typeof raw.iteration_id === "number" ? raw.iteration_id : null,
    estimate: typeof raw.estimate === "number" ? raw.estimate : null,
    labels: ((raw.labels as Json[] | undefined) ?? []).map((label) => ({
      name: String(label.name),
      color: typeof label.color === "string" ? label.color : null,
    })),
    branchName:
      typeof raw.formatted_vcs_branch_name === "string"
        ? raw.formatted_vcs_branch_name
        : `sc-${String(raw.id)}`,
    blocked: raw.blocked === true,
    blocker: raw.blocker === true,
    deadline: typeof raw.deadline === "string" ? raw.deadline : null,
    movedAt: typeof raw.moved_at === "string" ? raw.moved_at : null,
    updatedAt: String(raw.updated_at),
    position: Number(raw.position ?? 0),
    customFields: ((raw.custom_fields as Json[] | undefined) ?? []).flatMap((field) =>
      typeof field.field_id === "string" && typeof field.value_id === "string"
        ? [{ fieldId: field.field_id, valueId: field.value_id, value: String(field.value ?? "") }]
        : [],
    ),
  };
}

function toTask(raw: Json): Task {
  return {
    id: Number(raw.id),
    description: String(raw.description),
    complete: raw.complete === true,
  };
}

function toComment(raw: Json): Comment {
  return {
    id: Number(raw.id),
    authorId: typeof raw.author_id === "string" ? raw.author_id : null,
    text: String(raw.text ?? ""),
    createdAt: String(raw.created_at),
  };
}

function toStory(raw: Json): Story {
  const links: StoryLink[] = [];
  for (const branch of (raw.branches as Json[] | undefined) ?? []) {
    if (typeof branch.url !== "string") continue;
    links.push({ kind: "branch", title: String(branch.name), url: branch.url, state: null });
  }
  for (const request of (raw.pull_requests as Json[] | undefined) ?? []) {
    if (typeof request.url !== "string") continue;
    const state = request.merged === true
      ? "merged"
      : request.closed === true
        ? "closed"
        : request.draft === true
          ? "draft"
          : "open";
    links.push({ kind: "merge_request", title: String(request.title ?? request.url), url: request.url, state });
  }
  return {
    ...toSummary(raw),
    description: String(raw.description ?? ""),
    requestedById: typeof raw.requested_by_id === "string" ? raw.requested_by_id : null,
    followerIds: ((raw.follower_ids as string[] | undefined) ?? []).map(String),
    tasks: ((raw.tasks as Json[] | undefined) ?? []).map(toTask),
    comments: ((raw.comments as Json[] | undefined) ?? [])
      .filter((comment) => comment.deleted !== true)
      .map(toComment),
    links,
    createdAt: String(raw.created_at),
  };
}

// Wire types shared by the server, the RPC contract and the app.
import { z } from "zod";

export const storyTypeSchema = z.enum(["feature", "bug", "chore"]);

export const labelSchema = z.object({
  name: z.string(),
  color: z.string().nullable(),
});

/** A story's value for one of the workspace's custom fields. */
export const customFieldValueSchema = z.object({
  fieldId: z.string(),
  valueId: z.string(),
  value: z.string(),
});
export type CustomFieldValue = z.infer<typeof customFieldValueSchema>;

export const storySummarySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: storyTypeSchema,
  url: z.string(),
  workflowStateId: z.number().int(),
  ownerIds: z.array(z.string()),
  teamId: z.string().nullable(),
  epicId: z.number().int().nullable(),
  iterationId: z.number().int().nullable(),
  estimate: z.number().nullable(),
  labels: z.array(labelSchema),
  /** The branch name Shortcut suggests, e.g. `sc-123/fix-the-thing`. */
  branchName: z.string(),
  blocked: z.boolean(),
  blocker: z.boolean(),
  deadline: z.string().nullable(),
  movedAt: z.string().nullable(),
  updatedAt: z.string(),
  position: z.number(),
  customFields: z.array(customFieldValueSchema),
});
export type StorySummary = z.infer<typeof storySummarySchema>;

export const taskSchema = z.object({
  id: z.number().int(),
  description: z.string(),
  complete: z.boolean(),
});
export type Task = z.infer<typeof taskSchema>;

export const commentSchema = z.object({
  id: z.number().int(),
  authorId: z.string().nullable(),
  text: z.string(),
  createdAt: z.string(),
});
export type Comment = z.infer<typeof commentSchema>;

export const storyLinkSchema = z.object({
  kind: z.enum(["branch", "merge_request"]),
  title: z.string(),
  url: z.string(),
  /** Merge requests: "open" | "draft" | "merged" | "closed". */
  state: z.string().nullable(),
});
export type StoryLink = z.infer<typeof storyLinkSchema>;

export const storySchema = storySummarySchema.extend({
  description: z.string(),
  requestedById: z.string().nullable(),
  followerIds: z.array(z.string()),
  tasks: z.array(taskSchema),
  comments: z.array(commentSchema),
  links: z.array(storyLinkSchema),
  createdAt: z.string(),
});
export type Story = z.infer<typeof storySchema>;

export const memberSchema = z.object({
  id: z.string(),
  name: z.string(),
  mentionName: z.string(),
  avatarUrl: z.string().nullable(),
});
export type Member = z.infer<typeof memberSchema>;

export const teamSchema = z.object({
  id: z.string(),
  name: z.string(),
  mentionName: z.string(),
  memberIds: z.array(z.string()),
  workflowIds: z.array(z.number().int()),
});
export type Team = z.infer<typeof teamSchema>;

export const workflowStateSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.enum(["backlog", "unstarted", "started", "done"]),
  position: z.number(),
});
export type WorkflowState = z.infer<typeof workflowStateSchema>;

export const workflowSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  states: z.array(workflowStateSchema),
});
export type Workflow = z.infer<typeof workflowSchema>;

/**
 * One of the workspace's enabled custom fields: Shortcut's built-in ones
 * (Priority, Severity…, which carry a canonical name) or the workspace's own.
 * Values come in Shortcut's order; for Priority, most urgent first.
 */
export const customFieldSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** `priority`, `severity`…; null for a field the workspace made. */
  canonicalName: z.string().nullable(),
  values: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** Shortcut's colour key, e.g. `red`, `sky-blue`; null when it has none. */
      color: z.string().nullable(),
      /** Disabled values can't be picked, but old stories may still have one. */
      enabled: z.boolean(),
    }),
  ),
});
export type CustomField = z.infer<typeof customFieldSchema>;

export const epicSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  url: z.string(),
});
export type Epic = z.infer<typeof epicSchema>;

/** A git repository the plugin can put a story worktree in. */
export const repoSchema = z.object({
  /** Remote path, e.g. `acme/platform/frontend`. */
  remotePath: z.string(),
  /** Short name shown in the UI, e.g. `frontend`. */
  name: z.string(),
  /** Absolute path of the main checkout. */
  path: z.string(),
});
export type Repo = z.infer<typeof repoSchema>;

/** A story's agent thread, as the plugin recorded it. */
export const storyThreadSchema = z.object({
  threadId: z.string(),
  storyId: z.number().int(),
  repos: z.array(z.string()),
  workspacePath: z.string(),
  createdAt: z.string(),
  /** Filled in when the thread still exists. */
  title: z.string().nullable(),
  status: z.string().nullable(),
});
export type StoryThread = z.infer<typeof storyThreadSchema>;

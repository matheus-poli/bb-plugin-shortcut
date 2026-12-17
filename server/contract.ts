// What the app (and other plugins) may ask the server for.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { MAX_STORIES } from "../lib/group";
import {
  epicSchema,
  memberSchema,
  customFieldSchema,
  repoSchema,
  storySchema,
  storySummarySchema,
  storyThreadSchema,
  teamSchema,
  workflowSchema,
} from "./types";

const storyIdSchema = z.number().int().positive().max(10_000_000);

export const listScopeSchema = z.discriminatedUnion("scope", [
  /** Stories I own that are not done. */
  z.object({ scope: z.literal("mine") }),
  /** A team's board: everything not archived, done ones from the last 14 days. */
  z.object({ scope: z.literal("team"), teamId: z.string().min(1).max(64) }),
  /** Free Shortcut search syntax, or a story id or URL. */
  z.object({ scope: z.literal("search"), query: z.string().trim().min(1).max(300) }),
]);
export type ListScope = z.infer<typeof listScopeSchema>;

const worktreeResultSchema = z.object({
  repo: z.string(),
  path: z.string(),
  outcome: z.enum(["created", "tracked", "local", "reused"]),
});

export const rpcContract = defineRpcContract({
  status: {
    input: z.null(),
    output: z.object({
      configured: z.boolean(),
      error: z.string().nullable(),
      me: memberSchema.nullable(),
    }),
  },
  /** Everything that changes rarely: members, teams, workflows, repos. */
  bootstrap: {
    input: z.object({ refresh: z.boolean().optional() }),
    output: z.object({
      me: memberSchema,
      members: z.array(memberSchema),
      teams: z.array(teamSchema),
      /** My teams, those matching the team filter first: the teams the Team tab offers. */
      myTeamIds: z.array(z.string()),
      workflows: z.array(workflowSchema),
      /** The workspace's enabled custom fields; Priority among them when it is used. */
      customFields: z.array(customFieldSchema),
      /** The fields the cardFields setting puts on rows and cards, in its order. */
      cardFieldIds: z.array(z.string()),
      repos: z.array(repoSchema),
      /** Whether Implement can go all the way to production: the setting with its steps is filled in. */
      canDeliver: z.boolean(),
    }),
  },
  list: {
    input: listScopeSchema,
    output: z.object({ stories: z.array(storySummarySchema) }),
  },
  /** Member avatars as data URLs, by member id; null when there is none. */
  avatars: {
    input: z.object({ ids: z.array(z.string().min(1).max(64)).max(100) }),
    output: z.object({ avatars: z.record(z.string(), z.string().nullable()) }),
  },
  epics: {
    input: z.object({ ids: z.array(z.number().int().positive()).max(100) }),
    output: z.object({ epics: z.array(epicSchema) }),
  },
  story: {
    input: z.object({ id: storyIdSchema }),
    output: z.object({
      story: storySchema,
      epic: epicSchema.nullable(),
      threads: z.array(storyThreadSchema),
      /** Repos the labels name, by main checkout path. */
      suggestedRepoPaths: z.array(z.string()),
    }),
  },
  update: {
    input: z.object({
      id: storyIdSchema,
      ownerIds: z.array(z.string().min(1).max(64)).max(20).optional(),
      workflowStateId: z.number().int().positive().optional(),
      /** Sets one custom field; a null value clears it. */
      customField: z
        .object({
          fieldId: z.string().min(1).max(64),
          valueId: z.string().min(1).max(64).nullable(),
        })
        .optional(),
    }),
    output: storySchema,
  },
  comment: {
    input: z.object({ id: storyIdSchema, text: z.string().trim().min(1).max(20_000) }),
    output: storySchema,
  },
  setTask: {
    input: z.object({
      id: storyIdSchema,
      taskId: z.number().int().positive(),
      complete: z.boolean(),
    }),
    output: storySchema,
  },
  /**
   * Starts one agent thread on the stories, in worktrees it prepares or in the bb
   * project's folder (the `workspace` setting). `until` says how far the agent
   * goes: "local" stops before anything leaves the machine. With
   * `pull`, also makes me an owner and moves each unstarted story to the first
   * started state, after the thread exists.
   */
  implement: {
    input: z.object({
      ids: z.array(storyIdSchema).min(1).max(MAX_STORIES),
      repoPaths: z.array(z.string().min(1).max(4096)).min(1).max(10),
      pull: z.boolean(),
      until: z.enum(["local", "production"]),
    }),
    output: z.object({
      threadId: z.string(),
      workspacePath: z.string(),
      worktrees: z.array(worktreeResultSchema),
      /** Set when the thread started but a story could not be pulled. */
      pullError: z.string().nullable(),
    }),
  },
  /**
   * The stories a thread works on: recorded by Implement, else `sc-<id>` in its
   * branch or title. `storyId` is the first one.
   */
  storyForThread: {
    input: z.object({ threadId: z.string().min(1).max(64) }),
    output: z.object({ storyId: storyIdSchema.nullable(), storyIds: z.array(storyIdSchema) }),
  },
  /** A small summary for other plugins (GitLab merge requests). Null without a token. */
  storySummary: {
    input: z.object({ id: storyIdSchema }),
    output: z
      .object({
        id: z.number().int(),
        name: z.string(),
        type: z.string(),
        url: z.string(),
        state: z.string(),
        stateType: z.string(),
        owners: z.array(z.string()),
      })
      .nullable(),
  },
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { implementPrompt, skillIndex, type ImplementPromptInput } from "./prompt";
import type { Member, Story } from "./types";

const story: Story = {
  id: 42,
  name: "Show the refund method",
  type: "feature",
  url: "https://app.shortcut.com/acme/story/42",
  workflowStateId: 1,
  ownerIds: [],
  teamId: null,
  epicId: null,
  iterationId: null,
  estimate: 3,
  labels: [{ name: "platform/frontend", color: null }],
  branchName: "sc-42/show-the-refund-method",
  blocked: false,
  blocker: false,
  deadline: null,
  movedAt: null,
  updatedAt: "2026-12-01T00:00:00Z",
  position: 1,
  customFields: [],
  description: "Show **Pix** or PicPay in the refund modal.",
  requestedById: "m1",
  followerIds: [],
  tasks: [{ id: 1, description: "Modal shows the method", complete: false }],
  comments: [{ id: 1, authorId: "m1", text: "Use the wallet icon.", createdAt: "2026-12-02T10:00:00Z" }],
  links: [],
  createdAt: "2026-12-01T00:00:00Z",
};

const members = new Map<string, Member>([
  ["m1", { id: "m1", name: "Dana", mentionName: "dana", avatarUrl: null }],
]);

const frontend = { remotePath: "acme/platform/frontend", name: "frontend", path: "/r/frontend" };

function promptFor(changes: Partial<ImplementPromptInput> = {}): string {
  return implementPrompt({
    story,
    state: null,
    epic: null,
    members,
    repos: [frontend],
    worktrees: [],
    workspacePath: "/acme",
    deliveryInstructions: "",
    skills: [],
    skillsDir: "",
    extraInstructions: "",
    ...changes,
  });
}

describe("implementPrompt", () => {
  it("asks the agent for the worktrees when the thread runs in the project's folder", () => {
    const prompt = promptFor();
    expect(prompt).toContain("Your working directory is /acme.");
    expect(prompt).toContain("- frontend (acme/platform/frontend): /r/frontend");
    expect(prompt).toContain("No worktree was made.");
    expect(prompt).toContain("Start every branch name with `sc-42/`");
    expect(prompt).not.toContain("Keep that branch.");
  });

  it("goes to production only with the steps, and says what the click authorizes", () => {
    const prompt = promptFor({ deliveryInstructions: "Ask for review in #dev, then merge.\n" });
    expect(prompt).toContain("7. Take the story all the way to production.");
    expect(prompt).toContain("for this story and its merge requests only");
    expect(prompt).toContain("## All the way to production\n\nAsk for review in #dev, then merge.");
    expect(prompt).not.toContain("Do not push");
  });

  it("stops on the machine when the steps are blank", () => {
    const prompt = promptFor({ deliveryInstructions: "  \n" });
    expect(prompt).toContain("7. Do not push, open merge requests");
    expect(prompt).not.toContain("production");
  });

  it("carries the story, the workspace and the stop-before-push rule", () => {
    const prompt = implementPrompt({
      story,
      state: { id: 1, name: "To Do", type: "unstarted", position: 1 },
      epic: null,
      fields: [
        { name: "Priority", value: "High" },
        { name: "Uncertainty", value: "Low" },
      ],
      members,
      repos: [frontend],
      deliveryInstructions: "",
      worktrees: [
        {
          repo: frontend,
          path: "/wt/sc-42-show-the-refund-method/frontend",
          outcome: "created",
          base: "origin/main",
        },
      ],
      workspacePath: "/wt/sc-42-show-the-refund-method/frontend",
      skills: [{ name: "rspec-test-design", description: "Use when writing specs.", path: "/s/rspec/SKILL.md" }],
      skillsDir: "/s",
      extraInstructions: "",
    });
    expect(prompt).toContain("Implement Shortcut story sc-42: Show the refund method");
    expect(prompt).toContain("Type: feature. State: To Do. Estimate: 3.\nPriority: High. Uncertainty: Low.");
    expect(prompt).toContain("Show **Pix** or PicPay in the refund modal.");
    expect(prompt).toContain("- [ ] Modal shows the method");
    expect(prompt).toContain("Dana (@dana), 2026-12-02:\n> Use the wallet icon.");
    expect(prompt).toContain("frontend (acme/platform/frontend): /wt/sc-42-show-the-refund-method/frontend, new branch from origin/main");
    expect(prompt).toContain("`sc-42/show-the-refund-method`");
    expect(prompt).toContain("Do not push, open merge requests");
    expect(prompt).toContain("- `rspec-test-design` (/s/rspec/SKILL.md): Use when writing specs.");
  });
});

describe("skillIndex", () => {
  it("reads each skill's name and the first sentence of its description", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bb-shortcut-skills-"));
    try {
      mkdirSync(join(dir, "commit-conventions"));
      writeFileSync(
        join(dir, "commit-conventions", "SKILL.md"),
        "---\nname: commit-conventions\ndescription: Use when writing a commit message. Covers more.\n---\n# Body\n",
      );
      mkdirSync(join(dir, "not-a-skill"));
      expect(await skillIndex(dir)).toEqual([
        {
          name: "commit-conventions",
          description: "Use when writing a commit message.",
          path: join(dir, "commit-conventions", "SKILL.md"),
        },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns no skills for a missing folder", async () => {
    expect(await skillIndex("/nonexistent/skills")).toEqual([]);
  });
});

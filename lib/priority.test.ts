import { describe, expect, it } from "vitest";
import type { PriorityField, StorySummary } from "../server/types";
import { byPriority, priorityOf } from "./priority";

const field: PriorityField = {
  id: "f-priority",
  name: "Priority",
  values: [
    { id: "v-highest", name: "Highest", enabled: false },
    { id: "v-high", name: "High", enabled: true },
    { id: "v-medium", name: "Medium", enabled: true },
    { id: "v-low", name: "Low", enabled: true },
    { id: "v-lowest", name: "Lowest", enabled: false },
  ],
};

function story(id: number, position: number, valueId?: string): StorySummary {
  return {
    id,
    name: `Story ${id}`,
    type: "feature",
    url: `https://app.shortcut.com/acme/story/${id}`,
    workflowStateId: 1,
    ownerIds: [],
    teamId: null,
    epicId: null,
    iterationId: null,
    estimate: null,
    labels: [],
    branchName: `sc-${id}`,
    blocked: false,
    blocker: false,
    deadline: null,
    movedAt: null,
    updatedAt: "2026-01-01T00:00:00Z",
    position,
    customFields: [
      { fieldId: "f-other", valueId: "v-x", value: "Medium" },
      ...(valueId === undefined ? [] : [{ fieldId: field.id, valueId, value: "?" }]),
    ],
  };
}

describe("priorityOf", () => {
  it("reads the priority field and ignores other fields", () => {
    expect(priorityOf(story(1, 0, "v-high"), field)).toEqual({
      valueId: "v-high",
      name: "High",
      rank: 1,
      level: "high",
    });
    expect(priorityOf(story(1, 0, "v-medium"), field)?.level).toBe("medium");
    expect(priorityOf(story(1, 0, "v-low"), field)?.level).toBe("low");
  });

  it("is null without the field, without a value, or with an unknown value", () => {
    expect(priorityOf(story(1, 0, "v-high"), null)).toBeNull();
    expect(priorityOf(story(1, 0), field)).toBeNull();
    expect(priorityOf(story(1, 0, "v-gone"), field)).toBeNull();
  });
});

describe("byPriority", () => {
  it("puts the most urgent first, then Shortcut's order, then stories without one", () => {
    const stories = [
      story(1, 10),
      story(2, 30, "v-low"),
      story(3, 20, "v-high"),
      story(4, 5, "v-high"),
      story(5, 1),
      story(6, 40, "v-highest"),
    ];
    expect(stories.sort(byPriority(field)).map((s) => s.id)).toEqual([6, 4, 3, 2, 5, 1]);
  });

  it("falls back to Shortcut's order when the workspace has no priority", () => {
    expect([story(1, 2, "v-high"), story(2, 1)].sort(byPriority(null)).map((s) => s.id)).toEqual([2, 1]);
  });
});

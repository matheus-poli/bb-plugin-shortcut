import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutApi, ShortcutError } from "./shortcut-api";

type Call = { url: string; init: RequestInit };

function mockFetch(responses: Record<string, () => Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: URL | string, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const key = Object.keys(responses).find((prefix) => url.startsWith(prefix));
    if (key === undefined) throw new Error(`unexpected request ${url}`);
    return responses[key]();
  });
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const API = "https://api.app.shortcut.com/api/v3";

const rawStory = {
  id: 42,
  name: "Show the refund method",
  story_type: "feature",
  app_url: "https://app.shortcut.com/acme/story/42",
  workflow_state_id: 7,
  owner_ids: ["m1"],
  group_id: "g1",
  epic_id: 9,
  iteration_id: null,
  estimate: 3,
  labels: [{ name: "platform/frontend", color: "#e2b33e" }],
  formatted_vcs_branch_name: "sc-42/show-the-refund-method",
  blocked: false,
  blocker: false,
  deadline: null,
  moved_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  position: 5,
  custom_fields: [
    { field_id: "f-priority", value_id: "v-high", value: "High" },
    { field_id: "f-broken" },
  ],
  description: "Show **Pix**.",
  requested_by_id: "m2",
  follower_ids: [],
  tasks: [{ id: 1, description: "Modal shows it", complete: true }],
  comments: [
    { id: 1, author_id: "m2", text: "Kept", created_at: "2026-12-02T00:00:00Z" },
    { id: 2, author_id: "m2", text: "", deleted: true, created_at: "2026-12-02T00:00:00Z" },
  ],
  branches: [{ name: "sc-42/show-the-refund-method", url: "https://gitlab.com/acme/frontend/tree/sc-42/show-the-refund-method" }],
  pull_requests: [
    { url: "https://gitlab.com/acme/frontend/-/merge_requests/7", title: "Draft: feat: show it", draft: true, merged: false, closed: false },
  ],
  created_at: "2026-11-30T00:00:00Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ShortcutApi", () => {
  it("sends the token and narrows a story to the fields the plugin uses", async () => {
    const calls = mockFetch({ [`${API}/stories/42`]: () => json(rawStory) });
    const story = await new ShortcutApi("secret").story(42);
    expect((calls[0].init.headers as Record<string, string>)["Shortcut-Token"]).toBe("secret");
    expect(story).toMatchObject({
      id: 42,
      type: "feature",
      branchName: "sc-42/show-the-refund-method",
      labels: [{ name: "platform/frontend", color: "#e2b33e" }],
      customFields: [{ fieldId: "f-priority", valueId: "v-high", value: "High" }],
      tasks: [{ id: 1, description: "Modal shows it", complete: true }],
      comments: [{ id: 1, authorId: "m2", text: "Kept" }],
      links: [
        { kind: "branch", title: "sc-42/show-the-refund-method" },
        { kind: "merge_request", state: "draft" },
      ],
    });
  });

  it("follows search pages up to the limit", async () => {
    let page = 0;
    const calls = mockFetch({
      [`${API}/search/stories`]: () => {
        page += 1;
        return json({
          data: [{ ...rawStory, id: page }],
          next: page < 3 ? `/api/v3/search/stories?next=${page}` : null,
        });
      },
    });
    const found = await new ShortcutApi("secret").search("owner:me", 2);
    expect(found.map((story) => story.id)).toEqual([1, 2]);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0].url).searchParams.get("query")).toBe("owner:me");
  });

  it("explains a refused token", async () => {
    mockFetch({ [`${API}/member`]: () => json({ message: "Unauthorized" }, 401) });
    const failure = new ShortcutApi("bad").currentMember();
    await expect(failure).rejects.toBeInstanceOf(ShortcutError);
    await expect(failure).rejects.toThrow(/refused the API token/);
  });

  it("only sends the changed fields when updating", async () => {
    const calls = mockFetch({ [`${API}/stories/42`]: () => json(rawStory) });
    await new ShortcutApi("secret").updateStory(42, { workflowStateId: 8 });
    expect(calls[0].init.method).toBe("PUT");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ workflow_state_id: 8 });
  });

  it("sends custom fields as Shortcut's field and value ids", async () => {
    const calls = mockFetch({ [`${API}/stories/42`]: () => json(rawStory) });
    await new ShortcutApi("secret").updateStory(42, { customFields: [{ fieldId: "f-priority", valueId: "v-low" }] });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      custom_fields: [{ field_id: "f-priority", value_id: "v-low" }],
    });
  });

  it("lists the enabled custom fields, values in Shortcut's order", async () => {
    mockFetch({
      [`${API}/custom-fields`]: () =>
        json([
          { id: "f-skill", name: "Skill Set", canonical_name: "skill-set", enabled: false, values: [] },
          {
            id: "f-priority",
            name: "Priority",
            canonical_name: "priority",
            enabled: true,
            values: [
              { id: "v-low", value: "Low", position: 3, enabled: true },
              { id: "v-highest", value: "Highest", position: 0, enabled: false },
              { id: "v-high", value: "High", position: 1, enabled: true },
            ],
          },
          {
            id: "f-uncertainty",
            name: "Uncertainty",
            enabled: true,
            values: [{ id: "v-u", value: "Low", position: 0, color_key: "green", enabled: true }],
          },
        ]),
    });
    expect(await new ShortcutApi("secret").customFields()).toEqual([
      {
        id: "f-priority",
        name: "Priority",
        canonicalName: "priority",
        values: [
          { id: "v-highest", name: "Highest", color: null, enabled: false },
          { id: "v-high", name: "High", color: null, enabled: true },
          { id: "v-low", name: "Low", color: null, enabled: true },
        ],
      },
      {
        id: "f-uncertainty",
        name: "Uncertainty",
        canonicalName: null,
        values: [{ id: "v-u", name: "Low", color: "green", enabled: true }],
      },
    ]);
  });

  it("fetches avatars only from Shortcut's media host", async () => {
    const calls = mockFetch({
      "https://media.app.shortcut.com/": () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    });
    const api = new ShortcutApi("secret");
    expect(await api.avatar("https://evil.example.com/x.png")).toBeNull();
    expect(await api.avatar("https://media.app.shortcut.com/a/thumb.png")).toBe("data:image/png;base64,AQID");
    expect(calls).toHaveLength(1);
  });
});

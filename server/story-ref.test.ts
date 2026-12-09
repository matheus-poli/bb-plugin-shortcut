import { describe, expect, it } from "vitest";
import { parseStoryRef, storyIdIn } from "./story-ref";

describe("parseStoryRef", () => {
  it("reads an id, sc-<id> or a story URL", () => {
    expect(parseStoryRef("1234")).toBe(1234);
    expect(parseStoryRef(" SC-1234 ")).toBe(1234);
    expect(parseStoryRef("https://app.shortcut.com/acme/story/1234/some-title")).toBe(1234);
  });

  it("rejects anything else", () => {
    expect(parseStoryRef("label:backend")).toBeNull();
    expect(parseStoryRef("sc-")).toBeNull();
  });
});

describe("storyIdIn", () => {
  it("finds sc-<id> in a branch or a title", () => {
    expect(storyIdIn("sc-1234/add-dark-mode")).toBe(1234);
    expect(storyIdIn("feat: [sc-1234] Add dark mode")).toBe(1234);
  });

  it("ignores lookalikes", () => {
    expect(storyIdIn("disc-12/thing")).toBeNull();
    expect(storyIdIn(null)).toBeNull();
  });
});

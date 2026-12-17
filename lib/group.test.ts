import { describe, expect, it } from "vitest";
import { reposForLabels, reposForStory } from "./group";
import type { Repo } from "../server/types";

describe("reposForLabels", () => {
  const repos: Repo[] = [
    { remotePath: "acme/platform/frontend", name: "frontend", path: "/r/frontend" },
    { remotePath: "acme/platform/backend", name: "backend", path: "/r/backend" },
  ];

  it("matches labels that name a repository path, in label order", () => {
    const found = reposForLabels(["platform/backend", "skill set: dev backend", "platform/frontend"], repos);
    expect(found.map((found) => found.name)).toEqual(["backend", "frontend"]);
  });

  it("ignores wildcard and plain labels", () => {
    expect(reposForLabels(["infra/*", "Parachute", "backend"], repos)).toEqual([]);
  });
});

describe("reposForStory", () => {
  const picked = ["backend", "frontend"].map((name) => ({ name, remotePath: `acme/platform/${name}`, path: `/r/${name}` }));

  it("gives a story of a group the repositories its labels name", () => {
    expect(reposForStory(["platform/frontend"], picked).map((repo) => repo.name)).toEqual(["frontend"]);
  });

  it("falls back to all of them when the labels name none", () => {
    expect(reposForStory(["Parachute"], picked)).toEqual(picked);
  });
});

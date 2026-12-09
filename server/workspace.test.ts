import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  discoverRepos,
  gitEnv,
  prepareWorktree,
  remotePathOf,
  reposForLabels,
  storyFolder,
} from "./workspace";
import type { Repo } from "./types";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: gitEnv({
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
    }),
  });
}

let root: string;
let repo: Repo;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bb-shortcut-ws-"));
  // A bare "origin" with one commit on main, and a clone of it.
  const origin = join(root, "origin.git");
  git(root, "init", "--bare", "-b", "main", origin);
  const seed = join(root, "seed");
  git(root, "clone", origin, seed);
  writeFileSync(join(seed, "README.md"), "hi\n");
  git(seed, "add", ".");
  git(seed, "commit", "-m", "init");
  git(seed, "push", "origin", "main");
  git(seed, "push", "origin", "main:refs/heads/sc-2/pushed-branch");
  const repos = join(root, "repos");
  mkdirSync(repos);
  git(repos, "clone", origin, "frontend");
  // The remote names the GitLab project; insteadOf sends fetches to the bare repo.
  git(join(repos, "frontend"), "remote", "set-url", "origin", "git@gitlab.com:acme/platform/frontend.git");
  git(join(repos, "frontend"), "config", `url.${origin}.insteadOf`, "git@gitlab.com:acme/platform/frontend.git");
  repo = { remotePath: "acme/platform/frontend", name: "frontend", path: join(repos, "frontend") };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("gitEnv", () => {
  it("drops the variables a git hook sets, so commands follow cwd", () => {
    process.env.GIT_INDEX_FILE = ".git/index";
    try {
      const env = gitEnv();
      expect(env.GIT_INDEX_FILE).toBeUndefined();
      expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    } finally {
      delete process.env.GIT_INDEX_FILE;
    }
  });
});

describe("remotePathOf", () => {
  it("reads ssh and https remotes", () => {
    expect(remotePathOf("git@gitlab.com:acme/platform/backend.git")).toBe("acme/platform/backend");
    expect(remotePathOf("https://gitlab.com/acme/platform/backend.git")).toBe("acme/platform/backend");
    expect(remotePathOf("ssh://git@gitlab.com:2222/acme/infra/tools.git")).toBe("acme/infra/tools");
  });
});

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

describe("discoverRepos", () => {
  it("finds main checkouts by their origin remote", async () => {
    const found = await discoverRepos([join(root, "repos")]);
    expect(found).toEqual([
      expect.objectContaining({ name: "frontend", path: repo.path }),
    ]);
  });
});

describe("prepareWorktree", () => {
  it("creates the story branch from the default branch", async () => {
    const folder = storyFolder(join(root, "wt"), "sc-1/new-thing");
    const result = await prepareWorktree(repo, "sc-1/new-thing", folder);
    expect(result.outcome).toBe("created");
    expect(result.path).toBe(join(root, "wt", "sc-1-new-thing", "frontend"));
    expect(git(result.path, "branch", "--show-current").trim()).toBe("sc-1/new-thing");
    // The main checkout stays on main.
    expect(git(repo.path, "branch", "--show-current").trim()).toBe("main");
  });

  it("continues a branch already on origin", async () => {
    const folder = storyFolder(join(root, "wt"), "sc-2/pushed-branch");
    const result = await prepareWorktree(repo, "sc-2/pushed-branch", folder);
    expect(result.outcome).toBe("tracked");
    expect(git(result.path, "rev-parse", "--abbrev-ref", "@{upstream}").trim()).toBe("origin/sc-2/pushed-branch");
  });

  it("reuses a worktree made elsewhere and links it into the story folder", async () => {
    const elsewhere = join(root, "elsewhere");
    git(repo.path, "worktree", "add", "-b", "sc-3/by-hand", elsewhere);
    const folder = storyFolder(join(root, "wt"), "sc-3/by-hand");
    const result = await prepareWorktree(repo, "sc-3/by-hand", folder);
    expect(result).toMatchObject({ outcome: "reused", path: elsewhere });
    expect(lstatSync(join(folder, "frontend")).isSymbolicLink()).toBe(true);
  });

  it("is safe to run twice", async () => {
    const folder = storyFolder(join(root, "wt"), "sc-1/new-thing");
    await prepareWorktree(repo, "sc-1/new-thing", folder);
    const again = await prepareWorktree(repo, "sc-1/new-thing", folder);
    expect(again.outcome).toBe("reused");
  });

  it("refuses when the main checkout is on the story branch", async () => {
    git(repo.path, "switch", "-c", "sc-4/on-main");
    const folder = storyFolder(join(root, "wt"), "sc-4/on-main");
    await expect(prepareWorktree(repo, "sc-4/on-main", folder)).rejects.toThrow(/main checkout is on/);
    expect(existsSync(folder)).toBe(false);
  });

  it("refuses branch names that are not Shortcut's", async () => {
    const folder = storyFolder(join(root, "wt"), "sc-5/x");
    await expect(prepareWorktree(repo, "main; rm -rf /", folder)).rejects.toThrow(/unexpected branch/);
    await expect(prepareWorktree(repo, "sc-5/../../etc", folder)).rejects.toThrow();
  });
});

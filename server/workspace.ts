// Repositories and story worktrees.
//
// A story gets one folder under the worktree root, named after the branch
// Shortcut suggests, with one git worktree per repository the story touches:
//
//   <worktreeRoot>/sc-123-fix-the-thing/backend
//   <worktreeRoot>/sc-123-fix-the-thing/frontend
//
// Git runs through execFile with an argument array, never a shell, and the
// branch name is checked with `git check-ref-format` before any use.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import type { Repo } from "./types";

const GIT_TIMEOUT_MS = 120_000;

export class WorkspaceError extends Error {}

// Variables that pin git to one repository. A git hook exports them (bb
// itself may run under one), and they would send every command here to
// that repository instead of `cwd`.
const REPO_SCOPED_GIT_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_PREFIX",
  "GIT_NAMESPACE",
];

/** The environment for git: this process's, without repository-scoped variables. */
export function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", ...extra };
  for (const name of REPO_SCOPED_GIT_VARS) delete env[name];
  return env;
}

function git(args: string[], cwd: string, timeout = GIT_TIMEOUT_MS): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      args,
      { cwd, timeout, maxBuffer: 4 * 1024 * 1024, env: gitEnv() },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || error.message).trim().split("\n").slice(-3).join(" ");
          reject(new WorkspaceError(`git ${args[0]} failed in ${cwd}: ${detail}`));
          return;
        }
        resolvePromise(stdout);
      },
    );
  });
}

export function expandHome(path: string): string {
  const trimmed = path.trim();
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/")) return join(homedir(), trimmed.slice(2));
  return resolve(trimmed);
}

/** `git@gitlab.com:acme/platform/backend.git` → `acme/platform/backend`. */
export function remotePathOf(url: string): string | null {
  const match = url
    .trim()
    .match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]+@)?[^:/\s]+(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i);
  return match === null ? null : match[1];
}

/** Main checkouts (not linked worktrees) directly under each root. */
export async function discoverRepos(roots: string[]): Promise<Repo[]> {
  const repos: Repo[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const rootPath = expandHome(root);
    let entries: string[];
    try {
      entries = await readdir(rootPath);
    } catch {
      continue;
    }
    for (const entry of [".", ...entries.sort()]) {
      const path = entry === "." ? rootPath : join(rootPath, entry);
      if (seen.has(path)) continue;
      try {
        // A main checkout has a .git directory; a linked worktree has a file.
        if (!(await stat(join(path, ".git"))).isDirectory()) continue;
      } catch {
        continue;
      }
      // The configured URL, before any insteadOf rewriting: it names the project.
      const url = await git(["config", "--get", "remote.origin.url"], path, 10_000).catch(() => "");
      const remotePath = remotePathOf(url);
      if (remotePath === null) continue;
      seen.add(path);
      repos.push({ remotePath, name: basename(path), path });
    }
  }
  return repos;
}

/**
 * The repositories a story's labels name. `platform/frontend` matches the
 * repo whose remote path is or ends with it; wildcard labels match nothing.
 */
export function reposForLabels(labels: string[], repos: Repo[]): Repo[] {
  const matched: Repo[] = [];
  for (const label of labels) {
    const wanted = label.trim().toLowerCase();
    if (wanted.length === 0 || wanted.includes("*") || !wanted.includes("/")) continue;
    for (const repo of repos) {
      const path = repo.remotePath.toLowerCase();
      if ((path === wanted || path.endsWith(`/${wanted}`)) && !matched.includes(repo)) {
        matched.push(repo);
      }
    }
  }
  return matched;
}

export async function assertBranchName(branch: string, cwd: string): Promise<void> {
  if (!/^sc-\d+(\/[A-Za-z0-9._-]+)?$/.test(branch)) {
    throw new WorkspaceError(`Refusing an unexpected branch name: ${branch}`);
  }
  await git(["check-ref-format", "--branch", branch], cwd, 10_000);
}

/** The folder that holds a story's worktrees. */
export function storyFolder(worktreeRoot: string, branch: string): string {
  const name = branch.replace(/\//g, "-").replace(/[^A-Za-z0-9._-]/g, "");
  const root = expandHome(worktreeRoot);
  const folder = join(root, name);
  if (!folder.startsWith(root + sep)) throw new WorkspaceError("Bad story folder");
  return folder;
}

type WorktreeEntry = { path: string; branch: string | null };

async function worktrees(repoPath: string): Promise<WorktreeEntry[]> {
  const out = await git(["worktree", "list", "--porcelain"], repoPath, 15_000);
  const entries: WorktreeEntry[] = [];
  for (const block of out.split("\n\n")) {
    const path = block.match(/^worktree (.+)$/m)?.[1];
    if (path === undefined) continue;
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null;
    entries.push({ path, branch });
  }
  return entries;
}

async function refExists(repoPath: string, ref: string): Promise<boolean> {
  try {
    await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], repoPath, 10_000);
    return true;
  } catch {
    return false;
  }
}

async function defaultBranch(repoPath: string): Promise<string> {
  const head = await git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repoPath, 10_000)
    .then((out) => out.trim())
    .catch(() => "");
  if (head.startsWith("origin/")) return head.slice("origin/".length);
  return (await refExists(repoPath, "origin/main")) ? "main" : "master";
}

export type PreparedWorktree = {
  repo: Repo;
  path: string;
  /** created: new branch; tracked: continued the remote branch; reused: worktree existed. */
  outcome: "created" | "tracked" | "local" | "reused";
  base: string | null;
};

/**
 * Makes sure `repo` has a worktree on `branch` inside `folder`, reusing one
 * that already exists anywhere. Never touches the main checkout.
 */
export async function prepareWorktree(
  repo: Repo,
  branch: string,
  folder: string,
): Promise<PreparedWorktree> {
  await assertBranchName(branch, repo.path);
  const existing = (await worktrees(repo.path)).find((entry) => entry.branch === branch);
  if (existing !== undefined) {
    if (resolve(existing.path) === resolve(repo.path)) {
      throw new WorkspaceError(
        `${repo.name}: the main checkout is on ${branch}. Switch it back to its default branch, then try again.`,
      );
    }
    // A worktree made elsewhere (by hand, or by another tool) stays where it
    // is; a link puts it in the story folder next to the others.
    const link = join(folder, repo.name);
    if (resolve(existing.path) !== resolve(link) && !existsSync(link)) {
      await mkdir(folder, { recursive: true });
      await symlink(existing.path, link, "dir");
    }
    return { repo, path: existing.path, outcome: "reused", base: null };
  }
  const target = join(folder, repo.name);
  if (existsSync(target)) {
    throw new WorkspaceError(`${target} already exists and is not a worktree on ${branch}.`);
  }
  await mkdir(folder, { recursive: true });
  await git(["fetch", "--quiet", "--prune", "origin"], repo.path).catch(() => undefined);
  if (await refExists(repo.path, `refs/heads/${branch}`)) {
    await git(["worktree", "add", target, branch], repo.path);
    return { repo, path: target, outcome: "local", base: null };
  }
  if (await refExists(repo.path, `refs/remotes/origin/${branch}`)) {
    await git(["worktree", "add", "--track", "-b", branch, target, `origin/${branch}`], repo.path);
    return { repo, path: target, outcome: "tracked", base: `origin/${branch}` };
  }
  const base = `origin/${await defaultBranch(repo.path)}`;
  await git(["worktree", "add", "--no-track", "-b", branch, target, base], repo.path);
  return { repo, path: target, outcome: "created", base };
}

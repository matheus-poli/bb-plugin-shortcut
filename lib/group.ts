// What Implement needs to know about one story or several, for the server and the app.
import type { Repo } from "../server/types";

/** One agent carries every story of a group in its context: more than this and it forgets the first. */
export const MAX_STORIES = 10;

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

/** The picked repositories a story touches: those its labels name, or all of them. */
export function reposForStory(labels: string[], picked: Repo[]): Repo[] {
  const named = reposForLabels(labels, picked);
  return named.length > 0 ? named : picked;
}

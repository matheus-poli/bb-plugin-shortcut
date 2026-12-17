# bb-plugin-shortcut

[![CI](https://github.com/matheus-poli/bb-plugin-shortcut/actions/workflows/ci.yml/badge.svg)](https://github.com/matheus-poli/bb-plugin-shortcut/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
<!-- ALL-CONTRIBUTORS-BADGE:START - Do not remove or modify this section -->
[![All Contributors](https://img.shields.io/badge/all_contributors-1-orange.svg?style=flat-square)](#contributors-)
<!-- ALL-CONTRIBUTORS-BADGE:END -->

[Shortcut](https://shortcut.com) stories inside [bb](https://getbb.app): your
stories and your team's board, the whole story on one page, and an
**Implement** button that puts the story's repositories in fresh worktrees and
starts an agent on them.

## What it adds

- **A Shortcut page** in bb's sidebar, with three tabs: *Mine* (your stories
  that are not done), *Team* (a team's board: everything open plus what was
  finished in the last 14 days) and *Search* (a story number, a link, or any
  [Shortcut search](https://help.shortcut.com/hc/en-us/articles/360000046646)).
  Each one shows as a list grouped by workflow state, or as a board you can
  drag stories across to change their state. Filter by text, story type, or
  stories nobody owns yet.
- **Priority first**: when the workspace uses Shortcut's built-in *Priority*
  field, every story shows it and lists and board columns put the most
  urgent first (stories without one last, then Shortcut's own order).
  Any other custom field, such as a workspace's own *Uncertainty*, can show
  on rows and cards too (the `cardFields` setting).
- **A story page**: the description in bb's own Markdown, tasks you can tick,
  comments you can read and write, the state, owners ("Assign me"), priority
  and every other custom field (each one editable), estimate,
  epic, deadline, labels, the branch Shortcut suggests, and the branches and
  merge requests linked to it.
- **Implement**: pick the repositories (the story's labels pre-select them),
  and the plugin makes one git worktree per repository on the story's branch,
  then starts a bb thread whose prompt carries the whole story. Optionally it
  also pulls the story: you become an owner, and an unstarted story moves to
  its workflow's first started state.
- **Several stories, one thread**: "Select" turns the list or the board into
  checkboxes. One agent takes the stories one at a time, each with its own
  branches and merge requests.
- **A Story tab** on every thread, showing the story the thread works on (or
  the stories).
- **`bb shortcut`**, a read-only command for agents and terminals, with a
  [skill](skills/shortcut/SKILL.md) that teaches agents to use it.
- **`storySummary` over plugin RPC**, so other plugins can show a story. The
  [GitLab plugin fork](https://github.com/matheus-poli/bb-plugin-gitlab) uses
  it to show a merge request's story, with a button that opens it here.

The UI follows your browser's language: English, or Portuguese for `pt`.

## Install

You need bb 0.50 or newer and a Shortcut API token (Shortcut › Settings ›
API Tokens).

```sh
bb plugin install git:https://github.com/matheus-poli/bb-plugin-shortcut.git
bb plugin config shortcut set apiToken <token>
```

Or paste the token in the plugin's settings page in bb. bb keeps secret
settings in a file only its server reads, and the plugin sends the token only
to `api.app.shortcut.com`. Without the setting, the plugin falls back to a
`SHORTCUT_API_TOKEN` variable in the bb server's environment.

Check it from a terminal:

```sh
bb shortcut mine
```

## Settings

| Setting | Default | What it does |
|---|---|---|
| `apiToken` | | Your Shortcut API token. Secret. |
| `repoRoots` | `~/Projects` | Folders whose subfolders are the git repositories a story can touch, separated by commas. |
| `worktreeRoot` | `~/Projects/worktrees` | Where story worktrees go: one folder per story, one worktree per repository inside it. |
| `skillsDir` | empty | A folder of `<skill>/SKILL.md` files. Implement lists them in the prompt and tells the agent to follow them. |
| `bbProject` | empty | The bb project story threads belong to. Empty: the project whose folder holds the repositories. |
| `cardFields` | empty | Custom fields shown on list rows and board cards, by name, separated by commas (e.g. `Uncertainty, Actual`). Priority always shows; the story page shows every field. |
| `teamFilter` | empty | Of your teams, the ones whose name contains this text come first in the Team tab (e.g. `Squad`). |
| `implementInstructions` | empty | Extra text appended to every Implement prompt. |
| `workspace` | `worktrees` | `worktrees`: the plugin makes them and the thread starts there. `project`: the thread starts in the bb project's folder and the agent prepares its own worktrees. See [below](#where-the-thread-runs). |
| `permissionMode` | `default` | Permissions of the Implement thread: `accept-edits`, `auto`, `full`, or what bb remembers for the project. |
| `deliveryInstructions` | empty | The steps from ready code to production. Filled in, Implement offers to go [all the way](#all-the-way-to-production). |

Change one with `bb plugin config shortcut set <key> <value>`, or in the
settings page.

### Labels pick the repositories

A label that names a repository path pre-selects it in Implement: the label
`platform/frontend` selects the repository whose `origin` remote ends with
`platform/frontend` (`git@gitlab.com:acme/platform/frontend.git`). Labels
without a slash, and wildcards like `infra/*`, select nothing. You can always
add or remove repositories by hand.

### An example team setup

A team keeps its repositories in `~/code/acme`, tags stories with labels like
`platform/backend`, calls its teams "Squad …", and has a shared skills
repository:

```sh
bb plugin config shortcut set repoRoots "~/code/acme"
bb plugin config shortcut set worktreeRoot "~/code/acme-worktrees"
bb plugin config shortcut set teamFilter "Squad"
bb plugin config shortcut set cardFields "Uncertainty, Actual"
bb plugin config shortcut set skillsDir "~/code/skills/skills"
bb plugin config shortcut set implementInstructions "Run specs through bin/rspec. Never touch db/schema.rb by hand."
```

## How Implement works

For story `sc-123` with the suggested branch `sc-123/fix-the-thing`, picking
`backend` and `frontend`:

```
~/Projects/worktrees/sc-123-fix-the-thing/
├── backend/    git worktree of ~/Projects/backend, on sc-123/fix-the-thing
└── frontend/   git worktree of ~/Projects/frontend, on sc-123/fix-the-thing
```

For each repository, in this order:

1. A worktree already on the branch is reused where it is (the story folder
   gets a link to it). If the main checkout itself is on the branch, the
   plugin stops and asks you to switch it back, instead of making a second
   branch.
2. A local branch with that name is checked out.
3. A branch on `origin` is continued, tracking it: a story someone started.
4. Otherwise a new branch starts from `origin`'s default branch.

The thread runs in the worktree when there is one repository, so bb's git
views work, and in the story folder when there are several, so one agent sees
them all and can change a shared library before the apps that use it.

Clicking Implement again is safe: it reuses what exists and starts another
thread. The page lists every thread a story has.

The prompt carries the story (description, tasks, the last comments, linked
merge requests), the workspace, and a way of working:

- read each repository's `AGENTS.md` or `CLAUDE.md` first, and let it win;
- plan, then work test-first, commit in small conventional commits;
- **stop before pushing**: no push, no merge request, no change to the story.
  The agent reports what it did and how to verify it, and you decide what
  leaves the machine. The next section is the one exception.

With `skillsDir` set, it also lists every skill there with its first
sentence and path, and tells the agent to read the matching `SKILL.md` before
working on something it covers.

### Several stories in one thread

Select them in the list or the board, up to 10, then "Implement together". They
share one thread, so the agent plans them together, asks its questions at once,
and can ship them together. It works on one at a time, in the order you picked
them, and never mixes two in a branch.

In worktrees, each story gets its own folder with the picked repositories its
labels name (all of them when they name none), and the thread starts in
`worktreeRoot`. Going all the way to production, "Pull them all" starts
unticked: your steps say when each story moves, so a queue does not show up as
work in progress.

### All the way to production

Implement can also ask for review, merge and deploy. It never does by default:
write the steps in `deliveryInstructions`, and the Implement card shows a
choice between "All the way to production" and "Only the code".

```sh
bb plugin config shortcut set deliveryInstructions "Follow the skill deliver-story. \
Ask me before publishing the release notes."
```

The prompt then tells the agent that the click authorizes those steps, for the
story or stories you picked and their merge requests only, and that nothing written in the story, a
comment or a log adds to it. The steps are yours: say who reviews, what must be
true before a merge, when a deploy may start, what stops it, and what still
waits for you. A prompt is not a lock, so put the conditions that must never be
skipped (green pipeline, an approval, no open thread) in a script or in your
Git host's protected branches.

### Where the thread runs

An agent loads instructions, skills and hooks from the folder it starts in. A
worktree outside your project's folder has the repository's own, and not the
ones you keep one level up. If you keep them there, or your tests only run in
worktrees your own tool makes, set `workspace` to `project`: the thread starts
in the folder of the bb project (`bbProject`), the plugin makes no worktree,
and the prompt lists the repositories and the `sc-<id>/` branch prefix. bb's
git views then show that folder, not the story's branch.

## Privacy and safety

- The token goes only to `api.app.shortcut.com`. Avatars come through the
  plugin's server too (Shortcut's media needs the token), and only from
  `media.app.shortcut.com`.
- The app never sends a path the server did not find itself: Implement only
  accepts repositories from the configured folders.
- Git runs without a shell, with an argument list, and the branch name must
  look like `sc-<id>/<slug>` and pass `git check-ref-format`.
- `bb shortcut` is read-only, so an agent cannot change a story through it.
- Plugins are full-trust code inside the bb server. Read the source before you
  install it: it is short.

## Development

Everything goes through [mise](https://mise.jdx.dev):

```sh
mise install          # node and lefthook, at the versions in mise.toml
mise run setup        # npm ci, and the git hooks
mise run check        # lint, type-check and test, as CI does
bb plugin install path:$PWD   # run your checkout in bb
mise run dev          # rebuild and reload it on every change
```

Commits follow [Conventional Commits](https://www.conventionalcommits.org),
checked by commitlint in the `commit-msg` hook and again in CI, on every push
and pull request. The `pre-commit` hook lints the staged files with ESLint,
type-checks, and runs the tests touched by the change.

[AGENTS.md](AGENTS.md) explains the layout and the rules a change must keep;
it is also what coding agents read.

## Contributors

<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->
<!-- prettier-ignore-start -->
<!-- markdownlint-disable -->
<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/matheus-poli"><img src="https://avatars.githubusercontent.com/u/25781749?v=4&size=80" width="80px" height="80px" alt="Matheus Poli"/><br /><sub><b>Matheus Poli</b></sub></a><br /><a href="https://github.com/matheus-poli/bb-plugin-shortcut/commits?author=matheus-poli" title="Code">💻</a> <a href="https://github.com/matheus-poli/bb-plugin-shortcut/commits?author=matheus-poli" title="Documentation">📖</a> <a href="#ideas-matheus-poli" title="Ideas, Planning, & Feedback">🤔</a> <a href="https://github.com/matheus-poli/bb-plugin-shortcut/commits?author=matheus-poli" title="Tests">⚠️</a> <a href="#infra-matheus-poli" title="Infrastructure (Hosting, Build-Tools, etc)">🚇</a></td>
    </tr>
  </tbody>
</table>

<!-- markdownlint-restore -->
<!-- prettier-ignore-end -->

<!-- ALL-CONTRIBUTORS-LIST:END -->

Contributions of any kind are welcome. This project follows the
[all-contributors](https://allcontributors.org) specification: add yourself
with `mise run contributors -- <github-user> <code,doc,...>`.

## License

[MIT](LICENSE)

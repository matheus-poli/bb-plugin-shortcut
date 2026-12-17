Your Shortcut stories and your team's board inside bb, and an agent that
implements a story in its own worktrees.

## What you get

- A **Shortcut** page in the sidebar: your stories, a team's board (drag
  cards to change state), and Shortcut search, as a list or a board.
- Stories ordered by Shortcut's **Priority** field, most urgent first, when
  your workspace uses it.
- A **story page** with the description, tasks, comments, state, owners,
  priority and other custom fields, epic, labels, and the linked branches and merge requests.
- An **Implement** button: one git worktree per repository on the branch
  Shortcut suggests, and a bb thread that starts with the whole story. The
  story's labels pre-select the repositories. Write your steps for review,
  merge and deploy in the settings, and it can go all the way to production.
  Select several stories to give them to one thread.
- A **Story** tab on threads, and a read-only `bb shortcut` command for
  agents.

## How it works

The plugin calls the Shortcut API with your API token, which stays on the bb
server and goes only to Shortcut. Worktrees are made with git on the machine
where your repositories live; the main checkouts are never switched.

## For agents

The bundled skill teaches agents to read a story with `bb shortcut story
<id>`. The command cannot change a story, and Implement tells the agent to
stop before pushing or opening a merge request, unless you chose to go all the
way to production.

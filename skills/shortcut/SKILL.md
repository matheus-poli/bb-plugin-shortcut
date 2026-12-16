---
name: shortcut
description: Read Shortcut stories from a bb thread with the `bb shortcut` command: one story with its tasks, comments and linked merge requests, your open stories, a team's board, or a Shortcut search. Use when a task names a story (sc-123, a story number, or an app.shortcut.com link), or when you need the context of the story a branch belongs to.
---

# Shortcut stories

The Shortcut plugin gives agents a read-only `bb shortcut` command. It uses the
API token the person set in the plugin, so it needs no token of its own.

| Command | What it prints |
|---|---|
| `bb shortcut story <id>` | One story: state, custom fields (priority and the workspace's own), owners, labels, the suggested branch, description, tasks, linked branches and merge requests, the last comments. Takes `123`, `sc-123` or a story URL. |
| `bb shortcut mine` | The person's stories that are not done, most urgent priority first. |
| `bb shortcut team [<name>]` | A team's open stories. Without a name, the person's first team (their squad, when the plugin's team filter is set). |
| `bb shortcut search <query>` | Shortcut search syntax, e.g. `label:"platform/frontend" !is:done`. |

Add `--json` to any of them for the full fields.

## When you are on a story branch

Branches made by the plugin's Implement button are named after the story
(`sc-123/some-title`). Read the story before you start:

```sh
bb shortcut story "$(git branch --show-current | grep -o 'sc-[0-9]*')"
```

## What not to do

The command never changes a story. Moving it, taking ownership, commenting and
ticking tasks happen in the Shortcut page in bb, by the person. Do not ask for
a way around that: anything that leaves the machine is the person's decision.
When the person sent the story all the way to production, the prompt says so and
its steps say which tool moves the story.

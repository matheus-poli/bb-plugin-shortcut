# AGENTS.md

A [bb](https://getbb.app) plugin that brings Shortcut stories into bb and
starts an agent on a story in fresh worktrees. Plugin id: `shortcut`. The
[README](README.md) says what it does for a person; this file says how it is
built and what a change must keep.

## Commands

Tooling comes from mise (`mise.toml`): never install node or lefthook another
way.

| Command | What it does |
|---|---|
| `mise install` | node and lefthook at the pinned versions |
| `mise run setup` | `npm ci` and `lefthook install` |
| `mise run lint` | ESLint; warnings fail too |
| `mise run typecheck` | `tsc --noEmit` over the server, the app and the tests |
| `mise run test` | vitest |
| `mise run check` | lint, typecheck and test, as CI runs them |
| `mise run build` | `bb plugin build .` into `dist/` (needs bb) |
| `mise run dev` | `bb plugin dev .`: rebuild and reload the installed plugin |

To run a checkout in bb: `bb plugin install path:$PWD`, then
`bb plugin reload shortcut` after `mise run build` (or keep `mise run dev`
running). Read the server log with `bb plugin logs shortcut`.

## Layout

| Path | What lives there |
|---|---|
| `server.ts` | The plugin factory: settings, caches, the RPC handlers, Implement, the `bb shortcut` CLI. |
| `server/shortcut-api.ts` | Shortcut REST v3 client. Narrows every response to `server/types.ts`. |
| `server/types.ts` | zod schemas and types shared by the server, the contract and the app. |
| `server/contract.ts` | The RPC contract: what the app and other plugins may call. |
| `server/workspace.ts` | Repository discovery, label matching, story worktrees (git through `execFile`). |
| `server/prompt.ts` | The Implement prompt and the skills index. |
| `server/story-ref.ts` | `sc-123`, ids and story URLs in free text. |
| `app.tsx` | The Shortcut page (lists, board, story detail) and the thread's Story tab. |
| `lib/group.ts` | Which repositories a story's labels name, and how many stories one thread takes. |
| `lib/i18n.ts` | UI text: English keys, Portuguese translations. |
| `lib/icons.tsx` | The plugin's own SVG icons. |
| `components/ui/` | Vendored shadcn components from the bb registry. Edit freely. |
| `skills/shortcut/SKILL.md` | What agents learn about `bb shortcut`. |

Tests sit next to the code they test (`*.test.ts`).

## Rules a change must keep

- **The token stays on the server.** Only `server/shortcut-api.ts` sends it,
  and only to `api.app.shortcut.com` (avatars: `media.app.shortcut.com`).
  Nothing that reaches the app carries it.
- **Paths from the app are not trusted.** `implement` accepts only
  repositories `discoverRepos` found; never build a path from RPC input.
- **Git runs without a shell.** `execFile` with an argument array, and the
  branch passes `assertBranchName` (an `sc-<id>/<slug>` shape plus
  `git check-ref-format`) before it reaches git.
- **The main checkout is never switched.** Worktrees only.
- **Implement stops before anything leaves the machine, unless the person
  chose otherwise.** The prompt forbids pushing, opening merge requests and
  changing the story. The only exception is the "All the way to production"
  choice, which exists only when the person wrote `deliveryInstructions`, and
  authorizes those steps for the stories they picked. The plugin ships no steps of its
  own. Pulling a story (owner and state) happens on the server, after the thread
  exists, and only when the person ticks the box.
- **`bb shortcut` is read-only.** Agents must not be able to change a story
  through it.
- **Every UI string goes through `t()`**, with its Portuguese text in
  `lib/i18n.ts`. A test checks that translations keep their `{placeholders}`.
- **Icons come from `lib/icons.tsx`.** bb's `experimental_Icon` only knows
  the names bb itself uses, and an unknown name silently renders a fallback.
- **Wire types change in `server/types.ts` and the contract together**; the
  app imports types only (`import type`) from the server.

## Lint

ESLint (`eslint.config.js`): the recommended JavaScript and typescript-eslint
rules, plus React's hooks rules for `.tsx`. The `pre-commit` hook lints the
staged files and CI lints everything; a warning fails both. Vendored code
(`components/ui/`, `hooks/`) is not linted. Fix the cause rather than
disabling a rule; the hooks rules in particular point at real re-render bugs
(reset state while rendering when a key changes, not in an effect).

## Testing

- `server/workspace.test.ts` builds a bare origin and a clone in a temp folder
  and exercises every worktree outcome. Add a case there for any new git
  behavior.
- `server/shortcut-api.test.ts` stubs `fetch`; add the raw Shortcut payload a
  new field comes from.
- The UI has no automated tests. Check a UI change in bb itself: the
  Shortcut page, a story page, the board (drag a card), and a thread's Story
  tab.

## Commits

Conventional Commits, checked by commitlint (`commit-msg` hook, and CI on
every push and pull request): `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`,
`build:`. Subject in the imperative, lowercase after the type. Keep commits
small and self-contained. New contributors go into `.all-contributorsrc` with
`mise run contributors -- <github-user> <types>`.

## References

- bb Plugin Guide: https://getbb.app/plugin-guide
- Shortcut REST API v3: https://developer.shortcut.com/api/rest/v3
- Shortcut search operators: https://help.shortcut.com/hc/en-us/articles/360000046646

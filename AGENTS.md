# Agent instructions

orca-otel-exporter is an Orca plugin that exports Orca's workspace and agent lifecycle as OpenTelemetry over OTLP/HTTP. CONTRIBUTING.md is the full guide for people; this file holds what an agent needs on top of it.

## Commands

- Install: `npm ci`
- Type-check: `orca plugin types . && npx tsc -p .` (Orca transpiles without type-checking, so only `tsc` catches type errors)
- Unit tests: `orca plugin test .` runs every `*.test.ts`; there is no filter for one file. `e2e/` is skipped.
- End-to-end: `npm run e2e` (needs Docker; Testcontainers starts a Collector and Prometheus)
- Manifest and panel: `orca plugin validate .` and `orca plugin check .`
- Where Orca installs its CLI as `orca-ide` (CI, Nix), use `orca-ide plugin ...` instead of `orca plugin ...`.

## How the code must be written

- Orca loads plugin files as they are, without a bundler. Files under `src/` other than tests import only `node:` modules, Orca's own (`orca`, `orca/worker`) and each other. Only `*.test.ts` files may import npm packages; a helper that needs one gets it passed in (see `e2e/stack.ts`).
- Every metric, log event, span, attribute and attribute value comes from the catalog in `src/signals.ts`. Never write a signal name as a string literal in the code. Use the `add-signal` skill to add or change one.
- The plugin exports metadata only: names, states, outcomes, durations and counts. Never prompts, terminal output, terminal titles, or tool input and output.
- Project, workspace and branch names go through the privacy settings in `src/privacy.ts`, which can hash or drop them. A new attribute that carries such a name must too.

## Decisions to keep

- Scope is Orca. What happens inside an agent (tool calls, tokens, cost) belongs to the agent's own telemetry; the two join on `session.id`.
- An alert rule in `examples/alerts.yaml` never duplicates a notification Orca already shows, such as an agent waiting for input.
- The README stays short and links to `docs/` for depth. It links files by full GitHub URL, because it also ships in the release zip. It has no badges.
- The signal contract is frozen as described in `docs/signals.md#stability`, and 1.0 waits until it has proven stable. Before 1.0, a rename or removal is a breaking change: title it `feat!:` and list old and new names in a `BREAKING CHANGE:` footer. A squash merge keeps the footer only when the pull request body carries it in a `BEGIN_COMMIT_OVERRIDE` block.
- Release-please owns `CHANGELOG.md`, `.release-please-manifest.json` and the version fields. Never edit them by hand.
- Images in `media/` show made-up data only. Never put real workspace names, branches or costs in them.

## Pull requests

- One concern per pull request, titled as a Conventional Commit (`type(scope): summary`, lowercase summary). The title becomes the squash commit and drives the release.
- Fill in every section of `.github/pull_request_template.md`.
- Pull requests from forks must close an open issue.

## Skills

In `.agents/skills/`, linked from `.claude/skills/` for Claude Code. A new skill goes in `.agents/skills/` with a link in `.claude/skills/`.


- `add-signal`: add, rename or remove a metric, event, span or attribute.
- `check-stack`: after changing anything in `examples/`, run the Compose stack and check that every dashboard panel gets data.
- `render-screenshots`: after a dashboard change, render the listing screenshots in `media/` again.

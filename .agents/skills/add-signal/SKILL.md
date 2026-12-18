---
name: add-signal
description: Add, rename or remove a metric, log event, span, attribute or attribute value that the plugin exports. Use whenever a change touches src/signals.ts, docs/signals.md, or what the tracker, focus or worker code sends, including new histogram buckets or units.
---

# Add or change a signal

The catalog in `src/signals.ts` is the signal contract. `docs/signals.md` documents it, and `src/signals.test.ts` fails when the two disagree, when the worker sends anything the catalog does not list, or when a listed attribute is never sent. Change all three together.

## Steps

1. **Name it** after the OpenTelemetry conventions the catalog already follows: the `orca.` namespace, dots between words, a UCUM unit (`s`, `{agent}`, `{task}`), and existing attributes where they fit (`orca.project`, `orca.agent.name`, `orca.agent.state`). Read `docs/signals.md` before inventing a name.
2. **Catalog**: add the entry to `METRICS`, `EVENTS` or `SPANS` in `src/signals.ts`, and its fixed values to `VALUES` when an attribute has a closed set. Histograms take `bounds`, in the metric's unit.
3. **Code**: send it with the catalog's name (`metric(METRICS.x, points)`, `EVENTS.x.name`, `SPANS.x.name`), never a string literal. An attribute that carries a project, workspace or branch name goes through the privacy settings (`src/privacy.ts`), as `workspaceAttributes` in `src/tracker.ts` does.
4. **Docs**: add the row to the right table in `docs/signals.md` (name, type, unit, attributes, description). For a histogram, update the sentence listing the buckets. For a closed set, the Attribute values table.
5. **Tests**: unit tests next to the code (`src/tracker.test.ts`, `src/focus.test.ts`). The worker scenario in `src/signals.test.ts` must send the new signal and every attribute it lists, or the test fails. Then run `orca plugin test .` and `npx tsc -p .`.
6. **End to end**: `npm run e2e` checks that every catalog metric reaches Prometheus under the name its OTLP receiver gives it. It needs Docker.
7. **Where people see it**: a dashboard panel or alert in `examples/` when the signal answers a question users ask (then run the `check-stack` skill), a README example only if it is among the most useful queries, and the fake data in `media/src/demo-data/generate.ts` so the screenshots show it.

## Renames and removals

Follow `docs/signals.md#stability`. Before 1.0 a rename or removal is breaking:

- Title the pull request `feat!: ...`.
- Put a `BREAKING CHANGE:` footer listing each old and new name in the pull request body, inside a `BEGIN_COMMIT_OVERRIDE` / `END_COMMIT_OVERRIDE` block. The squash merge drops footers otherwise, and release-please reads the override.
- Update every query that used the old name: `examples/grafana-dashboard.json`, `examples/alerts.yaml` and its tests, the README, `docs/`.

After 1.0, send the old name alongside the new one for at least one minor release, and mark it deprecated in `docs/signals.md`.

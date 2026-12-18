# Contributing

OTel Exporter is a community plugin for Orca. Thanks for helping. Bug reports, new signals and fixes are welcome; so are notes on how you use the plugin with your own monitoring stack.

## Issues

Open issues from the **Bug** or **Feature** template; blank issues are disabled. Report security problems privately, as [SECURITY.md](SECURITY.md) describes. Problems with Orca itself or its plugin API belong to [Orca's issue tracker](https://github.com/stablyai/orca/issues).

## Pull requests

The repository is trunk-based: `main` is always releasable, and every change reaches it through a short-lived branch and a squash-merged pull request.

1. Open an issue first and wait for a go-ahead. A pull request from a fork must close an open issue (`Closes #123` in its body), even for a typo.
2. Target `main`, and keep each pull request to one concern. A larger change can be a stack of pull requests, each on the one below it.
3. Title it as a [Conventional Commit](https://www.conventionalcommits.org): `type(scope): summary`, summary in lowercase, such as `fix: ...`, `feat(tracker): ...` or `docs: ...`. It becomes the squash commit on `main`, and the releases are made from these titles: `fix` makes a patch release, `feat` a minor one, and a `!` after the type (`feat!: ...`) a breaking one, which stays a minor release before 1.0.
4. Fill in every section of the pull request template.
5. Check locally what CI checks:

   ```sh
   npm ci
   orca plugin validate .
   orca plugin types . && npx tsc -p .
   orca plugin test .
   ```

   To try a change in Orca, `orca plugin dev watch .` loads the folder and streams its logs; Orca asks you to approve it first. Say in **Testing** whether you ran it against a collector.

Keep the plugin's promise: it exports metadata only. A change that would send prompt text, terminal titles or output, or tool input or output will not be merged.

CI checks all of the above, and `main` only accepts squash merges of pull requests whose checks pass. Workflows from first-time and external contributors run only after a maintainer approves them.

## Signals

`src/signals.ts` lists every metric, log event, span, attribute and attribute value the plugin sends, and the code takes metric, event and span names from it. `docs/signals.md` documents the same list in its tables. `src/signals.test.ts` fails when the two disagree, and when the worker sends a name, attribute or value the catalog does not list. To add or change a signal, change the catalog, the code and the document together. Follow the stability rules in [docs/signals.md](docs/signals.md#stability): after 1.0, a rename sends the old name too for at least one minor release, and a removal waits for a major one. Before 1.0, mark a rename as breaking (`feat!:`) and list the old and new names in a `BREAKING CHANGE:` footer.

## End-to-end test

`npm run e2e` runs the tests with the end-to-end ones in `e2e/` turned on (`OTEL_E2E=1`). They need Docker: [Testcontainers](https://node.testcontainers.org) starts Prometheus and an OpenTelemetry Collector on random ports, on a network of their own, and removes them afterwards. `e2e/signals.test.ts` drives the worker through a task and a workspace switch, then checks that every metric in the catalog, `src/signals.ts`, reaches Prometheus under the name its OTLP receiver gives it, with the labels the example dashboard uses, and that logs and spans reach the Collector. `e2e/alerts.test.ts` runs the unit tests of the example alert rules with `promtool test rules`. CI runs both on every pull request.

The tests read their Collector and Prometheus images from `examples/compose/compose.yaml`, so Dependabot's bumps of the compose file are tested as they come. Orca loads plugin files without a bundler and lets only test files import packages, so the test files import `testcontainers` and hand it to `e2e/stack.ts`. The Collector keeps its log and trace files inside its container; the test reads them with `docker cp`, which works with any Docker host. `npm run e2e` pins Testcontainers' cleanup container (Ryuk) by digest in `RYUK_CONTAINER_IMAGE`; bump it with `testcontainers`.

`.npmrc` turns off dependency install scripts: none of the dependencies needs one (Testcontainers' optional native SSH helpers fall back to JavaScript).

## The example stack

`examples/compose` starts the Collector (with `examples/collector.yaml`), Prometheus (with `examples/alerts.yaml`), Loki, Tempo and Grafana (with `examples/grafana-dashboard.json`). After changing any of them, run it as a separate compose project on spare ports, so a stack you already run keeps its containers and data, and check the dashboard fills:

```sh
OTLP_PORT=14318 PROMETHEUS_PORT=19090 GRAFANA_PORT=13000 docker compose -p orca-otel-dev -f examples/compose/compose.yaml up -d
docker compose -p orca-otel-dev -f examples/compose/compose.yaml down -v   # afterwards
```

Change an alert rule together with its tests in `examples/alerts.test.yaml`; `npm run e2e` runs them with `promtool test rules`.

## Publishing the dashboard on grafana.com

The example dashboard picks its data sources through variables, so it uploads to [grafana.com/dashboards](https://grafana.com/grafana/dashboards/) as it is. A maintainer with a grafana.com account uploads `examples/grafana-dashboard.json` (**My Account, Dashboards, Upload**), with the four `media/screenshot-*.webp` as its screenshots and the opening of the README as its description, and adds a new revision after each release that changes the dashboard.

## Releases

Releases are automated with [release-please](https://github.com/googleapis/release-please). After each merge to `main`, it keeps a release pull request up to date: the next version, from the Conventional Commit titles since the last release, in `package.json`, `orca-plugin.json`, `src/worker.ts`, the README's install command and `CHANGELOG.md`. Merging that pull request tags the release, and the release workflow attaches the plugin's files as a zip with its SHA-256 and a build provenance attestation before publishing it. Published releases are immutable.

release-please acts as a GitHub App, because GitHub runs no workflows on pull requests opened with a workflow's own token, so the release pull request's required checks would never pass. To set it up on a fork:

1. Create a GitHub App (**Settings → Developer settings → GitHub Apps → New GitHub App**) with any name and homepage, **Webhook** off, and **Contents** and **Pull requests** set to **Read and write** under **Repository permissions**. An App you already use for the same purpose works too.
2. Note its **Client ID**, **Generate a private key**, and **Install App** on the repository.
3. Store both in a `release` environment, then delete the `.pem` file:

   ```sh
   gh variable set RELEASE_APP_CLIENT_ID --env release --body <client-id>
   gh secret set RELEASE_APP_PRIVATE_KEY --env release < <file>.pem
   ```

## The example dashboard

`examples/grafana-dashboard.json` is plain Grafana JSON: edit it in Grafana, export it with **Export, Export as JSON** and keep the data source variables (`${prometheus}`, `${loki}`, `${tempo}`) instead of fixed data source ids. Render its screenshots again when its look changes (see Listing images).

## Listing images

The icon, cover and social card in `media/` are rendered from the sources in `media/src/`: plain HTML for the cover and the social card, and an SVG for the icon. The social card (`media/social.jpg`, 1200x630) is the repository's social preview, uploaded under Settings, General. To change one, edit its source and render them all again:

```sh
nix shell nixpkgs#librsvg nixpkgs#imagemagick -c scripts/render-media.sh
```

The script needs [agent-browser](https://github.com/vercel-labs/agent-browser) and network access for the fonts.

The dashboard screenshots (`media/screenshot-*.webp`) are the example dashboard itself, filled with fake data. `media/src/demo-data/generate.ts` makes up three days of a developer's agents across four projects, ending now: metrics in OpenMetrics, backfilled into Prometheus with `promtool`, and recent logs and spans as OTLP JSON for the Collector. It picks a time zone where it is mid-afternoon, so the "Now" row shows a busy moment whatever the time you run it. `scripts/render-dashboard.sh` starts the Compose stack as its own project on other ports, loads the data, takes the screenshots in Grafana and removes the stack:

```sh
nix shell nixpkgs#imagemagick -c scripts/render-dashboard.sh
```

It needs Docker, Node 22.18 or later and agent-browser, and takes about two minutes. Tempo gets its own config there (`media/src/demo-data/tempo.yaml`), because by default it refuses spans older than a few minutes and searches only recent ones.

The numbers in all these images are made up, and their footers or alt text say so. Keep them that way: never put real workspace names, branches or costs in them. Orca's directory limits apply: the icon square, at least 128 px and at most 256 KB; the cover 1600x1000, at most 1 MB; each screenshot at least 1280x800 in 16:10, at most 1.5 MB; every alt text at most 160 characters.

## The README and docs

The README follows a "progressive" order: what the plugin does and why it matters, the facts, a short example, getting started, then links to `docs/` for each topic in depth (backends, Grafana Cloud, configuration, privacy, signals). Keep the README short and move detail to the doc it belongs in. The README links to files by full GitHub URL, because it also ships inside the release zip, where relative links break; docs link to each other relatively. Its table of contents lists its `##` headings: add, rename or remove a heading there too.

## Develop

```sh
npm ci
orca plugin types .          # writes Orca's typings into .orca/types
npx tsc -p .                 # Orca transpiles without type-checking
orca plugin test .           # runs the tests with orca/testing; e2e/ is skipped
npm run e2e                  # the same, plus e2e/ against a real Collector and Prometheus (Docker)
orca plugin dev watch .      # loads the folder into Orca, streams its logs; needs approval
```

## Property tests

`src/properties.test.ts` checks rules that must hold for any input, with [fast-check](https://fast-check.dev): globs always compile and `*` never crosses a folder, hashed names keep their form, headers and resource attributes survive their encodings, attribute values keep their type in OTLP JSON, the status bar tooltip stays within Orca's limit, outages notify at most hourly, and focus time never exceeds the time that passed. When a rule breaks, fast-check prints the smallest input that breaks it. The seed is fixed so CI runs the same cases every time; explore others with `FC_SEED=<number> orca plugin test .`. These tests are also what OpenSSF Scorecard counts as fuzzing.

## Security checks

`.github/workflows/codeql.yml` runs CodeQL on the TypeScript and on the workflows, on every pull request and weekly; its alerts are under Security, Code scanning. `.github/workflows/scorecard.yml` runs the OpenSSF Scorecard on main and weekly, uploads its results to code scanning and publishes them to scorecard.dev. Scorecard's action is not GitHub's own, so `scripts/github-settings.sh` adds it to the actions the repository allows; every action stays pinned to a full commit SHA.

## Coding agents

`AGENTS.md` holds the rules above in short form for coding agents, and `CLAUDE.md` imports it for Claude Code. `.agents/skills/` has step-by-step skills for adding a signal, checking the example stack and rendering the screenshots, in the [Agent Skills](https://agentskills.io) format that Codex and other agents read; `.claude/skills/` links to each of them for Claude Code, which reads only that folder. Add a new skill in `.agents/skills/` and link it the same way (`ln -s ../../.agents/skills/<name> .claude/skills/<name>`). and `.claude/settings.json` allows the routine checks and blocks hand edits to the files release-please owns. Personal settings go in `CLAUDE.local.md` and `.claude/settings.local.json`, which git ignores. When a rule here changes, change `AGENTS.md` too.

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

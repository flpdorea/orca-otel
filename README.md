# orca-otel-exporter

[![Orca plugin](https://img.shields.io/badge/Orca-plugin-5794F2)](https://orca.dev/plugins/flpdorea/orca-otel-exporter)
[![Release](https://img.shields.io/github/v/release/flpdorea/orca-otel-exporter)](https://github.com/flpdorea/orca-otel-exporter/releases/latest)
[![Orca version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fflpdorea%2Forca-otel-exporter%2Fmain%2Forca-plugin.json&query=%24.engines.orca&label=orca)](orca-plugin.json)
[![License: MIT](https://img.shields.io/github/license/flpdorea/orca-otel-exporter)](LICENSE)
<br>
[![CI](https://github.com/flpdorea/orca-otel-exporter/actions/workflows/ci.yml/badge.svg)](https://github.com/flpdorea/orca-otel-exporter/actions/workflows/ci.yml)
[![Coverage](https://codecov.io/gh/flpdorea/orca-otel-exporter/graph/badge.svg)](https://codecov.io/gh/flpdorea/orca-otel-exporter)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/flpdorea/orca-otel-exporter/badge)](https://scorecard.dev/viewer/?uri=github.com/flpdorea/orca-otel-exporter)

OTel Exporter (plugin id `otel-exporter`) is a community plugin for [Orca](https://github.com/stablyai/orca). It exports Orca's workspace and agent lifecycle as OpenTelemetry logs, metrics and traces, over OTLP/HTTP with JSON bodies, to any OTLP receiver such as an OpenTelemetry Collector.

See what your agents do across every worktree: who is working, who has waited on you for half an hour, how long tasks take, which fail, and what each project and branch costs once joined with Claude Code's own telemetry.

It has no dependencies: the OTLP encoding is written by hand in `src/otlp.ts`.

## Contents

- [Scope](#scope)
- [Install](#install)
- [Quickstart](#quickstart)
  - [Alerts](#alerts)
- [Settings](#settings)
  - [Headers and API keys](#headers-and-api-keys)
  - [Privacy](#privacy)
  - [Health in Orca](#health-in-orca)
- [What it exports](#what-it-exports)
  - [Metrics](#metrics)
  - [Logs](#logs)
  - [Traces](#traces)
  - [States and tasks](#states-and-tasks)
  - [Joining agent telemetry](#joining-agent-telemetry)
- [Limits](#limits)
- [Develop](#develop)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Scope

This plugin exports what **Orca** knows: its workspaces and projects, which workspace you focus, the agents it runs and their states, the tasks they finish, and the exporter's own health. What happens **inside** an agent (tool calls, tokens, cost, model requests) is the agent's to report, through its own OpenTelemetry exporter, such as [Claude Code's](https://code.claude.com/docs/en/monitoring-usage). The two meet on `session.id` (see [Joining agent telemetry](#joining-agent-telemetry)). For an agent that has no telemetry of its own, the right place to add it is a plugin or exporter for that agent, not this one.

In Orca's plugin directory: [orca.dev/plugins/flpdorea/orca-otel-exporter](https://orca.dev/plugins/flpdorea/orca-otel-exporter).

## Install

<!-- x-release-please-start-version -->
```sh
orca plugin install flpdorea/orca-otel-exporter@v0.2.0
```
<!-- x-release-please-end -->

Orca knows it as `flpdorea.otel-exporter`: plugin ids that start with `orca-` are reserved for Orca's official catalog, so the id differs from the repository's name.

The plugin runs code in Orca (the `trusted-worker` profile), so Orca refuses to enable it until you approve it. The command prints the access it asks for and a fingerprint; run it again with `--approve <fingerprint>` once you have read them. Each new version needs a new approval.

Every release also carries the same files as a zip, with its SHA-256 and a [build provenance attestation](https://docs.github.com/actions/security-for-github-actions/using-artifact-attestations): `gh attestation verify orca-otel-exporter-<tag>.zip --repo flpdorea/orca-otel-exporter` checks it was built by this repository's release workflow from that tag.

## Quickstart

The plugin needs something listening for OTLP. With Docker, [`examples/compose`](examples/compose) starts everything on this machine: a Collector on the plugin's default address, Prometheus with the [alert rules](examples/alerts.yaml), Loki, Tempo, and Grafana with the example dashboard.

```sh
cd examples/compose
docker compose up -d
```

Install the plugin as above, and open Grafana on <http://localhost:3000> (`admin` / `admin`): the Orca dashboard is the home page. On a machine other people use, set `GRAFANA_ADMIN_PASSWORD` before the first start: every local user can reach the stack's ports, and the logs hold workspace, project and branch names. Ports bind to localhost only; when one is taken, move it with `OTLP_PORT`, `PROMETHEUS_PORT` or `GRAFANA_PORT` (the plugin's endpoint setting must follow `OTLP_PORT`).

For **Grafana Cloud**, see [docs/grafana-cloud.md](docs/grafana-cloud.md).

With Prometheus, Loki, Tempo and Grafana already running on the same machine:

1. Run an [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/installation/) (the contrib distribution, 0.151 or later) with [`examples/collector.yaml`](examples/collector.yaml). It listens on `127.0.0.1:4318`, the plugin's default, and forwards metrics to Prometheus, logs to Loki and traces to Tempo. Start Prometheus with `--web.enable-otlp-receiver`.
2. Install the plugin as above. Within 15 seconds, `orca_exporter_up` appears in Prometheus.
3. In Grafana, **Dashboards, New, Import**, upload [`examples/grafana-dashboard.json`](examples/grafana-dashboard.json). It uses your default Prometheus, Loki and Tempo data sources; pick others in the dashboard's variables at the top.

The cost columns of the dashboard need Claude Code's telemetry in the same Prometheus ([Claude Code monitoring](https://code.claude.com/docs/en/monitoring-usage), exported to the same Collector); everything else works without it.

Another backend works too: point the Collector's exporters at it. The plugin speaks plain OTLP/HTTP.

### Alerts

[`examples/alerts.yaml`](examples/alerts.yaml) holds Prometheus alerting rules: an agent that has waited on you for over 30 minutes, a task running for over 2 hours, and an exporter that went silent for 15 minutes after being seen in the last day. Load them with `rule_files` in `prometheus.yml` (the compose stack does), and tune the thresholds to how you work.

## Settings

Under the plugin in Orca's Settings:

| Setting | Default | What it does |
|---|---|---|
| OTLP endpoint | `http://127.0.0.1:4318` | Base URL of an OTLP/HTTP receiver; `/v1/logs`, `/v1/metrics` and `/v1/traces` are appended. |
| Logs endpoint, Metrics endpoint, Traces endpoint | empty | A full URL for that signal, used as given (like `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`), for backends that take each signal at its own address. Empty sends the signal to the OTLP endpoint plus `/v1/<signal>`. |
| Export logs, Export metrics, Export traces | on | Turns a signal off: it is neither queued nor sent. Turning metrics off also stops the `orca.exporter.up` heartbeat that alerts rely on. |
| Compression | `none` | `gzip` compresses request bodies (`Content-Encoding: gzip`), which saves bandwidth to a remote backend. |
| Resource attributes | empty | Extra attributes on everything sent, as `key=value` pairs separated by commas (the `OTEL_RESOURCE_ATTRIBUTES` format). |
| Export interval | 15 seconds | How often queued logs, spans and a metrics snapshot are sent (5 to 300). |
| Only these projects, Leave out projects | empty | Comma-separated globs of projects to export, or never to export; see [Privacy](#privacy). |
| Project names; Branch and workspace names | Send as they are | `Hash` or `Leave out`; see [Privacy](#privacy). |

Every signal carries the resource attributes `service.name=orca`, `service.version`, `host.name`, `service.instance.id` (the host name too, so Prometheus tells two Orca hosts apart) and `user.name` (the operating system user Orca runs as), plus the ones you set, which win.

When the receiver is unreachable or answers 408, 429 or 5xx, logs and spans wait in a queue of at most 1000 each, oldest dropped first, and go out on the next flush that works. Another 4xx means the receiver will never take that batch, so it is dropped. Metrics are cumulative, so the next snapshot covers a missed one. When Orca stops the plugin, it sends what is left within Orca's two-second limit.

### Headers and API keys

For a backend that needs an API key, open the **OTel Exporter** panel in Orca and enter the headers as `name=value` pairs separated by commas, the `OTEL_EXPORTER_OTLP_HEADERS` format (values URL-encoded, such as `authorization=Bearer%20<token>`). They go with every request to every endpoint.

The headers are kept in Orca's encrypted plugin secrets, not in Settings: the panel never shows them again, only their names, and the plugin never logs them. Where Orca has no OS keyring to encrypt them (some Linux setups), the panel refuses to save them; send through a local Collector that holds the key instead. Credentials in the endpoint URL do not work.

### Privacy

Project, branch and workspace names can reveal client or product names. Two kinds of settings limit what leaves the machine:

- **Only these projects** and **Leave out projects** take comma-separated globs. A glob with a `/` matches the project's folder (the repository, not a worktree), such as `~/work/clients/**`; any other glob matches the project name, such as `acme-*`. `*` matches within a folder or name, `**` across folders, `?` one character. A project left out sends nothing at all: no logs, spans or metric series. **Leave out projects** wins over **Only these projects**. Folder globs may end in `/`, use `\` on Windows, and start anywhere (`clients/**` matches `/home/u/clients/acme`); they ignore case on macOS and Windows. `~/` is this machine's home folder, so for projects on an SSH host write the remote folder in full. When Orca cannot say where a project's folder is, a folder glob keeps the project out rather than let it through, and under any filter a workspace Orca never listed stays out too.
- **Project names** and **Branch and workspace names** send names as they are, hashed, or not at all. A hash looks like `h-3f9a0c12b7de`: the same name always gives the same value, so dashboards still group by it, but the name cannot be read back. Hashes use a salt made on each machine and kept in the plugin's storage; to group a project across a team's machines, save the same **shared salt** on each in the **OTel Exporter** panel (kept with the headers in Orca's encrypted secrets). Anyone with the salt can test guesses, so keep it secret. A folder outside any project is named like its project, so its workspace name is hidden as the project name is. While names are hashed and the salt cannot be read yet (a locked keyring), exports wait, as they do for headers.

Changing these settings, or the shared salt while names are hashed, starts every counter over and discards the logs and spans not yet sent, so nothing named under the old settings goes out afterwards. Backends read it as a counter reset. Agent names, session ids and the resource attributes are not affected.

### Health in Orca

An **OTel** item in Orca's status bar shows whether exports get through:

| Item | Meaning |
|---|---|
| Green | The last export worked; the tooltip names the receiver and the time. |
| Yellow, warning | The last export failed and is retried on the next flush; the tooltip has the error. Also shown while exports wait for the OS keyring to give the headers. |
| Red, error | Exports have failed for 5 minutes or more. |
| Neutral, paused | Every signal is turned off. |

After 5 minutes of failures Orca shows a notification, repeated at most once an hour while they last, and one more when exports work again. The status bar and notifications exist only in Orca's desktop app; on `orca serve`, the plugin's log says when exports fail and when they work again. Tooltips and notifications name receivers by origin only, never their path or query.

## What it exports

Only metadata: workspace, project and branch names, agent states and outcomes, durations and session ids. Never prompt text, terminal titles (agents put the task in them), terminal output or tool input and output.

### Metrics

| Metric | Type | Attributes | What it is |
|---|---|---|---|
| `orca.agents` | gauge | `orca.project`, `orca.agent.name`, `orca.agent.state` | Agents `working` or `needs_input` now; 0, not missing, once none are left. |
| `orca.agent.oldest` | gauge, s | `orca.agent.state` | The longest current wait: a working task since it started, or an agent needing input since it asked. 0 when none, so alerts always have data. |
| `orca.agent.session` | gauge | `session.id`, `orca.agent.name`, `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name` | Always 1: ties an agent session to its workspace, for agents heard from in the last day. |
| `orca.agent.tasks` | counter | `orca.project`, `orca.agent.name`, `orca.agent.outcome` | Agent tasks finished. The outcome is Orca's (`success`, `failure`, `cancellation`, `superseded`, `interruption`, `unconfirmed`), `unknown` when Orca gives none, or `abandoned` (see below). |
| `orca.agent.task.duration` | histogram, s | `orca.project`, `orca.agent.name` | How long tasks ran, time needing input included. |
| `orca.workspaces` | gauge | `orca.project`, `orca.workspace.kind` | Workspaces Orca lists; 0 once a project has none left. A folder outside any project is its own project. |
| `orca.workspace.events` | counter | `orca.project`, `orca.workspace.event` | Workspaces `created` and `removed`. |
| `orca.workspace.focus` | counter, s | `orca.project`, `orca.workspace.kind` | Seconds a workspace was focused in Orca while its terminals were in use. Orca gives plugins no idle, input or window-focus signal, so time counts up to 5 minutes after the last output in the workspace's terminals: an agent, a dev server or a watcher writing keeps it counting even with nobody at the machine, and a machine asleep stops. Read it as an upper bound. |
| `orca.exporter.up` | gauge | | Always 1 while the plugin runs: its absence means the exporter is down. |
| `orca.exporter.dropped` | counter | | Logs and spans dropped because the queue was full or the receiver refused them. |

`orca.agent.name` is the agent Orca runs in the pane, such as `claude` or `codex`, from Orca's `agents.list`; `unknown` when Orca does not say. The plugin asks once per pane, and again a minute later at most when Orca had no answer.

Branches and workspaces stay out of most metrics to keep the number of series small; they are on logs, spans and `orca.agent.session`.

### Logs

One record per change, with `event.name`:

- `orca.agent.state_changed`: `orca.agent.state` (`working`, `needs_input`, `done`, or `gone` for an abandoned agent), `orca.agent.previous_state`, `orca.agent.outcome`, the workspace attributes, `session.id`, `orca.pane.key` and `orca.agent.name`. Orca repeats a state once per agent hook; only changes are sent.
- `orca.workspace.created` and `orca.workspace.removed`: the workspace attributes.

### Traces

One span, `agent task`, per task: from the first state other than `done` to the next `done`, with the workspace attributes, `session.id`, `orca.agent.name`, `orca.agent.outcome` and `orca.agent.needs_input_ms`. A failed task has an error status.

### States and tasks

Orca reports `working`, `blocked`, `waiting` and `done`. `blocked` and `waiting` both mean the agent needs a person (which one appears depends on the agent), so both are `needs_input` here. An agent first heard of in the middle of a task, after Orca or the plugin restarted, starts at the time Orca gives for its current state.

Orca sends no last status for an agent whose terminal or workspace closes mid-task. When its workspace is removed, or the workspace list (read every minute) no longer has it or shows it with no terminal, the agent's task ends with outcome `abandoned` and a log with state `gone`.

### Joining agent telemetry

Orca's session id for an agent is the agent's own: for Claude Code, the `session.id` its telemetry carries. `orca.agent.session` gives each session its workspace, so a query can break Claude Code's cost down by project or workspace:

```promql
sum by (orca_project) (
  increase(claude_code_cost_usage_USD_total[1d])
  * on (session_id) group_left (orca_project)
  max by (session_id, orca_project) (last_over_time(orca_agent_session[1d]))
)
```

## Limits

What Orca's plugin API does not offer yet (Orca 1.4.312), and how this plugin handles it:

| Limit | Effect here |
|---|---|
| `mainAgent.outcome` is rarely set | Most tasks count with outcome `unknown`. |
| No events for Orca bots, their items, orchestration runs or automation runs | Not exported. |
| Agent hooks (`agent.launch.before`, `agent.tool.after`) fire for terminal agents only, never for chats | The plugin uses only `agent.status.changed`, which covers both; session ids join the rest. |
| Status bar items are desktop only and cannot open a panel | Health is a status bar item and notifications, without a click action; the log has the rest. |
| Plugin settings have no CLI | Change them in Orca's Settings; the defaults suit a Collector on the same machine. |

## Develop

```sh
npm ci
orca plugin types .          # writes Orca's typings into .orca/types
npx tsc -p .                 # Orca transpiles without type-checking
orca plugin test .           # runs the tests with orca/testing; e2e/ is skipped
npm run coverage             # the same, with a coverage report in .coverage/report
e2e/run.sh                   # the same, plus e2e/ against a real Collector and Prometheus (Docker)
orca plugin dev watch .      # loads the folder into Orca, streams its logs; needs approval
```

## Roadmap

Planned settings and features, toward a stable 1.0: [ROADMAP.md](ROADMAP.md).

## Contributing

Issues and pull requests are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## License

MIT

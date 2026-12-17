# orca-otel-exporter

OTel Exporter (plugin id `otel-exporter`) is a community plugin for [Orca](https://github.com/stablyai/orca). It exports Orca's workspace and agent lifecycle as OpenTelemetry logs, metrics and traces, over OTLP/HTTP with JSON bodies, to any OTLP receiver such as an OpenTelemetry Collector.

It has no dependencies: the OTLP encoding is written by hand in `src/otlp.ts`.

## Install

```sh
orca plugin install flpdorea/orca-otel-exporter@v0.1.0
```

Orca knows it as `flpdorea.otel-exporter`: plugin ids that start with `orca-` are reserved for Orca's official catalog, so the id differs from the repository's name.

The plugin runs code in Orca (the `trusted-worker` profile), so Orca refuses to enable it until you approve it. The command prints the access it asks for and a fingerprint; run it again with `--approve <fingerprint>` once you have read them. Each new version needs a new approval.

## Settings

Under the plugin in Orca's Settings:

| Setting | Default | What it does |
|---|---|---|
| OTLP endpoint | `http://127.0.0.1:4318` | Base URL of an OTLP/HTTP receiver; `/v1/logs`, `/v1/metrics` and `/v1/traces` are appended. |
| Resource attributes | empty | Extra attributes on everything sent, as `key=value` pairs separated by commas (the `OTEL_RESOURCE_ATTRIBUTES` format). |
| Export interval | 15 seconds | How often queued logs, spans and a metrics snapshot are sent (5 to 300). |

Every signal carries the resource attributes `service.name=orca`, `service.version`, `host.name`, `service.instance.id` (the host name too, so Prometheus tells two Orca hosts apart) and `user.name` (the operating system user Orca runs as), plus the ones you set, which win.

The receiver must accept unauthenticated requests: there is no setting for headers, and credentials in the URL do not work. Run a Collector on the same machine and let it handle authentication to anything remote.

When the receiver is unreachable or answers 408, 429 or 5xx, logs and spans wait in a queue of at most 1000 each, oldest dropped first, and go out on the next flush that works. Another 4xx means the receiver will never take that batch, so it is dropped. Metrics are cumulative, so the next snapshot covers a missed one. When Orca stops the plugin, it sends what is left within Orca's two-second limit.

## What it exports

Only metadata: workspace, project and branch names, agent states and outcomes, durations and session ids. Never prompt text, terminal titles (agents put the task in them), terminal output or tool input and output.

### Metrics

| Metric | Type | Attributes | What it is |
|---|---|---|---|
| `orca.agents` | gauge | `orca.project`, `orca.agent.state` | Agents `working` or `needs_input` now; 0, not missing, once none are left. |
| `orca.agent.oldest` | gauge, s | `orca.agent.state` | The longest current wait: a working task since it started, or an agent needing input since it asked. 0 when none, so alerts always have data. |
| `orca.agent.session` | gauge | `session.id`, `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name` | Always 1: ties an agent session to its workspace, for agents heard from in the last day. |
| `orca.agent.tasks` | counter | `orca.project`, `orca.agent.outcome` | Agent tasks finished. The outcome is Orca's (`success`, `failure`, `cancellation`, `superseded`, `interruption`, `unconfirmed`), `unknown` when Orca gives none, or `abandoned` (see below). |
| `orca.agent.task.duration` | histogram, s | `orca.project` | How long tasks ran, time needing input included. |
| `orca.workspaces` | gauge | `orca.project`, `orca.workspace.kind` | Workspaces Orca lists; 0 once a project has none left. A folder outside any project is its own project. |
| `orca.workspace.events` | counter | `orca.project`, `orca.workspace.event` | Workspaces `created` and `removed`. |
| `orca.exporter.up` | gauge | | Always 1 while the plugin runs: its absence means the exporter is down. |
| `orca.exporter.dropped` | counter | | Logs and spans dropped because the queue was full or the receiver refused them. |

Branches and workspaces stay out of most metrics to keep the number of series small; they are on logs, spans and `orca.agent.session`.

### Logs

One record per change, with `event.name`:

- `orca.agent.state_changed`: `orca.agent.state` (`working`, `needs_input`, `done`, or `gone` for an abandoned agent), `orca.agent.previous_state`, `orca.agent.outcome`, the workspace attributes, `session.id` and `orca.pane.key`. Orca repeats a state once per agent hook; only changes are sent.
- `orca.workspace.created` and `orca.workspace.removed`: the workspace attributes.

### Traces

One span, `agent task`, per task: from the first state other than `done` to the next `done`, with the workspace attributes, `session.id`, `orca.agent.outcome` and `orca.agent.needs_input_ms`. A failed task has an error status.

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
| Tool calls are not exported | Claude Code's own telemetry reports them. Another agent without such telemetry would need the `agent.tool.after` hook, terminal agents only. |
| Plugin settings have no CLI | Change them in Orca's Settings; the defaults suit a Collector on the same machine. |

## Develop

```sh
npm ci
orca plugin types .          # writes Orca's typings into .orca/types
npx tsc -p .                 # Orca transpiles without type-checking
orca plugin test .           # runs src/*.test.ts with orca/testing
orca plugin dev watch .      # loads the folder into Orca, streams its logs; needs approval
```

## License

MIT

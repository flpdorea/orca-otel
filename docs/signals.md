# Signals

Every metric, log and span the plugin sends, how agent states map to tasks, how to join them with Claude Code's own telemetry, and what Orca's plugin API does not offer yet. Names follow OpenTelemetry; Prometheus writes `orca.agent.tasks` as `orca_agent_tasks_total`, `orca.agent.oldest` as `orca_agent_oldest_seconds`, and so on.

Only metadata: workspace, project and branch names, agent states and outcomes, durations and session ids. Never prompt text, terminal titles (agents put the task in them), terminal output or tool input and output.

## Metrics

| Metric | Type | Attributes | What it is |
|---|---|---|---|
| `orca.agents` | gauge | `orca.project`, `orca.agent.name`, `orca.agent.state` | Agents `working` or `needs_input` now; 0, not missing, once none are left. |
| `orca.agent.oldest` | gauge, s | `orca.agent.state` | The longest current wait: a working task since it started, or an agent needing input since it asked. 0 when none, so alerts always have data. |
| `orca.agent.session` | gauge | `session.id`, `orca.agent.name`, `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name` | Always 1: ties an agent session to its workspace, for agents heard from in the last day. |
| `orca.agent.tasks` | counter | `orca.project`, `orca.agent.name`, `orca.agent.outcome` | Agent tasks finished. The outcome is Orca's (`success`, `failure`, `cancellation`, `superseded`, `interruption`, `unconfirmed`), `unknown` when Orca gives none, or `abandoned` (see [States and tasks](#states-and-tasks)). |
| `orca.agent.task.duration` | histogram, s | `orca.project`, `orca.agent.name` | How long tasks ran, time needing input included. |
| `orca.workspaces` | gauge | `orca.project`, `orca.workspace.kind` | Workspaces Orca lists; 0 once a project has none left. A folder outside any project is its own project. |
| `orca.workspace.events` | counter | `orca.project`, `orca.workspace.event` | Workspaces `created` and `removed`. |
| `orca.workspace.focus` | counter, s | `orca.project`, `orca.workspace.kind` | Seconds a workspace was focused in Orca while its terminals were in use. Orca gives plugins no idle, input or window-focus signal, so time counts up to 5 minutes after the last output in the workspace's terminals: an agent, a dev server or a watcher writing keeps it counting even with nobody at the machine, and a machine asleep stops. Read it as an upper bound. |
| `orca.exporter.up` | gauge | | Always 1 while the plugin runs: its absence means the exporter is down. |
| `orca.exporter.dropped` | counter | | Logs and spans dropped because the queue was full or the receiver refused them. |

`orca.agent.name` is the agent Orca runs in the pane, such as `claude` or `codex`, from Orca's `agents.list`; `unknown` when Orca does not say. The plugin asks once per pane, and again a minute later at most when Orca had no answer.

Branches and workspaces stay out of most metrics to keep the number of series small; they are on logs, spans and `orca.agent.session`.

## Logs

One record per change, with `event.name`:

- `orca.agent.state_changed`: `orca.agent.state` (`working`, `needs_input`, `done`, or `gone` for an abandoned agent), `orca.agent.previous_state`, `orca.agent.outcome`, the workspace attributes, `session.id`, `orca.pane.key` and `orca.agent.name`. Orca repeats a state once per agent hook; only changes are sent.
- `orca.workspace.created` and `orca.workspace.removed`: the workspace attributes.

## Traces

One span, `agent task`, per task: from the first state other than `done` to the next `done`, with the workspace attributes, `session.id`, `orca.agent.name`, `orca.agent.outcome` and `orca.agent.needs_input_ms`. A failed task has an error status.

## States and tasks

Orca reports `working`, `blocked`, `waiting` and `done`. `blocked` and `waiting` both mean the agent needs a person (which one appears depends on the agent), so both are `needs_input` here. An agent first heard of in the middle of a task, after Orca or the plugin restarted, starts at the time Orca gives for its current state.

Orca sends no last status for an agent whose terminal or workspace closes mid-task. When its workspace is removed, or the workspace list (read every minute) no longer has it or shows it with no terminal, the agent's task ends with outcome `abandoned` and a log with state `gone`.

## Joining agent telemetry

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

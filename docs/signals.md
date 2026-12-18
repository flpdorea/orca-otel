# Signals

Every metric, log and span the plugin sends, how agent states map to tasks, how to join them with Claude Code's own telemetry, and what Orca's plugin API does not offer yet. Names follow OpenTelemetry; Prometheus writes `orca.agent.tasks` as `orca_agent_tasks_total`, `orca.agent.oldest` as `orca_agent_oldest_seconds`, and so on.

Only metadata: workspace, project and branch names, agent states and outcomes, durations and session ids. Never prompt text, terminal titles (agents put the task in them), terminal output or tool input and output.

## Stability

The tables below are the signal contract: every metric with its type, unit and attributes, every log event, span and resource attribute, the type of each attribute, and the values of the attributes with a fixed set. Dashboards and alerts can rely on them. From 1.0 on:

- A name, type, unit or attribute is renamed only alongside the old one: both are sent for at least one minor release, the old one marked deprecated here and in the changelog.
- Removals, including a deprecated name, happen only in a major release, and so do changes to an attribute's type.
- A minor release may add metrics, events, attributes and attribute values. Queries should not assume a value list is complete.
- Metric descriptions may change in any release. Histogram buckets change only in a major release, since queries on `le` depend on them.

Before 1.0, a breaking change may come in a minor release; the changelog lists the old and new names. `src/signals.ts` holds the same list in code, and the tests fail when the two disagree or the plugin sends anything not listed.

## Metrics

| Metric | Type | Unit | Attributes | What it is |
|---|---|---|---|---|
| `orca.agent.count` | gauge | `{agent}` | `orca.project`, `orca.agent.name`, `orca.agent.state` | Agents `working` or `needs_input` now; 0, not missing, once none are left. |
| `orca.agent.oldest` | gauge | `s` | `orca.agent.state` | The longest current wait: a working task since it started, while its lead agent works, or an agent needing input since it asked. 0 when none, so alerts always have data. |
| `orca.agent.session.info` | gauge | | `session.id`, `orca.agent.name`, `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name` | Always 1: ties an agent session to its workspace, for agents heard from in the last day. |
| `orca.agent.tasks` | counter | `{task}` | `orca.project`, `orca.agent.name`, `orca.agent.outcome` | Agent tasks finished, by outcome: Orca's, `unknown` when Orca gives none, or `abandoned` (see [States and tasks](#states-and-tasks)). [Attribute values](#attribute-values) lists them. |
| `orca.agent.task.duration` | histogram | `s` | `orca.project`, `orca.agent.name` | How long tasks ran until the lead agent's turn ended, time needing input during that turn included; background work it left running is on the span. |
| `orca.agent.wait.duration` | histogram | `s` | `orca.project`, `orca.agent.name` | How long each wait for input lasted: from the agent asking (`blocked` or `waiting`) to it working again or finishing. A wait cut short by an abandoned agent is not counted, nor one left unanswered for a week (the plugin forgets the agent). An agent first heard of mid-wait, after a restart, counts from when Orca says its current state began. |
| `orca.workspace.count` | gauge | `{workspace}` | `orca.project`, `orca.workspace.kind` | Workspaces Orca lists; 0 once a project has none left. A folder outside any project is its own project, and so is each bot (kind `bot`). |
| `orca.workspace.events` | counter | `{event}` | `orca.project`, `orca.workspace.event` | Workspaces `created` and `removed`. |
| `orca.workspace.focus.time` | counter | `s` | `orca.project`, `orca.workspace.kind` | Seconds a workspace was focused in Orca while its terminals were in use. Orca gives plugins no idle, input or window-focus signal, so time counts up to 5 minutes after the last output in the workspace's terminals: an agent, a dev server or a watcher writing keeps it counting even with nobody at the machine, and a machine asleep stops. Read it as an upper bound. |
| `orca.exporter.up` | gauge | | | Always 1 while the plugin runs: its absence means the exporter is down. |
| `orca.exporter.dropped` | counter | `{record}` | | Logs and spans dropped because the queue was full or the receiver refused them. |

`orca.agent.name` is the agent Orca runs in the pane, such as `claude` or `codex`, from Orca's `agents.list`; `unknown` when Orca does not say. The plugin asks once per pane, and again a minute later at most when Orca had no answer.

Branches and workspaces stay out of most metrics to keep the number of series small; they are on logs, spans and `orca.agent.session.info`. `orca.agent.task.duration` has buckets at 10, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200 and 14400 seconds. `orca.agent.wait.duration` has buckets at 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200 and 14400 seconds.

## Logs

One record per change, named by its `event.name`. Orca repeats a state once per agent hook; only changes are sent.

| Event | Attributes | What it is |
|---|---|---|
| `orca.agent.state_changed` | `orca.agent.state`, `orca.agent.previous_state`, `orca.agent.outcome`, `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name`, `session.id`, `orca.pane.key`, `orca.agent.name` | An agent's state changed. `gone` is an abandoned agent (see [States and tasks](#states-and-tasks)); a failed task logs at warning level. |
| `orca.workspace.created` | `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name` | A workspace was created. |
| `orca.workspace.removed` | `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name` | A workspace was removed. |

## Traces

| Span | Attributes | What it is |
|---|---|---|
| `orca.agent.task` | `orca.project`, `orca.workspace`, `orca.workspace.kind`, `vcs.ref.head.name`, `session.id`, `orca.pane.key`, `orca.agent.name`, `orca.agent.outcome`, `orca.agent.needs_input.duration`, `orca.agent.background.duration` | One task: from the first state other than `done` to the next `done`. `orca.agent.needs_input.duration` is the time it spent needing input, and `orca.agent.background.duration` the time background work the lead agent started (shells such as a dev server or a watcher, or child agents) kept it going after the lead's turn ended, input that work waited for included, both in whole seconds; 0 when Orca does not tell the lead apart. A failed task has an error status. |

## Resource

Every signal carries these resource attributes, plus the ones set in the plugin's settings.

| Attribute | What it is |
|---|---|
| `service.name` | Always `orca`. |
| `service.version` | The plugin's version. |
| `host.name` | The machine's host name. |
| `user.name` | The user Orca runs as. |
| `service.instance.id` | The host name again: Prometheus makes `instance` from it, which tells two Orca hosts apart. |

## Attribute values

The attributes with a fixed set of values. `orca.agent.outcome` passes Orca's outcome on as it comes, so a value Orca adds later can appear before this table lists it.

| Attribute | Values |
|---|---|
| `orca.agent.state` | `working`, `needs_input`, `done`, `gone` |
| `orca.agent.previous_state` | `working`, `needs_input`, `done` |
| `orca.agent.outcome` | `success`, `failure`, `cancellation`, `superseded`, `interruption`, `unconfirmed`, `unknown`, `abandoned` |
| `orca.workspace.kind` | `worktree`, `folder`, `bot` |
| `orca.workspace.event` | `created`, `removed` |

## Attribute types

Every attribute is a string, except these integers.

| Attribute | Type |
|---|---|
| `orca.agent.needs_input.duration` | int |
| `orca.agent.background.duration` | int |

## States and tasks

Orca reports `working`, `blocked`, `waiting` and `done`. `blocked` and `waiting` both mean the agent needs a person (which one appears depends on the agent), so both are `needs_input` here. An agent first heard of in the middle of a task, after Orca or the plugin restarted, starts at the time Orca gives for its current state.

An agent can leave background work running when its turn ends: a dev server or a watcher it started, or child agents. Orca then keeps its combined state `working` (or needing input, when that work asks) while it tells the lead agent's own state apart (`mainAgent` in its event). The task, its span and `orca.agent.count` follow the combined state, as Orca's sidebar shows it; `orca.agent.task.duration` ends with the lead's turn, the span's `orca.agent.background.duration` holds the rest, and the working side of `orca.agent.oldest` counts only tasks whose lead still works. An agent first heard of after its lead's turn ended, after a restart, counts all its task as background.

Bots are folders outside any project in `~/.orca/bots/<name>`, where every standard Orca profile keeps them; an isolated profile with its own data folder keeps them there instead, and its bots count as folders. Orca's plugin API does not mark them yet ([stablyai/orca#73417](https://github.com/stablyai/orca/issues/73417)), so the plugin tells them apart by that path and gives them the kind `bot`; their agents, including the ones bots start in the background, report like any other.

Orca sends no last status for an agent whose terminal or workspace closes mid-task. When its workspace is removed, or the workspace list (read every minute) no longer has it or shows it with no terminal, the agent's task ends with outcome `abandoned` and a log with state `gone`.

## Joining agent telemetry

Orca's session id for an agent is the agent's own: for Claude Code, the `session.id` its telemetry carries. `orca.agent.session.info` gives each session its workspace, so a query can break Claude Code's cost down by project or workspace:

```promql
sum by (orca_project) (
  increase(claude_code_cost_usage_USD_total[1d])
  * on (session_id) group_left (orca_project)
  max by (session_id, orca_project) (last_over_time(orca_agent_session_info[1d]))
)
```

## Limits

What Orca's plugin API does not offer yet (Orca 1.4.314), and how this plugin handles it:

| Limit | Effect here |
|---|---|
| `mainAgent.outcome` is rarely set | Most tasks count with outcome `unknown`. |
| Workspaces and agents are not marked as a bot's ([stablyai/orca#73417](https://github.com/stablyai/orca/issues/73417)) | Bot homes are found by their path and get the kind `bot`; their agents report like any other. |
| No events or outcomes for automation runs ([stablyai/orca#73418](https://github.com/stablyai/orca/issues/73418)) | Not exported; an automation's agent reports like any other, without its automation. |
| No events for orchestration dispatches ([stablyai/orca#59505](https://github.com/stablyai/orca/issues/59505)) | Not exported. |
| `workspace.created` and `workspace.removed` fire for worktrees only ([stablyai/orca#73419](https://github.com/stablyai/orca/issues/73419)) | `orca.workspace.events` and their logs count worktrees; `orca.workspace.count` still counts folders and bots. |
| Agent hooks (`agent.launch.before`, `agent.tool.after`) fire for terminal agents only, never for chats | The plugin uses only `agent.status.changed`, which covers both; session ids join the rest. |
| Status bar items are desktop only and cannot open a panel | Health is a status bar item and notifications, without a click action; the log has the rest. |
| Plugin settings have no CLI | Change them in Orca's Settings; the defaults suit a Collector on the same machine. |

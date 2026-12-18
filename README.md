# orca-otel-exporter

An [Orca](https://github.com/stablyai/orca) plugin that tells your monitoring which agents are working, which wait on you and for how long, and, with Claude Code's own telemetry, what each project costs. It sends only metadata, over plain OpenTelemetry, to the backend you already run.

![The example Grafana dashboard: agents working and waiting on you now, the longest wait, agents by state and time to answer over a day. Illustrative data.](https://raw.githubusercontent.com/flpdorea/orca-otel-exporter/main/media/screenshot-overview.webp)

- **Metadata only.** Workspace, project and branch names, agent states, outcomes and durations. Never prompts, terminal output, terminal titles or tool input and output.
- **Plain OpenTelemetry.** Metrics, logs and traces over OTLP/HTTP, to an OpenTelemetry Collector, Grafana Cloud or any other OTLP receiver.
- **Ready to look at.** A Grafana dashboard, six Prometheus alert rules (failure spikes, slower tasks, crashed agents, a silent exporter and more), and a Docker Compose stack that runs it all with one command.
- **Cost per project.** Orca's session ids are Claude Code's, so Claude Code's cost and token metrics break down by project, workspace and branch.
- **Private when you need it.** Leave projects out by name or folder, or hash names before they leave the machine.
- **Tells you when it breaks.** An item in Orca's status bar shows whether exports get through; a notification follows 5 minutes of failures.
- **No dependencies.** The OTLP encoding is written by hand, so the plugin ships only its own code.
- **Tested against the real thing.** Every pull request runs unit and property-based tests, and an end-to-end test that sends the plugin's signals through an OpenTelemetry Collector into Prometheus. Each release carries a build provenance attestation.

Who has waited on me longest, in minutes?

```promql
max(orca_agent_oldest_seconds{orca_agent_state="needs_input"}) / 60
#=> 34
```

How fast do I answer my agents, in minutes? The 90th percentile by agent, over the last 24 hours:

```promql
histogram_quantile(0.9, sum by (le, orca_agent_name) (increase(orca_agent_wait_duration_seconds_bucket[1d]))) / 60
#=> {orca_agent_name="claude"} 6.5    {orca_agent_name="codex"} 2
```

How long do tasks take, in minutes? The 90th percentile by agent, over the last 7 days:

```promql
histogram_quantile(0.9, sum by (le, orca_agent_name) (increase(orca_agent_task_duration_seconds_bucket[7d]))) / 60
#=> {orca_agent_name="claude"} 19    {orca_agent_name="codex"} 11
```

What did each branch cost in the last 24 hours? With Claude Code's telemetry; `topk` keeps one branch per session, for a session that switched branches:

```promql
sum by (vcs_ref_head_name) (
  increase(claude_code_cost_usage_USD_total[1d])
  * on (session_id) group_left (vcs_ref_head_name)
  topk by (session_id) (1, max by (session_id, vcs_ref_head_name) (last_over_time(orca_agent_session_info[1d])))
)
#=> {vcs_ref_head_name="feat/billing"} 4.12    {vcs_ref_head_name="fix/login"} 0.87
```

How many hours did I spend in each project in the last 7 days?

```promql
sum by (orca_project) (increase(orca_workspace_focus_time_seconds_total[7d])) / 3600
#=> {orca_project="api"} 11.5    {orca_project="web"} 6.2
```

The outputs above are sample values.

## Contents

- [Getting started](#getting-started)
- [Documentation](#documentation)
- [Scope](#scope)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## Getting started

You need Orca and Docker. These steps run a local monitoring stack, install the plugin, and open its dashboard.

1. **Start the stack**: an OpenTelemetry Collector on the plugin's default address, Prometheus, Loki, Tempo, and Grafana with the dashboard.

   ```sh
   git clone https://github.com/flpdorea/orca-otel-exporter.git
   cd orca-otel-exporter/examples/compose
   docker compose up -d
   ```

   > **On a machine other people use**, run `export GRAFANA_ADMIN_PASSWORD=<a password>` first: Grafana's default is `admin`.

2. **Install the plugin.**

   <!-- x-release-please-start-version -->
   ```sh
   orca plugin install flpdorea/orca-otel-exporter@v0.2.0
   ```
   <!-- x-release-please-end -->

   Orca knows it as `flpdorea.otel-exporter`: plugin ids that start with `orca-` are reserved for Orca's official catalog, so the id differs from the repository's name.

   Orca prints the access the plugin asks for and a fingerprint, and keeps the plugin off until you approve it. Read them, then run the same command again with `--approve <fingerprint>`.

3. **Open the dashboard** at <http://localhost:3000> and sign in as `admin`. The Orca dashboard is the home page: within 15 seconds its **Exporter** panel shows the plugin sending, and the other panels fill as your agents work.

4. **Add costs** (optional). Start Claude Code with its telemetry sent to the same Collector, and the dashboard's cost columns fill too:

   ```sh
   export CLAUDE_CODE_ENABLE_TELEMETRY=1
   export OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
   export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
   export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
   ```

Already running Prometheus, Loki and Tempo, or Grafana Cloud? Want the stack on another machine in your tailnet? See [Backends](https://github.com/flpdorea/orca-otel-exporter/blob/main/docs/backends.md).

---

## Documentation

- [**Backends**](https://github.com/flpdorea/orca-otel-exporter/blob/main/docs/backends.md): the Compose stack in detail, the stack on another machine over Tailscale, an existing Prometheus, Loki and Tempo, other backends, Claude Code's telemetry, and the alert rules.
- [**Grafana Cloud**](https://github.com/flpdorea/orca-otel-exporter/blob/main/docs/grafana-cloud.md): sending to a Grafana Cloud stack through a local Collector, and loading the alert rules there.
- [**Configuration**](https://github.com/flpdorea/orca-otel-exporter/blob/main/docs/configuration.md): approval and verifying a release, every setting, API keys and headers, retries, and the status bar item.
- [**Privacy**](https://github.com/flpdorea/orca-otel-exporter/blob/main/docs/privacy.md): what leaves the machine, project filters, hashed names and the shared salt.
- [**Signals**](https://github.com/flpdorea/orca-otel-exporter/blob/main/docs/signals.md): every metric, log and span and which names stay stable, how agent states become tasks, joining Claude Code's telemetry, and the limits of Orca's plugin API.

---

## Scope

This plugin exports what **Orca** knows: its workspaces and projects, which workspace you focus, the agents it runs and their states, the tasks they finish, and the exporter's own health. What happens **inside** an agent (tool calls, tokens, cost, model requests) is the agent's to report, through its own OpenTelemetry exporter, such as [Claude Code's](https://code.claude.com/docs/en/monitoring-usage); the two meet on `session.id`. For an agent with no telemetry of its own, the right place to add it is a plugin or exporter for that agent, not this one.

## Roadmap

Planned work toward a stable 1.0 is in [ROADMAP.md](https://github.com/flpdorea/orca-otel-exporter/blob/main/ROADMAP.md).

## Contributing

Issues and pull requests are welcome: read [CONTRIBUTING.md](https://github.com/flpdorea/orca-otel-exporter/blob/main/CONTRIBUTING.md) first, which also covers building and testing the plugin. Report security problems privately, as [SECURITY.md](https://github.com/flpdorea/orca-otel-exporter/blob/main/SECURITY.md) describes.

## License

MIT. The plugin is in [Orca's plugin directory](https://orca.dev/plugins/flpdorea/orca-otel-exporter).

# Roadmap

Where OTel Exporter, a community plugin for [Orca](https://github.com/stablyai/orca), is heading. Each item is an issue: comment there to shape it, or say you want to take it on. Versions are plans, not promises; the order within a version is not a priority. Releases follow [semantic versioning](https://semver.org/): before 1.0, new features raise the minor version and fixes the patch version.


## 0.1.0, released

The first release: workspace and agent lifecycle as logs, metrics and task spans; headers stored as secrets ([#12](https://github.com/flpdorea/orca-otel-exporter/issues/12)), per-signal endpoints ([#13](https://github.com/flpdorea/orca-otel-exporter/issues/13)), signal toggles and gzip ([#14](https://github.com/flpdorea/orca-otel-exporter/issues/14)), the agent name on every signal ([#15](https://github.com/flpdorea/orca-otel-exporter/issues/15)), and Scorecard and CodeQL checks ([#16](https://github.com/flpdorea/orca-otel-exporter/issues/16)). See the [changelog](CHANGELOG.md).

## 0.2.0, released

Trust and insight: the exporter's health in Orca's status bar ([#18](https://github.com/flpdorea/orca-otel-exporter/issues/18)), project filters and hashed or hidden names ([#17](https://github.com/flpdorea/orca-otel-exporter/issues/17)), and focus time per workspace ([#19](https://github.com/flpdorea/orca-otel-exporter/issues/19)). See the [changelog](CHANGELOG.md).

## 0.3

Depth: a ready-made stack, alert rules and hosted backends, end-to-end tests, and how long agents wait for you.

- [Ecosystem kit: demo stack, alert rules, hosted backends](https://github.com/flpdorea/orca-otel-exporter/issues/21) (#21)
- [End-to-end test against a real Collector](https://github.com/flpdorea/orca-otel-exporter/issues/22) (#22), done in #44
- [A histogram of how long agents wait for input](https://github.com/flpdorea/orca-otel-exporter/issues/56) (#56)

## 1.0

Stability: names you can build dashboards and alerts on.

- [A stable signal contract](https://github.com/flpdorea/orca-otel-exporter/issues/23) (#23): the contract and its stability rules are written in [docs/signals.md](docs/signals.md#stability). 1.0 comes once they have held across releases.

## Not planned

- Exporting prompt text, terminal titles or output, or tool input and output. The plugin sends metadata only.
- Telemetry from inside an agent: tool calls, tokens, cost, model requests. Each agent reports those through its own OpenTelemetry exporter, such as Claude Code's; this plugin covers what Orca knows and joins the two on `session.id` ([#20](https://github.com/flpdorea/orca-otel-exporter/issues/20) was dropped for this reason). See Scope in the README.
- Events Orca's plugin API does not offer yet (bots, orchestration and automation runs, chats' tool calls): see Limits in [docs/signals.md](docs/signals.md#limits). They are added when Orca adds them.

Ideas outside this list are welcome as [feature requests](https://github.com/flpdorea/orca-otel-exporter/issues/new?template=feature.yml).

# Roadmap

Where OTel Exporter, a community plugin for [Orca](https://github.com/stablyai/orca), is heading. Each item is an issue: comment there to shape it, or say you want to take it on. Versions are plans, not promises; the order within a version is not a priority.


## v0.2

Reach: send to any backend, and tell agents apart.

- [Send to authenticated backends with headers stored as secrets](https://github.com/flpdorea/orca-otel-exporter/issues/12) (#12)
- [Per-signal endpoints](https://github.com/flpdorea/orca-otel-exporter/issues/13) (#13)
- [Turn signals on or off, and compress requests](https://github.com/flpdorea/orca-otel-exporter/issues/14) (#14)
- [Label signals with the agent that ran them](https://github.com/flpdorea/orca-otel-exporter/issues/15) (#15)
- [Supply chain checks: OpenSSF Scorecard and CodeQL](https://github.com/flpdorea/orca-otel-exporter/issues/16) (#16)

## v0.3

Trust and insight: control what leaves the machine, and see the exporter and your own focus in Orca.

- [Privacy filters for projects, branches and workspaces](https://github.com/flpdorea/orca-otel-exporter/issues/17) (#17)
- [Show the exporter's health in Orca](https://github.com/flpdorea/orca-otel-exporter/issues/18) (#18)
- [Focus time per workspace](https://github.com/flpdorea/orca-otel-exporter/issues/19) (#19)

## v0.4

Depth: more signals, a ready-made stack, and end-to-end tests.

- [Opt-in spans for tool calls](https://github.com/flpdorea/orca-otel-exporter/issues/20) (#20)
- [Ecosystem kit: demo stack, alert rules, hosted backends](https://github.com/flpdorea/orca-otel-exporter/issues/21) (#21)
- [End-to-end test against a real Collector](https://github.com/flpdorea/orca-otel-exporter/issues/22) (#22)

## 1.0

Stability: names you can build dashboards and alerts on.

- [A stable signal contract](https://github.com/flpdorea/orca-otel-exporter/issues/23) (#23)

## Not planned

- Exporting prompt text, terminal titles or output, or tool input and output. The plugin sends metadata only.
- Events Orca's plugin API does not offer yet (bots, orchestration and automation runs, chats' tool calls): see the Limits table in the README. They are added when Orca adds them.

Ideas outside this list are welcome as [feature requests](https://github.com/flpdorea/orca-otel-exporter/issues/new?template=feature.yml).

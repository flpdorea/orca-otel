# Backends

Where the plugin's signals can go. The plugin speaks plain OTLP/HTTP, so anything that receives OTLP works; the examples here use an OpenTelemetry Collector in front of Prometheus, Loki and Tempo, viewed in Grafana.

## The Docker Compose stack

[`examples/compose`](../examples/compose) runs everything on one machine: a Collector on the plugin's default address (`127.0.0.1:4318`), Prometheus with the [alert rules](#alert-rules), Loki, Tempo, and Grafana with the three data sources and the example dashboard as its home page.

```sh
git clone https://github.com/flpdorea/orca-otel-exporter.git
cd orca-otel-exporter/examples/compose
docker compose up -d
```

Grafana is on <http://localhost:3000> (`admin` / `admin`). Ports bind to localhost only; when one is taken, move it:

| Variable | Default | What listens there |
|---|---|---|
| `OTLP_PORT` | 4318 | The Collector; the plugin's **OTLP endpoint** setting must follow it. |
| `PROMETHEUS_PORT` | 9090 | Prometheus. |
| `GRAFANA_PORT` | 3000 | Grafana. |
| `GRAFANA_ADMIN_PASSWORD` | `admin` | Grafana's admin password, set before the first start. |

> **On a machine other people use**, set `GRAFANA_ADMIN_PASSWORD` before the first start: every local user can reach the stack's ports, and the logs hold workspace, project and branch names.

Images are pinned by digest, and Dependabot keeps them current. Data stays in Docker volumes; `docker compose down -v` deletes it.

## On another machine, over Tailscale

To keep the stack on one machine, such as a home server or a VPS, and send to it from Orca on your laptops, share it on your [Tailscale](https://tailscale.com) network. The Compose ports stay on localhost; [Tailscale Serve](https://tailscale.com/kb/1312/serve) forwards to them over HTTPS, reachable from your tailnet only.

1. Turn on MagicDNS and HTTPS certificates for the tailnet (admin console, **DNS**), so the machine gets a name such as `monitor.<tailnet>.ts.net` and a certificate for it.
2. On that machine, start the stack with `GRAFANA_ADMIN_PASSWORD` set, then share the Collector and Grafana (`sudo` unless you are the node's operator, see `tailscale set --operator`):

   ```sh
   tailscale serve --bg --https=4318 http://127.0.0.1:4318
   tailscale serve --bg http://127.0.0.1:3000
   ```

   `tailscale serve status` lists both; `tailscale serve --https=4318 off` and `tailscale serve --https=443 off` remove them.
3. On each machine running Orca, set the plugin's **OTLP endpoint** to `https://monitor.<tailnet>.ts.net:4318`, and point Claude Code's `OTEL_EXPORTER_OTLP_ENDPOINT` at the same URL. Grafana is on `https://monitor.<tailnet>.ts.net`.

The Collector takes data from anyone who reaches it, so the tailnet is its only lock. Restrict it in the [tailnet policy](https://tailscale.com/kb/1337/policy-syntax) to the devices that should send, for example with a `grants` entry that allows `tcp:4318` and `tcp:443` to the monitoring machine's tag from your own devices only, and never share it with `tailscale funnel`, which publishes it to the internet.

Each machine's data carries its `user.name`, which the dashboard's **User** filter lists, and its `host.name`, which the Collector copies onto every series, so machines of one user can be told apart in queries. A laptop off the tailnet sees its exports fail: the status bar item turns yellow, the plugin retries on the next flush, and logs and spans beyond its queue are counted in `orca.exporter.dropped`.

## An existing Prometheus, Loki and Tempo

1. Run an [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/installation/) (the contrib distribution, 0.151 or later) with [`examples/collector.yaml`](../examples/collector.yaml). It listens on `127.0.0.1:4318`, the plugin's default, and forwards metrics to Prometheus, logs to Loki and traces to Tempo. Each address can be moved with an environment variable (`OTLP_LISTEN`, `PROMETHEUS_OTLP`, `LOKI_OTLP`, `TEMPO_OTLP`).
2. Start Prometheus with `--web.enable-otlp-receiver`. `--enable-feature=created-timestamp-zero-ingestion` also lets short agent sessions count in full.
3. Install the plugin. Within 15 seconds, `orca_exporter_up` appears in Prometheus.
4. In Grafana, **Dashboards, New, Import**, and upload [`examples/grafana-dashboard.json`](../examples/grafana-dashboard.json). It uses your default Prometheus, Loki and Tempo data sources; pick others in the dashboard's variables at the top.

The Collector also copies resource attributes such as `user.name` and `host.name` onto each data point, because Prometheus keeps only a few of them as labels and the dashboard filters on them.

## Grafana Cloud

See [grafana-cloud.md](grafana-cloud.md): a Collector on your machine forwards to your stack's OTLP endpoint.

## Other backends

Point the Collector's exporters at any backend it supports, or set the plugin's **OTLP endpoint** (or one endpoint per signal) and its headers to send there directly; see [configuration.md](configuration.md). A Collector in between adds batching, retries and protobuf encoding, and keeps API keys out of Orca.

## Claude Code's telemetry

The dashboard's cost columns need Claude Code's own metrics in the same Prometheus. Start Claude Code with its telemetry sent to the same Collector ([Claude Code monitoring](https://code.claude.com/docs/en/monitoring-usage)):

```sh
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
```

Everything else in the dashboard works without it. How the two join is in [signals.md](signals.md#joining-agent-telemetry).

## Alert rules

[`examples/alerts.yaml`](../examples/alerts.yaml) holds six Prometheus alerting rules for what Orca cannot tell you itself, because it needs history or totals. (Orca already notifies when an agent waits on you.)

| Alert | Fires when | What it usually means |
|---|---|---|
| `OrcaTaskFailures` | Over 30% of an agent's tasks in the last hour failed or were interrupted, out of at least 5, for 10 minutes. | A broken setup, an expired login, an outage or a bad model release. Orca sets an outcome for few tasks, so it sees only those. |
| `OrcaTasksSlower` | Today's 90th percentile task time for an agent is over twice the week before's, out of at least 10 tasks today, for an hour. | A slower model, a degraded API, or a heavier repository. |
| `OrcaTasksAbandoned` | 3 or more tasks in an hour ended because their terminal or workspace closed mid-task. | Agents or terminals crashing, or work thrown away. |
| `OrcaTaskRunningLong` | A task has kept working for over 2 hours. | An agent stuck in a loop. |
| `OrcaExporterSilent` | The exporter was seen in the last day but not in the last 15 minutes. | Orca or the plugin stopped, or exports fail. |
| `OrcaExporterDropping` | The exporter dropped logs or spans in the last 15 minutes. | Its queue filled or the receiver refused them; dashboards miss data. |

[`examples/alerts.test.yaml`](../examples/alerts.test.yaml) checks each rule where it must fire and where it must not (`promtool test rules examples/alerts.test.yaml`); CI runs it.

Load them with `rule_files` in `prometheus.yml` (the Compose stack does), route them with Alertmanager or Grafana, and tune the thresholds to how you work. On Grafana Cloud, load them with mimirtool ([grafana-cloud.md](grafana-cloud.md#alerts)).

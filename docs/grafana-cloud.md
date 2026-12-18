# Grafana Cloud

Send the plugin's signals to a Grafana Cloud stack and use the example dashboard there. Grafana Cloud takes OTLP itself, so there is no Prometheus, Loki or Tempo to run; a Collector on your machine stays in between.

## Why a Collector

The plugin can send to Grafana Cloud directly (set the endpoint and an `Authorization` header in its settings), but two things are better with a Collector on your machine:

- **Labels.** Grafana Cloud turns only a few resource attributes into labels (`service.name` becomes `job`, `service.instance.id` becomes `instance`, and `deployment.environment` and a few others keep their names); `user.name` and `host.name` go to `target_info` only. The example dashboard filters on `user_name`, so its filters stay empty unless something copies those attributes onto the data points. [`examples/collector-grafana-cloud.yaml`](../examples/collector-grafana-cloud.yaml) does that.
- **Encoding.** The plugin sends OTLP as JSON, which Grafana Cloud documents for low traffic only; the Collector forwards it as protobuf. It also batches, retries, and turns Claude Code's delta metrics into cumulative ones.

## Steps

1. In the Grafana Cloud portal, open your stack and the **OpenTelemetry** tile, then **Configure**. Generate a token there. Grafana shows an OTLP endpoint (such as `https://otlp-gateway-prod-eu-west-2.grafana.net/otlp`) and an `OTEL_EXPORTER_OTLP_HEADERS` value of the form `Authorization=Basic <token>`.
2. Run an [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/installation/) (contrib distribution, 0.151 or later) with the example configuration and the two values in its environment. The authorization value is the part after `Authorization=`, `Basic` included; if it reads `Basic%20<token>`, replace `%20` with a space, since the Collector sends the header as it is:

   ```sh
   export GRAFANA_CLOUD_OTLP_ENDPOINT=https://otlp-gateway-<zone>.grafana.net/otlp
   export GRAFANA_CLOUD_OTLP_AUTH='Basic <token>'
   otelcol-contrib --config=examples/collector-grafana-cloud.yaml
   ```

   Keep the token out of shell history and dotfiles you share: put it in a file only you can read, or in your system's secret store, and load it from there.
3. Install the plugin. Its defaults send to the Collector on `127.0.0.1:4318`; leave the endpoint and headers as they are.
4. Within a minute, `orca_exporter_up` appears in **Explore** with your stack's Prometheus data source (`grafanacloud-<stack>-prom`).
5. **Dashboards, New, Import**, and upload [`examples/grafana-dashboard.json`](../examples/grafana-dashboard.json). Pick the stack's Prometheus, Loki and Tempo data sources in the variables at the top of the dashboard.

## Alerts

[`examples/alerts.yaml`](../examples/alerts.yaml) holds Prometheus rules. Load them into the stack's Prometheus as data-source-managed rules with [mimirtool](https://grafana.com/docs/mimir/latest/manage/tools/mimirtool/): `mimirtool rules load examples/alerts.yaml`, with `--address` set to the stack's Prometheus host without the `/api/prom` path (such as `https://prometheus-prod-01-eu-west-0.grafana.net`), `--id` to its instance ID and `--key` to a token allowed to write rules.

## Agent telemetry

To fill the dashboard's cost columns, send Claude Code's telemetry to the same Collector ([Claude Code monitoring](https://code.claude.com/docs/en/monitoring-usage)): `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` and `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`. Both then reach Grafana Cloud with the same labels.
